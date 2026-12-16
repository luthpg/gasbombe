import { appProperties, type WebhookPayloadFormat } from "@/config/properties";

export interface WebhookErrorContext {
  readonly method: "GET" | "POST";
  readonly routeKey: string;
  readonly error: unknown;
  readonly occurredAt: Date;
}

export type WebhookErrorNotifier = (context: WebhookErrorContext) => void;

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

/**
 * エラー通知用の可読メッセージを生成する。
 */
export function formatWebhookErrorMessage(
  context: WebhookErrorContext,
): string {
  const errorText =
    context.error instanceof Error
      ? `${context.error.name}: ${context.error.message}${context.error.stack ? `\n${context.error.stack}` : ""}`
      : String(context.error);

  return [
    `[GAS Webhook Error] ${context.method} route: ${context.routeKey}`,
    `Time: ${context.occurredAt.toISOString()}`,
    `Error: ${errorText}`,
  ].join("\n");
}

/**
 * Slack / Google Chat (`text`) または Discord (`content`) 互換のエラー通知フックを生成する。
 */
export function createWebhookErrorNotifier(
  webhookUrl: string,
  format: WebhookPayloadFormat = "text",
): WebhookErrorNotifier {
  return (context: WebhookErrorContext) => {
    const message = formatWebhookErrorMessage(context);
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
        `[webhook] Error webhook returned HTTP ${statusCode}: ${response.getContentText()}`,
      );
    }
  };
}

/**
 * デフォルトのエラー通知フック。
 * `ERROR_WEBHOOK_URL` が設定されている場合のみチャット Webhook へ通知します。
 * 通知処理自体が失敗しても元のレスポンス返却を妨げないよう内部で保護します。
 */
export function createDefaultErrorNotifier(): WebhookErrorNotifier {
  return (context: WebhookErrorContext) => {
    try {
      const webhookUrl = appProperties.get("ERROR_WEBHOOK_URL");
      if (webhookUrl === "") {
        return;
      }
      const format = appProperties.get("ERROR_WEBHOOK_FORMAT");
      const webhookNotifier = createWebhookErrorNotifier(webhookUrl, format);
      webhookNotifier(context);
    } catch (notifyErr) {
      console.error(
        "[webhook] Failed to deliver error notification:",
        notifyErr,
      );
    }
  };
}
