import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { MissingPropertyError } from "@/config/properties";
import {
  broadcastToLine,
  createDiscordInteractionReply,
  createGoogleChatReply,
  postOutgoingWebhook,
  postToDiscordChannel,
  postToDiscordWebhook,
  postToGoogleChat,
  postToSlackChannel,
  postToSlackWebhook,
  pushToLine,
  replyToLine,
} from "@/lib/messenger";

describe("messenger (能動投稿・返信クライアント)", () => {
  let backingStore: Map<string, string>;
  let fetchSpy: ReturnType<
    typeof vi.fn<
      (
        url: string,
        params?: GoogleAppsScript.URL_Fetch.URLFetchRequestOptions,
      ) => {
        getResponseCode: () => number;
        getContentText: () => string;
      }
    >
  >;

  beforeEach(() => {
    vi.clearAllMocks();
    backingStore = new Map<string, string>();
    fetchSpy = vi
      .fn<
        (
          url: string,
          params?: GoogleAppsScript.URL_Fetch.URLFetchRequestOptions,
        ) => {
          getResponseCode: () => number;
          getContentText: () => string;
        }
      >()
      .mockReturnValue({
        getResponseCode: () => 200,
        getContentText: () => '{"ok":true}',
      });

    mockChain("PropertiesService.getScriptProperties", () => ({
      getProperty: (key: string) => backingStore.get(key) ?? null,
      setProperty: (key: string, value: string) => {
        backingStore.set(key, value);
        return {} as GoogleAppsScript.Properties.Properties;
      },
      deleteProperty: (key: string) => {
        backingStore.delete(key);
        return {} as GoogleAppsScript.Properties.Properties;
      },
    }));

    mockChain("UrlFetchApp.fetch", (url, params) => fetchSpy(url, params));

    mockChain<
      "ContentService.createTextOutput",
      typeof ContentService.createTextOutput
    >("ContentService.createTextOutput", (content?: string) => {
      const body = content ?? "";
      const output = {
        setMimeType: vi.fn().mockImplementation(() => output),
        getContent: () => body,
      };
      return output;
    });
  });

  describe("汎用 postOutgoingWebhook", () => {
    test("OUTGOING_WEBHOOK_URL とフォーマット設定に従って能動投稿する", () => {
      backingStore.set("OUTGOING_WEBHOOK_URL", "https://example.com/hook");
      backingStore.set("OUTGOING_WEBHOOK_FORMAT", "content");

      const result = postOutgoingWebhook("定期お知らせ");
      expect(result.ok).toBe(true);
      expect(fetchSpy).toHaveBeenCalledWith(
        "https://example.com/hook",
        expect.objectContaining({
          method: "post",
          contentType: "application/json",
          muteHttpExceptions: true,
        }),
      );
      expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.payload))).toEqual({
        content: "定期お知らせ",
      });
    });

    test("OUTGOING_WEBHOOK_URL が未設定なら MissingPropertyError を投げる", () => {
      expect(() => postOutgoingWebhook("hello")).toThrow(MissingPropertyError);
    });
  });

  describe("Google Chat 能動投稿 & 同期応答", () => {
    test("スレッドキー指定で messageReplyOption クエリ付き投稿ができる", () => {
      backingStore.set(
        "OUTGOING_WEBHOOK_URL",
        "https://chat.googleapis.com/v1/spaces/AAA/messages?key=k&token=t",
      );

      const result = postToGoogleChat({
        text: "日次レポートです",
        threadKey: "daily-2026-12-15",
      });

      expect(result.ok).toBe(true);
      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        "https://chat.googleapis.com/v1/spaces/AAA/messages?key=k&token=t&messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD",
      );
      expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.payload))).toEqual({
        text: "日次レポートです",
        thread: { threadKey: "daily-2026-12-15" },
      });

      const strictResult = postToGoogleChat({
        text: "既存スレッド厳格返信",
        threadKey: "daily-2026-12-15",
        replyFallbackToNewThread: false,
      });
      expect(strictResult.ok).toBe(true);
      expect(fetchSpy.mock.calls[1]?.[0]).toBe(
        "https://chat.googleapis.com/v1/spaces/AAA/messages?key=k&token=t&messageReplyOption=REPLY_MESSAGE_OR_FAIL",
      );
    });

    test("Cards v2 のみ指定して投稿でき、空投稿はバリデーションエラーになる", () => {
      const cardRes = postToGoogleChat({
        webhookUrl: "https://chat.googleapis.com/v1/spaces/AAA/messages",
        cardsV2: [{ cardId: "status-card", card: { header: { title: "OK" } } }],
      });
      expect(cardRes.ok).toBe(true);

      const emptyRes = postToGoogleChat({
        webhookUrl: "https://chat.googleapis.com/v1/spaces/AAA/messages",
      });
      expect(emptyRes.ok).toBe(false);
      expect(emptyRes.error).toContain("text or cardsV2");
    });

    test("createGoogleChatReply が同期 JSON レスポンスを返す", () => {
      const output = createGoogleChatReply({ text: "承知しました" });
      expect(JSON.parse(output.getContent())).toEqual({ text: "承知しました" });
    });
  });

  describe("LINE Messaging API 返信・Push・Broadcast", () => {
    test("replyToLine / pushToLine / broadcastToLine が Bearer トークン付きで送信する", () => {
      backingStore.set("LINE_CHANNEL_ACCESS_TOKEN", "line-secret-token");

      const replyRes = replyToLine({
        replyToken: "reply-token-123",
        messages: [{ type: "text", text: "こんにちは" }],
      });
      expect(replyRes.ok).toBe(true);
      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        "https://api.line.me/v2/bot/message/reply",
      );
      expect(fetchSpy.mock.calls[0]?.[1]?.headers).toEqual({
        Authorization: "Bearer line-secret-token",
      });
      expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.payload))).toEqual({
        replyToken: "reply-token-123",
        messages: [{ type: "text", text: "こんにちは" }],
      });

      const pushRes = pushToLine({
        to: "U1234567890",
        messages: [{ type: "text", text: "能動プッシュ通知" }],
      });
      expect(pushRes.ok).toBe(true);
      expect(fetchSpy.mock.calls[1]?.[0]).toBe(
        "https://api.line.me/v2/bot/message/push",
      );
      expect(JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.payload))).toEqual({
        to: "U1234567890",
        messages: [{ type: "text", text: "能動プッシュ通知" }],
      });

      const broadcastRes = broadcastToLine({
        messages: [{ type: "text", text: "全体告知" }],
      });
      expect(broadcastRes.ok).toBe(true);
      expect(fetchSpy.mock.calls[2]?.[0]).toBe(
        "https://api.line.me/v2/bot/message/broadcast",
      );
    });

    test("メッセージ件数が 0 件または 6 件以上の場合は送信せずエラーを返す", () => {
      backingStore.set("LINE_CHANNEL_ACCESS_TOKEN", "line-secret-token");

      expect(pushToLine({ to: "U1", messages: [] }).ok).toBe(false);
      expect(
        broadcastToLine({
          messages: [
            { type: "text", text: "1" },
            { type: "text", text: "2" },
            { type: "text", text: "3" },
            { type: "text", text: "4" },
            { type: "text", text: "5" },
            { type: "text", text: "6" },
          ],
        }).ok,
      ).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    test("LINE_CHANNEL_ACCESS_TOKEN 未設定時は MissingPropertyError を投げる", () => {
      expect(() =>
        pushToLine({ to: "U1", messages: [{ type: "text", text: "hi" }] }),
      ).toThrow(MissingPropertyError);
    });
  });

  describe("Slack 能動投稿 (Incoming Webhook / response_url / chat.postMessage)", () => {
    test("postToSlackWebhook が blocks と response_type を送信できる", () => {
      const blocks = [
        {
          type: "section",
          text: { type: "mrkdwn", text: "*処理が完了しました*" },
        },
      ];
      const result = postToSlackWebhook({
        webhookUrl: "https://hooks.slack.com/actions/T000/111/xxx",
        text: "処理が完了しました",
        blocks,
        responseType: "in_channel",
        threadTs: "1700000000.000100",
      });

      expect(result.ok).toBe(true);
      expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.payload))).toEqual({
        text: "処理が完了しました",
        blocks,
        response_type: "in_channel",
        thread_ts: "1700000000.000100",
      });
    });

    test("postToSlackChannel が chat.postMessage へ送信し、HTTP 200 でも ok:false を失敗検知する", () => {
      backingStore.set("SLACK_BOT_TOKEN", "xoxb-test-token");

      const okRes = postToSlackChannel({
        channel: "C12345",
        text: "チャンネルへの能動投稿",
      });
      expect(okRes.ok).toBe(true);
      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        "https://slack.com/api/chat.postMessage",
      );
      expect(fetchSpy.mock.calls[0]?.[1]?.headers).toEqual({
        Authorization: "Bearer xoxb-test-token",
      });

      fetchSpy.mockReturnValueOnce({
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({ ok: false, error: "channel_not_found" }),
      });

      const apiErrRes = postToSlackChannel({
        channel: "C_INVALID",
        text: "届かないメッセージ",
      });
      expect(apiErrRes.ok).toBe(false);
      expect(apiErrRes.statusCode).toBe(200);
      expect(apiErrRes.error).toBe("Slack API error: channel_not_found");
    });
  });

  describe("Discord 能動投稿 (Webhook / Bot REST API) & 同期応答", () => {
    test("postToDiscordWebhook が HTTP 204 成功と thread_id クエリを正しく処理する", () => {
      fetchSpy.mockReturnValueOnce({
        getResponseCode: () => 204,
        getContentText: () => "",
      });

      const result = postToDiscordWebhook({
        webhookUrl: "https://discord.com/api/webhooks/12345/abcdef",
        content: "スレッドへの投稿",
        username: "GAS Bot",
        threadId: "987654321",
        wait: true,
      });

      expect(result.ok).toBe(true);
      expect(result.statusCode).toBe(204);
      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        "https://discord.com/api/webhooks/12345/abcdef?thread_id=987654321&wait=true",
      );
      expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.payload))).toEqual({
        content: "スレッドへの投稿",
        username: "GAS Bot",
      });
    });

    test("postToDiscordChannel が Bot トークンヘッダー付きで REST API へ投稿する", () => {
      backingStore.set("DISCORD_BOT_TOKEN", "discord-bot-secret");

      const result = postToDiscordChannel({
        channelId: "1122334455",
        content: "チャンネルお知らせ",
        embeds: [{ title: "Deploy Report", description: "Success" }],
      });

      expect(result.ok).toBe(true);
      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        "https://discord.com/api/v10/channels/1122334455/messages",
      );
      expect(fetchSpy.mock.calls[0]?.[1]?.headers).toEqual({
        Authorization: "Bot discord-bot-secret",
      });
    });

    test("createDiscordInteractionReply が type:4 同期レスポンス（ephemeral 対応）を返す", () => {
      const output = createDiscordInteractionReply({
        content: "Pong!",
        ephemeral: true,
      });
      expect(JSON.parse(output.getContent())).toEqual({
        type: 4,
        data: {
          content: "Pong!",
          flags: 64,
        },
      });
    });
  });
});
