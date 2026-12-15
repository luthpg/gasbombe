import { handleHealthCheck } from "@/handlers/health";
import { handleWebhookEvent } from "@/handlers/webhook";
import { postOutgoingWebhook, type SendMessageResult } from "@/lib/messenger";
import { routeGet, routePost } from "@/lib/router";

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
 * `?action=webhook` またはルート未指定時にデフォルトの Webhook ハンドラを実行します。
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
  );
}

/**
 * Bot からの能動投稿エントリーポイント（GAS エディタからの手動実行や時間駆動トリガーから呼び出し可能）。
 * ScriptProperties の `OUTGOING_WEBHOOK_URL` / `OUTGOING_WEBHOOK_FORMAT` を使用して投稿します。
 * プラットフォーム固有 API（LINE Push / Slack chat.postMessage / Discord Bot API / Google Chat スレッド投稿）を
 * 使う場合は `src/lib/messenger.ts` の各関数を呼び出してください。
 */
export function postBotMessage(text = "Hello from GAS Bot"): SendMessageResult {
  const result = postOutgoingWebhook(text);
  if (!result.ok) {
    console.error(`[webhook] Failed to post bot message: ${result.error}`);
  }
  return result;
}
