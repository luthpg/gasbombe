import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { doPost } from "@/app";
import { isRecord, parseJsonBody } from "@/lib/http";
import {
  createDiscordInteractionReply,
  createGoogleChatReply,
  postToDiscordWebhook,
  postToSlackWebhook,
  replyToLine,
} from "@/lib/messenger";
import { routePost } from "@/lib/router";

describe("プラットフォーム別 Webhook ユースケース (Google Chat / LINE / Slack / Discord)", () => {
  let propStore: Map<string, string>;
  let cacheStore: Map<string, string>;
  let tryLock: ReturnType<typeof vi.fn<(timeoutInMillis: number) => boolean>>;
  let releaseLock: ReturnType<typeof vi.fn<() => void>>;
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
    propStore = new Map<string, string>();
    cacheStore = new Map<string, string>();
    tryLock = vi
      .fn<(timeoutInMillis: number) => boolean>()
      .mockReturnValue(true);
    releaseLock = vi.fn<() => void>();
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
      getProperty: (key: string) => propStore.get(key) ?? null,
      setProperty: (key: string, value: string) => {
        propStore.set(key, value);
        return {} as GoogleAppsScript.Properties.Properties;
      },
      deleteProperty: (key: string) => {
        propStore.delete(key);
        return {} as GoogleAppsScript.Properties.Properties;
      },
    }));

    mockChain("CacheService.getScriptCache", () => ({
      get: (key: string) => cacheStore.get(key) ?? null,
      put: (key: string, value: string) => {
        cacheStore.set(key, value);
      },
      remove: (key: string) => {
        cacheStore.delete(key);
      },
      removeAll: (keys: string[]) => {
        for (const k of keys) {
          cacheStore.delete(k);
        }
      },
    }));

    mockChain("LockService.getScriptLock", () => ({
      tryLock,
      releaseLock,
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

  describe("Google Chat ユースケース", () => {
    test("MESSAGE イベントとボディ内 token 検証が正常に通過する", () => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      propStore.set("WEBHOOK_SECRET", "gchat-verify-token");

      const event = {
        parameter: {},
        postData: {
          type: "application/json",
          contents: JSON.stringify({
            type: "MESSAGE",
            token: "gchat-verify-token",
            space: { name: "spaces/AAAA", type: "ROOM" },
            message: {
              text: "@Bot ステータス確認",
              argumentText: "ステータス確認",
            },
          }),
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      const body = JSON.parse(doPost(event).getContent());
      expect(body).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "MESSAGE",
        },
      });
      expect(releaseLock).toHaveBeenCalledTimes(1);
      logSpy.mockRestore();
    });

    test("Workspace Add-on 形式ペイロードと同期テキスト返信ルートが動作する", () => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const addonEvent = {
        parameter: {},
        postData: {
          type: "application/json",
          contents: JSON.stringify({
            chat: {
              messagePayload: {
                message: { text: "hello from workspace addon" },
              },
            },
          }),
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      expect(JSON.parse(doPost(addonEvent).getContent())).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "google_chat",
        },
      });

      const syncReplyEvent = {
        parameter: { action: "gchat" },
        postData: {
          type: "application/json",
          contents: JSON.stringify({
            type: "MESSAGE",
            message: { text: "こんにちは" },
          }),
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      const replyOutput = routePost(syncReplyEvent, {
        gchat: (e) => {
          const parsed = parseJsonBody<unknown>(e);
          const msg =
            parsed.ok && isRecord(parsed.data) && isRecord(parsed.data.message)
              ? String(parsed.data.message.text ?? "")
              : "";
          return createGoogleChatReply({ text: `Echo: ${msg}` });
        },
      });

      expect(JSON.parse(replyOutput.getContent())).toEqual({
        text: "Echo: こんにちは",
      });
      logSpy.mockRestore();
    });
  });

  describe("LINE Messaging API ユースケース", () => {
    test("複数イベントの順次処理と webhookEventId によるリトライ重複排除が動作する", () => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const payload = {
        destination: "Udeadbeef",
        events: [
          {
            type: "message",
            webhookEventId: "01JLINE001",
            replyToken: "reply-1",
            source: { type: "user", userId: "U111" },
            message: { type: "text", id: "m1", text: "1通目" },
          },
          {
            type: "message",
            webhookEventId: "01JLINE002",
            replyToken: "reply-2",
            source: { type: "user", userId: "U222" },
            message: { type: "text", id: "m2", text: "2通目" },
          },
        ],
      };

      const event = {
        parameter: {},
        postData: {
          type: "application/json",
          contents: JSON.stringify(payload),
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      const first = JSON.parse(doPost(event).getContent());
      expect(first).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "line_events",
          processedEvents: 2,
        },
      });

      // 同じ webhookEventId のリトライ配信は重複排除される
      const retry = JSON.parse(doPost(event).getContent());
      expect(retry).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "line_events",
          processedEvents: 0,
          deduplicated: true,
        },
      });
      logSpy.mockRestore();
    });

    test("LINE 受信後に replyToLine で Reply API へ返信するフローが動作する", () => {
      propStore.set("LINE_CHANNEL_ACCESS_TOKEN", "line-token");
      const event = {
        parameter: { action: "line" },
        postData: {
          type: "application/json",
          contents: JSON.stringify({
            events: [
              {
                type: "message",
                replyToken: "rt-999",
                message: { type: "text", text: "予約確認" },
              },
            ],
          }),
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      const output = routePost(event, {
        line: (e) => {
          const parsed = parseJsonBody<unknown>(e);
          if (
            parsed.ok &&
            isRecord(parsed.data) &&
            Array.isArray(parsed.data.events)
          ) {
            for (const item of parsed.data.events) {
              if (isRecord(item) && typeof item.replyToken === "string") {
                replyToLine({
                  replyToken: item.replyToken,
                  messages: [{ type: "text", text: "確認しました" }],
                });
              }
            }
          }
          return createGoogleChatReply({ text: "ok" });
        },
      });

      expect(output.getContent()).toBe('{"text":"ok"}');
      expect(fetchSpy).toHaveBeenCalledWith(
        "https://api.line.me/v2/bot/message/reply",
        expect.objectContaining({
          headers: { Authorization: "Bearer line-token" },
        }),
      );
    });
  });

  describe("Slack ユースケース", () => {
    test("Events API の event_callback 重複排除と Bot 自己メッセージスキップが動作する", () => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const mentionEvent = {
        parameter: {},
        postData: {
          type: "application/json",
          contents: JSON.stringify({
            type: "event_callback",
            event_id: "Ev000123",
            event: {
              type: "app_mention",
              user: "U123",
              text: "<@U_BOT> help",
              channel: "C123",
            },
          }),
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      expect(JSON.parse(doPost(mentionEvent).getContent())).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "app_mention",
        },
      });

      // Slack 3秒リトライによる同一 event_id 再送は重複排除される
      expect(JSON.parse(doPost(mentionEvent).getContent())).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "app_mention",
          deduplicated: true,
        },
      });

      // Bot 自身のメッセージ投稿は無限ループ防止でスキップされる
      const selfBotEvent = {
        parameter: {},
        postData: {
          type: "application/json",
          contents: JSON.stringify({
            type: "event_callback",
            event_id: "Ev000124",
            event: {
              type: "message",
              bot_id: "B999",
              text: "Bot reply",
              channel: "C123",
            },
          }),
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      expect(JSON.parse(doPost(selfBotEvent).getContent())).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "message",
          skipped: true,
        },
      });
      logSpy.mockRestore();
    });

    test("Slash Command (application/x-www-form-urlencoded) と response_url 遅延返信が動作する", () => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      propStore.set("WEBHOOK_SECRET", "slack-slash-token");

      const slashEvent = {
        parameter: {
          token: "slack-slash-token",
          command: "/status",
          text: "prod",
          user_id: "U123",
          response_url: "https://hooks.slack.com/commands/T1/2/abc",
        },
        postData: {
          type: "application/x-www-form-urlencoded",
          contents:
            "token=slack-slash-token&command=%2Fstatus&text=prod&user_id=U123",
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      expect(JSON.parse(doPost(slashEvent).getContent())).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "/status",
        },
      });

      const delayed = postToSlackWebhook({
        webhookUrl: "https://hooks.slack.com/commands/T1/2/abc",
        text: "prod is healthy",
        responseType: "ephemeral",
      });
      expect(delayed.ok).toBe(true);
      logSpy.mockRestore();
    });

    test("Interactivity (フォーム内 payload JSON) を正常に受信できる", () => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      propStore.set("WEBHOOK_SECRET", "slack-interactive-token");

      const interactiveEvent = {
        parameter: {
          payload: JSON.stringify({
            type: "block_actions",
            token: "slack-interactive-token",
            user: { id: "U123" },
            actions: [{ action_id: "approve_btn" }],
          }),
        },
        postData: {
          type: "application/x-www-form-urlencoded",
          contents: "payload=...",
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      expect(JSON.parse(doPost(interactiveEvent).getContent())).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "block_actions",
        },
      });
      logSpy.mockRestore();
    });
  });

  describe("Discord ユースケース", () => {
    test("Interactions PING (type: 1) にロックなしで PONG (type: 1) を即返却する", () => {
      propStore.set("WEBHOOK_SECRET", "proxy-shared-secret");

      const pingEvent = {
        parameter: { token: "proxy-shared-secret" },
        postData: {
          type: "application/json",
          contents: JSON.stringify({ type: 1 }),
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      expect(JSON.parse(doPost(pingEvent).getContent())).toEqual({ type: 1 });
      expect(tryLock).not.toHaveBeenCalled();
    });

    test("APPLICATION_COMMAND (type: 2) の重複排除・同期応答・能動フォローアップが動作する", () => {
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const commandEvent = {
        parameter: {},
        postData: {
          type: "application/json",
          contents: JSON.stringify({
            id: "123456789012345678",
            type: 2,
            data: { name: "ping" },
            channel_id: "999888777",
          }),
        },
      } as unknown as GoogleAppsScript.Events.DoPost;

      expect(JSON.parse(doPost(commandEvent).getContent())).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "discord:ping",
        },
      });

      // 同一 interaction id の重複受信を排除
      expect(JSON.parse(doPost(commandEvent).getContent())).toEqual({
        ok: true,
        data: {
          received: true,
          eventType: "discord:ping",
          deduplicated: true,
        },
      });

      // 専用ルートで同期応答 + Webhook 能動投稿を組み合わせる例
      const syncCmd = routePost(
        {
          parameter: { action: "discord" },
          postData: {
            type: "application/json",
            contents: JSON.stringify({ type: 2, data: { name: "ping" } }),
          },
        } as unknown as GoogleAppsScript.Events.DoPost,
        {
          discord: () => createDiscordInteractionReply({ content: "Pong!" }),
        },
      );
      expect(JSON.parse(syncCmd.getContent())).toEqual({
        type: 4,
        data: { content: "Pong!" },
      });

      fetchSpy.mockReturnValueOnce({
        getResponseCode: () => 204,
        getContentText: () => "",
      });
      const followUp = postToDiscordWebhook({
        webhookUrl: "https://discord.com/api/webhooks/111/secret",
        content: "処理ログを保存しました",
      });
      expect(followUp.ok).toBe(true);
      logSpy.mockRestore();
    });
  });
});
