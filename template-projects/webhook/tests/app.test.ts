import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { doGet, doPost, postBotMessage } from "@/app";
import { okJson } from "@/lib/http";
import {
  createSharedTokenMiddleware,
  resolveRouteKey,
  routePost,
  verifySharedToken,
} from "@/lib/router";

describe("webhook app entrypoints", () => {
  let backingStore: Map<string, string>;
  let tryLock: ReturnType<typeof vi.fn<(timeoutInMillis: number) => boolean>>;
  let releaseLock: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.clearAllMocks();
    backingStore = new Map<string, string>();
    tryLock = vi
      .fn<(timeoutInMillis: number) => boolean>()
      .mockReturnValue(true);
    releaseLock = vi.fn<() => void>();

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

    mockChain("LockService.getScriptLock", () => ({
      tryLock,
      releaseLock,
    }));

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

  test("doGet はヘルスチェック JSON を返す", () => {
    const e = {
      parameter: { action: "health" },
    } as unknown as GoogleAppsScript.Events.DoGet;

    const output = doGet(e);
    const parsed = JSON.parse(output.getContent());

    expect(parsed.ok).toBe(true);
    expect(parsed.data.status).toBe("healthy");
    expect(typeof parsed.data.timestamp).toBe("string");
  });

  test("doPost は Webhook ペイロードを排他制御付きで処理し JSON を返す", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const e = {
      parameter: {},
      postData: {
        contents: JSON.stringify({ type: "message", text: "Hello Bot" }),
      },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const output = doPost(e);
    const parsed = JSON.parse(output.getContent());

    expect(parsed).toEqual({
      ok: true,
      data: {
        received: true,
        eventType: "message",
      },
    });
    expect(tryLock).toHaveBeenCalledWith(10_000);
    expect(releaseLock).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith("[webhook] Received event: message");
    logSpy.mockRestore();
  });

  test("doPost は LINE の空 events 検証ペイロードにロックなしで即時応答する", () => {
    const e = {
      parameter: {},
      postData: {
        contents: JSON.stringify({ destination: "Udeadbeef", events: [] }),
      },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const parsed = JSON.parse(doPost(e).getContent());
    expect(parsed).toEqual({
      ok: true,
      data: {
        received: true,
        eventType: "verification",
        processedEvents: 0,
      },
    });
    expect(tryLock).not.toHaveBeenCalled();
  });

  test("doPost は Slack url_verification チャレンジに即時応答する", () => {
    const e = {
      parameter: {},
      postData: {
        contents: JSON.stringify({
          type: "url_verification",
          challenge: "challenge-token-xyz",
        }),
      },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const output = doPost(e);
    expect(JSON.parse(output.getContent())).toEqual({
      challenge: "challenge-token-xyz",
    });
    expect(tryLock).not.toHaveBeenCalled();
  });

  test("WEBHOOK_SECRET 設定時はトークン検証を行い、不正なリクエストを拒否する", () => {
    backingStore.set("WEBHOOK_SECRET", "top-secret");

    const invalidEvent = {
      parameter: { token: "wrong-secret" },
      postData: {
        contents: JSON.stringify({ type: "message" }),
      },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const rejected = JSON.parse(doPost(invalidEvent).getContent());
    expect(rejected.ok).toBe(false);
    expect(rejected.error.code).toBe("UNAUTHORIZED");

    const validEvent = {
      parameter: { token: "top-secret" },
      postData: {
        contents: JSON.stringify({ type: "message" }),
      },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const accepted = JSON.parse(doPost(validEvent).getContent());
    expect(accepted.ok).toBe(true);
  });

  test("doPost でロック取得失敗時は LOCK_TIMEOUT JSON を返す", () => {
    tryLock.mockReturnValue(false);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const e = {
      parameter: {},
      postData: {
        contents: JSON.stringify({ type: "message" }),
      },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const parsed = JSON.parse(doPost(e).getContent());
    expect(parsed.ok).toBe(false);
    expect(parsed.error.code).toBe("LOCK_TIMEOUT");
    errorSpy.mockRestore();
  });

  test("設定エラー時は内部詳細を漏らさず汎用 CONFIGURATION_ERROR を返す", () => {
    backingStore.set("LOCK_TIMEOUT_MS", "not-a-number-secret");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const e = {
      parameter: {},
      postData: {
        contents: JSON.stringify({ type: "message" }),
      },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const parsed = JSON.parse(doPost(e).getContent());
    expect(parsed).toEqual({
      ok: false,
      error: {
        code: "CONFIGURATION_ERROR",
        message: "Server configuration error.",
      },
    });
    expect(parsed.error.message).not.toContain("LOCK_TIMEOUT_MS");
    expect(parsed.error.message).not.toContain("not-a-number-secret");
    errorSpy.mockRestore();
  });

  test("routePost は未捕捉エラー時に onError 通知フックを呼び出す", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onError = vi.fn();
    const e = {
      parameter: { action: "broken" },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const parsed = JSON.parse(
      routePost(
        e,
        {
          broken: () => {
            throw new Error("unexpected failure");
          },
        },
        undefined,
        { onError },
      ).getContent(),
    );

    expect(parsed.ok).toBe(false);
    expect(parsed.error.code).toBe("INTERNAL_ERROR");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        routeKey: "broken",
      }),
    );
    errorSpy.mockRestore();
  });

  test("verifySharedToken は一致・不一致・空文字を正しく判定する", () => {
    expect(verifySharedToken("abc", "abc")).toBe(true);
    expect(verifySharedToken("abc", "abd")).toBe(false);
    expect(verifySharedToken("ab", "abc")).toBe(false);
    expect(verifySharedToken(undefined, "abc")).toBe(false);
    expect(verifySharedToken("abc", "")).toBe(false);
  });

  test("resolveRouteKey は前後スラッシュを線形時間で除去する", () => {
    const e = {
      parameter: {},
      pathInfo: "///chat/events///",
    } as unknown as GoogleAppsScript.Events.DoPost;

    expect(resolveRouteKey(e)).toBe("chat/events");
  });

  test("routePost は Hono/Express スタイルのミドルウェアを順次実行し、共有トークンミドルウェアで追加ルートも保護できる", () => {
    backingStore.set("WEBHOOK_SECRET", "shared-secret");
    const order: string[] = [];

    const tracingMiddleware = (
      _e: GoogleAppsScript.Events.DoPost,
      next: () => GoogleAppsScript.Content.TextOutput,
    ) => {
      order.push("before");
      const res = next();
      order.push("after");
      return res;
    };

    const unauthEvent = {
      parameter: { action: "chat" },
      postData: { contents: JSON.stringify({ text: "hi" }) },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const rejected = JSON.parse(
      routePost(
        unauthEvent,
        {
          chat: () => {
            order.push("handler");
            return okJson({ handled: true });
          },
        },
        undefined,
        {
          middlewares: [createSharedTokenMiddleware(), tracingMiddleware],
        },
      ).getContent(),
    );
    expect(rejected.ok).toBe(false);
    expect(rejected.error.code).toBe("UNAUTHORIZED");
    expect(order).toEqual([]);

    const authEvent = {
      parameter: { action: "chat", token: "shared-secret" },
      postData: { contents: JSON.stringify({ text: "hi" }) },
    } as unknown as GoogleAppsScript.Events.DoPost;

    const accepted = JSON.parse(
      routePost(
        authEvent,
        {
          chat: () => {
            order.push("handler");
            return okJson({ handled: true });
          },
        },
        undefined,
        {
          middlewares: [createSharedTokenMiddleware(), tracingMiddleware],
        },
      ).getContent(),
    );
    expect(accepted).toEqual({ ok: true, data: { handled: true } });
    expect(order).toEqual(["before", "handler", "after"]);
  });

  test("postBotMessage は文字列引数と時間駆動トリガーイベント引数を区別して能動投稿する", () => {
    const fetchSpy = vi
      .fn<
        (
          url: string,
          params?: GoogleAppsScript.URL_Fetch.URLFetchRequestOptions,
        ) => {
          getResponseCode: () => number;
          getContentText: () => string;
        }
      >()
      .mockReturnValueOnce({
        getResponseCode: () => 200,
        getContentText: () => "ok",
      })
      .mockReturnValueOnce({
        getResponseCode: () => 200,
        getContentText: () => "ok",
      })
      .mockReturnValueOnce({
        getResponseCode: () => 500,
        getContentText: () => "server error",
      });
    mockChain("UrlFetchApp.fetch", (url, params) => fetchSpy(url, params));
    backingStore.set("OUTGOING_WEBHOOK_URL", "https://example.com/outgoing");

    const okResult = postBotMessage("起動テスト通知");
    expect(okResult.ok).toBe(true);
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.payload))).toEqual({
      text: "起動テスト通知",
    });

    // GAS 時間駆動トリガーから第 1 引数にイベントオブジェクトが渡された場合は既定メッセージを使う
    const triggerEvent = {
      year: 2026,
      month: 12,
      "day-of-month": 16,
      hour: 9,
      minute: 0,
      second: 0,
      "day-of-week": 3,
      "week-of-year": 51,
      authMode: {} as GoogleAppsScript.Script.AuthMode,
      triggerUid: "trigger-1",
      timezone: "Asia/Tokyo",
    } as GoogleAppsScript.Events.TimeDriven;
    const triggerResult = postBotMessage(triggerEvent);
    expect(triggerResult.ok).toBe(true);
    expect(JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.payload))).toEqual({
      text: "Hello from GAS Bot",
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const failResult = postBotMessage("失敗テスト");
    expect(failResult.ok).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
