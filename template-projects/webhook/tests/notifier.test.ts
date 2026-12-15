import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  createDefaultErrorNotifier,
  createWebhookErrorNotifier,
  formatWebhookErrorMessage,
} from "@/lib/notifier";

describe("webhook notifier helpers", () => {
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
        getContentText: () => "ok",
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
  });

  test("formatWebhookErrorMessage はメソッド・ルート・時刻・エラー詳細を含む", () => {
    const message = formatWebhookErrorMessage({
      method: "POST",
      routeKey: "webhook",
      error: new Error("boom"),
      occurredAt: new Date("2026-12-15T01:00:00.000Z"),
    });

    expect(message).toContain("[GAS Webhook Error] POST route: webhook");
    expect(message).toContain("2026-12-15T01:00:00.000Z");
    expect(message).toContain("Error: boom");
  });

  test("createWebhookErrorNotifier は text / content 形式で POST する", () => {
    const slackNotifier = createWebhookErrorNotifier(
      "https://example.com/slack",
      "text",
    );
    slackNotifier({
      method: "POST",
      routeKey: "webhook",
      error: new Error("failed"),
      occurredAt: new Date("2026-12-15T01:00:00.000Z"),
    });

    const slackPayload = JSON.parse(
      String(fetchSpy.mock.calls[0]?.[1]?.payload),
    );
    expect(typeof slackPayload.text).toBe("string");

    const discordNotifier = createWebhookErrorNotifier(
      "https://example.com/discord",
      "content",
    );
    discordNotifier({
      method: "GET",
      routeKey: "health",
      error: "raw error",
      occurredAt: new Date("2026-12-15T01:00:00.000Z"),
    });

    const discordPayload = JSON.parse(
      String(fetchSpy.mock.calls[1]?.[1]?.payload),
    );
    expect(typeof discordPayload.content).toBe("string");
  });

  test("createDefaultErrorNotifier は未設定時は送信せず、設定時は送信し、失敗時も例外を漏らさない", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const notifier = createDefaultErrorNotifier();

    notifier({
      method: "POST",
      routeKey: "webhook",
      error: new Error("first"),
      occurredAt: new Date(),
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    backingStore.set("ERROR_WEBHOOK_URL", "https://example.com/hook");
    notifier({
      method: "POST",
      routeKey: "webhook",
      error: new Error("second"),
      occurredAt: new Date(),
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockImplementation(() => {
      throw new Error("network error");
    });
    expect(() =>
      notifier({
        method: "POST",
        routeKey: "webhook",
        error: new Error("third"),
        occurredAt: new Date(),
      }),
    ).not.toThrow();

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
