import { appProperties, type WebhookPayloadFormat } from "@/config/properties";

export interface ErrorNotificationContext {
  readonly jobName: string;
  readonly error: unknown;
  readonly occurredAt: Date;
  readonly metadata?: Record<string, unknown>;
}

export type ErrorNotifier = (context: ErrorNotificationContext) => void;

/** Discord Webhook `content` フィールドの最大文字数 */
export const DISCORD_MAX_CONTENT_LENGTH = 2_000;

const TRUNCATION_SUFFIX = "\n... (truncated)";

/**
 * Discord の文字数上限（2000文字）を超えるメッセージを安全に短縮する。
 */
export function truncateForDiscord(
  message: string,
  maxLength = DISCORD_MAX_CONTENT_LENGTH,
): string {
  if (message.length <= maxLength) {
    return message;
  }
  if (maxLength <= TRUNCATION_SUFFIX.length) {
    return message.slice(0, maxLength);
  }
  return `${message.slice(0, maxLength - TRUNCATION_SUFFIX.length)}${TRUNCATION_SUFFIX}`;
}

function serializeMetadata(metadata: Record<string, unknown>): string {
  try {
    return JSON.stringify(metadata);
  } catch {
    return "[unserializable metadata]";
  }
}

/**
 * エラー通知用の可読メッセージを生成する。
 * メタデータに循環参照等が含まれていても例外を送出せず、元エラー情報を維持します。
 */
export function formatErrorMessage(context: ErrorNotificationContext): string {
  const errorText =
    context.error instanceof Error
      ? `${context.error.name}: ${context.error.message}${context.error.stack ? `\n${context.error.stack}` : ""}`
      : String(context.error);

  const lines = [
    `[GAS Automation Error] Job: ${context.jobName}`,
    `Time: ${context.occurredAt.toISOString()}`,
    `Error: ${errorText}`,
  ];

  if (context.metadata != null && Object.keys(context.metadata).length > 0) {
    lines.push(`Metadata: ${serializeMetadata(context.metadata)}`);
  }

  return lines.join("\n");
}

/**
 * Slack / Google Chat (`text`) または Discord (`content`) 互換の Webhook 通知フックを生成する。
 */
export function createWebhookNotifier(
  webhookUrl: string,
  format: WebhookPayloadFormat = "text",
): ErrorNotifier {
  return (context: ErrorNotificationContext) => {
    const message = formatErrorMessage(context);
    const body =
      format === "content"
        ? { content: truncateForDiscord(message) }
        : { text: message };

    const response = UrlFetchApp.fetch(webhookUrl, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(body),
      muteHttpExceptions: true,
    });

    const statusCode = response.getResponseCode();
    if (statusCode >= 400) {
      console.error(
        `[automation] Error webhook returned HTTP ${statusCode}: ${response.getContentText()}`,
      );
    }
  };
}

/**
 * デフォルトのエラー通知フック。
 * 常に Stackdriver (`console.error`) へ出力し、`ERROR_WEBHOOK_URL` が設定されていれば Webhook へも通知します。
 * 通知処理自体が失敗しても元の例外処理を妨げないよう内部で保護します。
 */
export function createDefaultErrorNotifier(): ErrorNotifier {
  return (context: ErrorNotificationContext) => {
    const message = formatErrorMessage(context);
    console.error(message);

    try {
      const webhookUrl = appProperties.get("ERROR_WEBHOOK_URL");
      if (webhookUrl === "") {
        return;
      }
      const format = appProperties.get("ERROR_WEBHOOK_FORMAT");
      const webhookNotifier = createWebhookNotifier(webhookUrl, format);
      webhookNotifier(context);
    } catch (notifyErr) {
      console.error(
        "[automation] Failed to deliver error notification:",
        notifyErr,
      );
    }
  };
}
