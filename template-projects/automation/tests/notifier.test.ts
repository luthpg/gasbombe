import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  createDefaultErrorNotifier,
  createWebhookNotifier,
  DISCORD_MAX_CONTENT_LENGTH,
  formatErrorMessage,
} from "@/lib/notifier";

describe("notifier helpers", () => {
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

  test("formatErrorMessage はジョブ名・時刻・エラー詳細・メタデータを含む", () => {
    const message = formatErrorMessage({
      jobName: "dailySummary",
      error: new Error("Sheet missing"),
      occurredAt: new Date("2026-01-02T03:04:05.000Z"),
      metadata: { itemIndex: 3 },
    });

    expect(message).toContain("[GAS Automation Error] Job: dailySummary");
    expect(message).toContain("2026-01-02T03:04:05.000Z");
    expect(message).toContain("Error: Sheet missing");
    expect(message).toContain('{"itemIndex":3}');

    // 循環参照メタデータでも例外を投げず元エラーを保持する
    const circular: Record<string, unknown> = { label: "loop" };
    circular.self = circular;
    const circularMessage = formatErrorMessage({
      jobName: "dailySummary",
      error: new Error("Original failure"),
      occurredAt: new Date("2026-01-02T03:04:05.000Z"),
      metadata: circular,
    });
    expect(circularMessage).toContain("Error: Original failure");
    expect(circularMessage).toContain("[unserializable metadata]");
  });

  test("createWebhookNotifier は text / content 形式で POST する", () => {
    const slackNotifier = createWebhookNotifier(
      "https://example.com/slack",
      "text",
    );
    slackNotifier({
      jobName: "sync",
      error: new Error("boom"),
      occurredAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      "https://example.com/slack",
      expect.objectContaining({
        method: "post",
        contentType: "application/json",
        muteHttpExceptions: true,
      }),
    );
    const slackPayload = JSON.parse(
      String(fetchSpy.mock.calls[0]?.[1]?.payload),
    );
    expect(typeof slackPayload.text).toBe("string");

    const discordNotifier = createWebhookNotifier(
      "https://example.com/discord",
      "content",
    );
    discordNotifier({
      jobName: "sync",
      error: "raw error",
      occurredAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    const discordPayload = JSON.parse(
      String(fetchSpy.mock.calls[1]?.[1]?.payload),
    );
    expect(typeof discordPayload.content).toBe("string");

    discordNotifier({
      jobName: "sync",
      error: "x".repeat(2_500),
      occurredAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const truncatedPayload = JSON.parse(
      String(fetchSpy.mock.calls[2]?.[1]?.payload),
    );
    expect(truncatedPayload.content.length).toBeLessThanOrEqual(
      DISCORD_MAX_CONTENT_LENGTH,
    );
    expect(truncatedPayload.content).toContain("... (truncated)");
  });

  test("createDefaultErrorNotifier は Webhook 未設定時はログのみ出力し、送信失敗時も例外を漏らさない", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const notifier = createDefaultErrorNotifier();

    notifier({
      jobName: "dailySummary",
      error: new Error("first error"),
      occurredAt: new Date(),
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    backingStore.set("ERROR_WEBHOOK_URL", "https://example.com/hook");
    fetchSpy.mockImplementation(() => {
      throw new Error("network down");
    });

    expect(() =>
      notifier({
        jobName: "dailySummary",
        error: new Error("second error"),
        occurredAt: new Date(),
      }),
    ).not.toThrow();

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
