import {
  appProperties,
  MissingPropertyError,
  type WebhookPayloadFormat,
} from "@/config/properties";
import {
  type HttpPostResult,
  isRecord,
  jsonResponse,
  postJson,
} from "@/lib/http";

export type SendMessageResult = HttpPostResult;

export interface OutgoingWebhookOptions {
  readonly webhookUrl?: string;
  readonly format?: WebhookPayloadFormat;
}

export interface GoogleChatPostOptions {
  readonly webhookUrl?: string;
  readonly text?: string;
  readonly cardsV2?: readonly Record<string, unknown>[];
  readonly threadKey?: string;
  /** threadKey 指定時に新規スレッドへフォールバックするクエリを付与するか（デフォルト: true） */
  readonly replyFallbackToNewThread?: boolean;
}

export type LineMessage =
  | { readonly type: "text"; readonly text: string }
  | Readonly<Record<string, unknown>>;

export interface LineReplyOptions {
  readonly replyToken: string;
  readonly messages: readonly LineMessage[];
  readonly accessToken?: string;
}

export interface LinePushOptions {
  readonly to: string;
  readonly messages: readonly LineMessage[];
  readonly accessToken?: string;
}

export interface LineBroadcastOptions {
  readonly messages: readonly LineMessage[];
  readonly accessToken?: string;
}

export interface SlackWebhookPostOptions {
  readonly webhookUrl?: string;
  readonly text: string;
  readonly blocks?: readonly Record<string, unknown>[];
  readonly threadTs?: string;
  /** Slash Command / Interactivity の response_url 向け応答範囲 */
  readonly responseType?: "in_channel" | "ephemeral";
}

export interface SlackChannelPostOptions {
  readonly channel: string;
  readonly text: string;
  readonly blocks?: readonly Record<string, unknown>[];
  readonly threadTs?: string;
  readonly botToken?: string;
}

export interface DiscordWebhookPostOptions {
  readonly webhookUrl?: string;
  readonly content?: string;
  readonly embeds?: readonly Record<string, unknown>[];
  readonly username?: string;
  readonly avatarUrl?: string;
  readonly threadId?: string;
  readonly wait?: boolean;
}

export interface DiscordChannelPostOptions {
  readonly channelId: string;
  readonly content?: string;
  readonly embeds?: readonly Record<string, unknown>[];
  readonly botToken?: string;
}

const LINE_API_BASE = "https://api.line.me/v2/bot/message";
const LINE_MAX_MESSAGES_PER_REQUEST = 5;
const SLACK_POST_MESSAGE_URL = "https://slack.com/api/chat.postMessage";
const DISCORD_API_BASE = "https://discord.com/api/v10";

function appendQueryParam(url: string, key: string, value: string): string {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}

function resolveRequiredSecret(
  explicitValue: string | undefined,
  propertyKey:
    | "OUTGOING_WEBHOOK_URL"
    | "LINE_CHANNEL_ACCESS_TOKEN"
    | "SLACK_BOT_TOKEN"
    | "DISCORD_BOT_TOKEN",
): string {
  const resolved = explicitValue ?? appProperties.get(propertyKey);
  if (resolved.trim() === "") {
    throw new MissingPropertyError(propertyKey);
  }
  return resolved;
}

function validateLineMessages(
  messages: readonly LineMessage[],
): SendMessageResult | null {
  if (
    messages.length === 0 ||
    messages.length > LINE_MAX_MESSAGES_PER_REQUEST
  ) {
    return {
      ok: false,
      statusCode: 0,
      body: "",
      error: `LINE messages must contain between 1 and ${LINE_MAX_MESSAGES_PER_REQUEST} items.`,
    };
  }
  return null;
}

/**
 * 汎用 Outgoing Webhook へ能動投稿する（Slack / Google Chat の `text` または Discord の `content` 形式）。
 * URL や形式を省略すると ScriptProperties の `OUTGOING_WEBHOOK_URL` / `OUTGOING_WEBHOOK_FORMAT` を使用します。
 */
export function postOutgoingWebhook(
  message: string,
  options?: OutgoingWebhookOptions,
): SendMessageResult {
  const url = resolveRequiredSecret(
    options?.webhookUrl,
    "OUTGOING_WEBHOOK_URL",
  );
  const format =
    options?.format ?? appProperties.get("OUTGOING_WEBHOOK_FORMAT");
  const payload =
    format === "content" ? { content: message } : { text: message };

  return postJson(url, payload);
}

/**
 * Google Chat の Incoming Webhook へ能動投稿する（テキスト / Cards v2 / スレッド返信対応）。
 */
export function postToGoogleChat(
  options: GoogleChatPostOptions,
): SendMessageResult {
  const hasText = options.text != null && options.text !== "";
  const hasCards = options.cardsV2 != null && options.cardsV2.length > 0;
  if (!hasText && !hasCards) {
    return {
      ok: false,
      statusCode: 0,
      body: "",
      error: "Google Chat message requires either text or cardsV2.",
    };
  }

  let url = resolveRequiredSecret(options.webhookUrl, "OUTGOING_WEBHOOK_URL");
  const payload: Record<string, unknown> = {};

  if (hasText) {
    payload.text = options.text;
  }
  if (hasCards) {
    payload.cardsV2 = options.cardsV2;
  }
  if (options.threadKey != null && options.threadKey !== "") {
    payload.thread = { threadKey: options.threadKey };
    const replyOption =
      options.replyFallbackToNewThread === false
        ? "REPLY_MESSAGE_OR_FAIL"
        : "REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD";
    url = appendQueryParam(url, "messageReplyOption", replyOption);
  }

  return postJson(url, payload);
}

/**
 * LINE Messaging API の Reply エンドポイントで受信イベントへ返信する。
 */
export function replyToLine(options: LineReplyOptions): SendMessageResult {
  if (options.replyToken.trim() === "") {
    return {
      ok: false,
      statusCode: 0,
      body: "",
      error: "LINE replyToken must not be empty.",
    };
  }
  const validationError = validateLineMessages(options.messages);
  if (validationError != null) {
    return validationError;
  }

  const token = resolveRequiredSecret(
    options.accessToken,
    "LINE_CHANNEL_ACCESS_TOKEN",
  );
  return postJson(
    `${LINE_API_BASE}/reply`,
    {
      replyToken: options.replyToken,
      messages: options.messages,
    },
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
}

/**
 * LINE Messaging API の Push エンドポイントで特定ユーザー・グループへ能動投稿する。
 */
export function pushToLine(options: LinePushOptions): SendMessageResult {
  if (options.to.trim() === "") {
    return {
      ok: false,
      statusCode: 0,
      body: "",
      error: "LINE target recipient (to) must not be empty.",
    };
  }
  const validationError = validateLineMessages(options.messages);
  if (validationError != null) {
    return validationError;
  }

  const token = resolveRequiredSecret(
    options.accessToken,
    "LINE_CHANNEL_ACCESS_TOKEN",
  );
  return postJson(
    `${LINE_API_BASE}/push`,
    {
      to: options.to,
      messages: options.messages,
    },
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
}

/**
 * LINE Messaging API の Broadcast エンドポイントで全友だちへ一斉能動投稿する。
 */
export function broadcastToLine(
  options: LineBroadcastOptions,
): SendMessageResult {
  const validationError = validateLineMessages(options.messages);
  if (validationError != null) {
    return validationError;
  }

  const token = resolveRequiredSecret(
    options.accessToken,
    "LINE_CHANNEL_ACCESS_TOKEN",
  );
  return postJson(
    `${LINE_API_BASE}/broadcast`,
    {
      messages: options.messages,
    },
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
}

/**
 * Slack Incoming Webhook または Slash Command / Interactivity の `response_url` へ投稿する。
 */
export function postToSlackWebhook(
  options: SlackWebhookPostOptions,
): SendMessageResult {
  const url = resolveRequiredSecret(options.webhookUrl, "OUTGOING_WEBHOOK_URL");
  const payload: Record<string, unknown> = {
    text: options.text,
  };

  if (options.blocks != null && options.blocks.length > 0) {
    payload.blocks = options.blocks;
  }
  if (options.threadTs != null && options.threadTs !== "") {
    payload.thread_ts = options.threadTs;
  }
  if (options.responseType != null) {
    payload.response_type = options.responseType;
  }

  return postJson(url, payload);
}

/**
 * Slack Web API (`chat.postMessage`) で指定チャンネル・スレッドへ能動投稿する。
 * Slack API 特有の「HTTP 200 かつ JSON `{ ok: false }`」エラーも正確に失敗として検知します。
 */
export function postToSlackChannel(
  options: SlackChannelPostOptions,
): SendMessageResult {
  if (options.channel.trim() === "") {
    return {
      ok: false,
      statusCode: 0,
      body: "",
      error: "Slack channel must not be empty.",
    };
  }

  const token = resolveRequiredSecret(options.botToken, "SLACK_BOT_TOKEN");
  const payload: Record<string, unknown> = {
    channel: options.channel,
    text: options.text,
  };

  if (options.blocks != null && options.blocks.length > 0) {
    payload.blocks = options.blocks;
  }
  if (options.threadTs != null && options.threadTs !== "") {
    payload.thread_ts = options.threadTs;
  }

  const result = postJson(SLACK_POST_MESSAGE_URL, payload, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (result.ok && isRecord(result.json) && result.json.ok === false) {
    const apiError =
      typeof result.json.error === "string"
        ? result.json.error
        : "unknown_error";
    return {
      ...result,
      ok: false,
      error: `Slack API error: ${apiError}`,
    };
  }

  return result;
}

/**
 * Discord Incoming Webhook URL へ能動投稿する（スレッド投稿・Embeds 対応、HTTP 204 正常扱い）。
 */
export function postToDiscordWebhook(
  options: DiscordWebhookPostOptions,
): SendMessageResult {
  const hasContent = options.content != null && options.content !== "";
  const hasEmbeds = options.embeds != null && options.embeds.length > 0;
  if (!hasContent && !hasEmbeds) {
    return {
      ok: false,
      statusCode: 0,
      body: "",
      error: "Discord message requires either content or embeds.",
    };
  }

  let url = resolveRequiredSecret(options.webhookUrl, "OUTGOING_WEBHOOK_URL");
  if (options.threadId != null && options.threadId !== "") {
    url = appendQueryParam(url, "thread_id", options.threadId);
  }
  if (options.wait === true) {
    url = appendQueryParam(url, "wait", "true");
  }

  const payload: Record<string, unknown> = {};
  if (hasContent) {
    payload.content = options.content;
  }
  if (hasEmbeds) {
    payload.embeds = options.embeds;
  }
  if (options.username != null && options.username !== "") {
    payload.username = options.username;
  }
  if (options.avatarUrl != null && options.avatarUrl !== "") {
    payload.avatar_url = options.avatarUrl;
  }

  return postJson(url, payload);
}

/**
 * Discord Bot REST API で指定チャンネルへ能動投稿する。
 */
export function postToDiscordChannel(
  options: DiscordChannelPostOptions,
): SendMessageResult {
  if (options.channelId.trim() === "") {
    return {
      ok: false,
      statusCode: 0,
      body: "",
      error: "Discord channelId must not be empty.",
    };
  }

  const hasContent = options.content != null && options.content !== "";
  const hasEmbeds = options.embeds != null && options.embeds.length > 0;
  if (!hasContent && !hasEmbeds) {
    return {
      ok: false,
      statusCode: 0,
      body: "",
      error: "Discord message requires either content or embeds.",
    };
  }

  const token = resolveRequiredSecret(options.botToken, "DISCORD_BOT_TOKEN");
  const payload: Record<string, unknown> = {};
  if (hasContent) {
    payload.content = options.content;
  }
  if (hasEmbeds) {
    payload.embeds = options.embeds;
  }

  return postJson(
    `${DISCORD_API_BASE}/channels/${encodeURIComponent(options.channelId)}/messages`,
    payload,
    {
      headers: { Authorization: `Bot ${token}` },
    },
  );
}

/**
 * Google Chat の同期 Webhook 応答（`{ text }` または `{ cardsV2 }`）を生成する。
 */
export function createGoogleChatReply(options: {
  readonly text?: string;
  readonly cardsV2?: readonly Record<string, unknown>[];
}): GoogleAppsScript.Content.TextOutput {
  const payload: Record<string, unknown> = {};
  if (options.text != null && options.text !== "") {
    payload.text = options.text;
  }
  if (options.cardsV2 != null && options.cardsV2.length > 0) {
    payload.cardsV2 = options.cardsV2;
  }
  return jsonResponse(payload);
}

/**
 * Discord Interactions の同期応答（type: 4 CHANNEL_MESSAGE_WITH_SOURCE）を生成する。
 */
export function createDiscordInteractionReply(options: {
  readonly content?: string;
  readonly embeds?: readonly Record<string, unknown>[];
  readonly ephemeral?: boolean;
}): GoogleAppsScript.Content.TextOutput {
  const data: Record<string, unknown> = {};
  if (options.content != null && options.content !== "") {
    data.content = options.content;
  }
  if (options.embeds != null && options.embeds.length > 0) {
    data.embeds = options.embeds;
  }
  if (options.ephemeral === true) {
    // Discord EPHEMERAL flag (1 << 6 = 64)
    data.flags = 64;
  }
  return jsonResponse({
    type: 4,
    data,
  });
}
