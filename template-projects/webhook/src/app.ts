import { handleHealthCheck } from "@/handlers/health";
import { handleWebhookEvent } from "@/handlers/webhook";
import { postOutgoingWebhook, type SendMessageResult } from "@/lib/messenger";
import { createSharedTokenMiddleware, routeGet, routePost } from "@/lib/router";

const DEFAULT_BOT_MESSAGE = "Hello from GAS Bot";

/**
 * Web App GET エンドポイント（疎通確認・ステータス照会など）。
 * `?action=health` またはルート未指定時にヘルスチェックを返します。
 */
export function doGet(
  e: GoogleAppsScript.Events.DoGet,
): GoogleAppsScript.Content.TextOutput {
  return routeGet(
    e,
    {
      health: handleHealthCheck,
    },
    handleHealthCheck,
  );
}

/**
 * Web App POST エンドポイント（Google Chat / LINE / Slack / Discord 等の Webhook 受信）。
 * `createSharedTokenMiddleware()` を通すことで、追加した全 POST ルートにも
 * `WEBHOOK_SECRET` 設定時の共有トークン検証が自動的に適用されます。
 */
export function doPost(
  e: GoogleAppsScript.Events.DoPost,
): GoogleAppsScript.Content.TextOutput {
  return routePost(
    e,
    {
      webhook: handleWebhookEvent,
    },
    handleWebhookEvent,
    {
      middlewares: [createSharedTokenMiddleware()],
    },
  );
}

/**
 * Bot からの能動投稿エントリーポイント（GAS エディタからの手動実行や時間駆動トリガーから呼び出し可能）。
 * 時間駆動トリガーから起動された場合は GAS が第 1 引数へイベントオブジェクトを渡すため、
 * 文字列引数と区別して既定メッセージを使用します。
 */
export function postBotMessage(
  input?: string | GoogleAppsScript.Events.TimeDriven,
): SendMessageResult {
  const text =
    typeof input === "string" && input !== "" ? input : DEFAULT_BOT_MESSAGE;
  const result = postOutgoingWebhook(text);
  if (!result.ok) {
    console.error(`[webhook] Failed to post bot message: ${result.error}`);
  }
  return result;
}
