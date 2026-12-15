import { appProperties } from "@/config/properties";
import { scriptCache } from "@/lib/cache";
import {
  errorJson,
  getQueryParam,
  isFormUrlEncodedPost,
  isRecord,
  jsonResponse,
  okJson,
  parseFormPayload,
  parseJsonBody,
} from "@/lib/http";
import { withScriptLock } from "@/lib/lock";
import { verifySharedToken } from "@/lib/router";

export interface WebhookProcessResult {
  readonly received: true;
  readonly eventType: string;
  readonly processedEvents?: number;
  readonly deduplicated?: boolean;
  readonly skipped?: boolean;
}

function resolveEventType(payload: Record<string, unknown>): string {
  if (typeof payload.type === "string" && payload.type !== "") {
    if (
      payload.type === "event_callback" &&
      isRecord(payload.event) &&
      typeof payload.event.type === "string"
    ) {
      return payload.event.type;
    }
    return payload.type;
  }

  // Discord Interactions (数値の type: 2 = APPLICATION_COMMAND 等)
  if (typeof payload.type === "number") {
    if (isRecord(payload.data) && typeof payload.data.name === "string") {
      return `discord:${payload.data.name}`;
    }
    return `discord:${payload.type}`;
  }

  // Slack Slash Commands (`command: "/hello"`)
  if (typeof payload.command === "string" && payload.command !== "") {
    return payload.command;
  }

  // Google Chat Workspace Add-on ペイロード
  if (isRecord(payload.chat)) {
    return "google_chat";
  }

  return "unknown";
}

function extractDedupEventId(payload: Record<string, unknown>): string | null {
  // Slack Events API (`event_id`)
  if (
    payload.type === "event_callback" &&
    typeof payload.event_id === "string" &&
    payload.event_id !== ""
  ) {
    return `slack:${payload.event_id}`;
  }

  // LINE 単体イベント (`webhookEventId`)
  if (
    typeof payload.webhookEventId === "string" &&
    payload.webhookEventId !== ""
  ) {
    return `line:${payload.webhookEventId}`;
  }

  // Discord Interactions (`id` + 数値 `type`)
  if (
    typeof payload.type === "number" &&
    typeof payload.id === "string" &&
    payload.id !== ""
  ) {
    return `discord:${payload.id}`;
  }

  return null;
}

function isSlackBotMessage(payload: Record<string, unknown>): boolean {
  if (payload.type !== "event_callback" || !isRecord(payload.event)) {
    return false;
  }
  return (
    payload.event.bot_id != null || payload.event.subtype === "bot_message"
  );
}

/**
 * Webhook ペイロードの実処理。
 * Google Chat / LINE Messaging API / Slack / Discord など、
 * 利用するプラットフォームのイベント構造に合わせて拡張してください。
 */
export function processWebhookPayload(
  payload: Record<string, unknown>,
): WebhookProcessResult {
  const eventType = resolveEventType(payload);
  console.log(`[webhook] Received event: ${eventType}`);

  return {
    received: true,
    eventType,
  };
}

function processLineEvents(
  events: readonly unknown[],
  lockTimeoutMs: number,
): WebhookProcessResult {
  return withScriptLock(() => {
    let processedEvents = 0;
    let duplicateCount = 0;

    for (const rawEvent of events) {
      if (!isRecord(rawEvent)) {
        continue;
      }

      const eventId = extractDedupEventId(rawEvent);
      if (eventId != null && !scriptCache.markProcessedOnce(eventId)) {
        duplicateCount += 1;
        continue;
      }

      processWebhookPayload(rawEvent);
      processedEvents += 1;
    }

    return {
      received: true,
      eventType: "line_events",
      processedEvents,
      ...(duplicateCount > 0 ? { deduplicated: true } : {}),
    };
  }, lockTimeoutMs);
}

/**
 * doPost 用の汎用 Webhook ハンドラ雛形。
 * 1. JSON またはフォーム送信（Slack Slash Command / Interactivity）のパース
 * 2. WEBHOOK_SECRET 設定時の共有トークン検証（クエリ `?token=` またはボディ `token`）
 * 3. 各プラットフォームの検証ハンドシェイク（Slack `url_verification`, LINE 空 `events`, Discord `type: 1` PING）への即時応答
 * 4. リトライ重複排除（CacheService）と Bot 自己メッセージ無限ループ防止
 * 5. LockService による排他制御付きイベント処理
 */
export function handleWebhookEvent(
  e: GoogleAppsScript.Events.DoPost,
): GoogleAppsScript.Content.TextOutput {
  let payload: Record<string, unknown>;
  let fallbackBodyToken: string | undefined;

  if (isFormUrlEncodedPost(e)) {
    const parsedForm = parseFormPayload(e);
    if (!parsedForm.ok) {
      return errorJson("INVALID_FORM", parsedForm.error);
    }
    fallbackBodyToken = parsedForm.data.params.token;
    payload = parsedForm.data.jsonPayload ?? { ...parsedForm.data.params };
  } else {
    const parsed = parseJsonBody<unknown>(e);
    if (!parsed.ok) {
      return errorJson("INVALID_JSON", parsed.error);
    }
    if (!isRecord(parsed.data)) {
      return errorJson(
        "INVALID_PAYLOAD",
        "Webhook payload must be a JSON object.",
      );
    }
    payload = parsed.data;
  }

  const expectedSecret = appProperties.get("WEBHOOK_SECRET");
  if (expectedSecret !== "") {
    const queryToken = getQueryParam(e, "token");
    const bodyToken =
      typeof payload.token === "string" ? payload.token : fallbackBodyToken;
    const providedToken = queryToken ?? bodyToken;

    if (!verifySharedToken(providedToken, expectedSecret)) {
      return errorJson("UNAUTHORIZED", "Invalid webhook token.");
    }
  }

  // Slack Events API の URL 検証チャレンジ即時応答
  if (
    payload.type === "url_verification" &&
    typeof payload.challenge === "string"
  ) {
    return jsonResponse({ challenge: payload.challenge });
  }

  // Discord Interactions の PING (type: 1) 検証への PONG (type: 1) 即時応答
  if (payload.type === 1) {
    return jsonResponse({ type: 1 });
  }

  // LINE Messaging API の events 配列処理（空配列の検証リクエストはロックなしで即時応答）
  if (Array.isArray(payload.events)) {
    if (payload.events.length === 0) {
      return okJson<WebhookProcessResult>({
        received: true,
        eventType: "verification",
        processedEvents: 0,
      });
    }

    const lockTimeoutMs = appProperties.get("LOCK_TIMEOUT_MS");
    const lineResult = processLineEvents(payload.events, lockTimeoutMs);
    return okJson(lineResult);
  }

  // Slack Bot 自身の投稿イベントによる無限ループ防止
  if (isSlackBotMessage(payload)) {
    return okJson<WebhookProcessResult>({
      received: true,
      eventType: resolveEventType(payload),
      skipped: true,
    });
  }

  const lockTimeoutMs = appProperties.get("LOCK_TIMEOUT_MS");
  const result = withScriptLock(() => {
    const dedupEventId = extractDedupEventId(payload);
    if (dedupEventId != null && !scriptCache.markProcessedOnce(dedupEventId)) {
      return {
        received: true,
        eventType: resolveEventType(payload),
        deduplicated: true,
      } satisfies WebhookProcessResult;
    }

    return processWebhookPayload(payload);
  }, lockTimeoutMs);

  return okJson(result);
}
