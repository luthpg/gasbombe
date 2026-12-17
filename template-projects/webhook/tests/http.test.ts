import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  errorJson,
  getQueryParam,
  isFormUrlEncodedPost,
  isRecord,
  jsonResponse,
  okJson,
  parseFormPayload,
  parseJsonBody,
  postJson,
} from "@/lib/http";

describe("http helpers", () => {
  let setMimeType: ReturnType<
    typeof vi.fn<
      (mimeType: GoogleAppsScript.Content.MimeType) => {
        getContent: () => string;
      }
    >
  >;
  let lastContent: string;

  beforeEach(() => {
    vi.clearAllMocks();
    lastContent = "";
    setMimeType = vi
      .fn<
        (mimeType: GoogleAppsScript.Content.MimeType) => {
          getContent: () => string;
        }
      >()
      .mockImplementation(function (this: { getContent: () => string }) {
        return this;
      });

    mockChain<
      "ContentService.createTextOutput",
      typeof ContentService.createTextOutput
    >("ContentService.createTextOutput", (content?: string) => {
      lastContent = content ?? "";
      return {
        setMimeType,
        getContent: () => lastContent,
      };
    });
  });

  test("jsonResponse / okJson / errorJson が JSON MIME Type 付きで返却される", () => {
    const raw = jsonResponse({ text: "hello" });
    expect(JSON.parse(raw.getContent())).toEqual({ text: "hello" });
    expect(setMimeType).toHaveBeenCalledWith(ContentService.MimeType.JSON);

    const ok = okJson({ count: 2 });
    expect(JSON.parse(ok.getContent())).toEqual({
      ok: true,
      data: { count: 2 },
    });

    const err = errorJson("BAD_REQUEST", "Invalid input");
    expect(JSON.parse(err.getContent())).toEqual({
      ok: false,
      error: { code: "BAD_REQUEST", message: "Invalid input" },
    });
  });

  test("parseJsonBody は正常・空ボディ・不正JSONを安全に判定する", () => {
    const validEvent = {
      postData: { contents: '{"type":"message","text":"hi"}' },
    } as GoogleAppsScript.Events.DoPost;
    expect(parseJsonBody(validEvent)).toEqual({
      ok: true,
      data: { type: "message", text: "hi" },
    });

    expect(parseJsonBody(undefined).ok).toBe(false);

    const brokenEvent = {
      postData: { contents: "{broken" },
    } as GoogleAppsScript.Events.DoPost;
    const brokenResult = parseJsonBody(brokenEvent);
    expect(brokenResult.ok).toBe(false);
  });

  test("getQueryParam と isRecord が期待通り動作する", () => {
    const e = {
      parameter: { action: "health", empty: "" },
    } as unknown as GoogleAppsScript.Events.DoGet;

    expect(getQueryParam(e, "action")).toBe("health");
    expect(getQueryParam(e, "empty")).toBeUndefined();
    expect(getQueryParam(e, "missing")).toBeUndefined();

    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);
  });

  test("parseFormPayload はフォームパラメータと payload JSON を安全にパースする", () => {
    const slashEvent = {
      parameter: { command: "/hello", text: "world" },
      postData: { type: "application/x-www-form-urlencoded; charset=utf-8" },
    } as unknown as GoogleAppsScript.Events.DoPost;

    expect(isFormUrlEncodedPost(slashEvent)).toBe(true);
    expect(parseFormPayload(slashEvent)).toEqual({
      ok: true,
      data: {
        params: { command: "/hello", text: "world" },
        jsonPayload: null,
      },
    });

    const fallbackRawEvent = {
      parameter: {},
      postData: {
        type: "application/x-www-form-urlencoded",
        contents: "command=%2Fping&text=hello+gas+100%25",
      },
    } as unknown as GoogleAppsScript.Events.DoPost;

    expect(parseFormPayload(fallbackRawEvent)).toEqual({
      ok: true,
      data: {
        params: { command: "/ping", text: "hello gas 100%" },
        jsonPayload: null,
      },
    });

    const malformedPercentEvent = {
      parameter: {},
      postData: {
        type: "application/x-www-form-urlencoded",
        contents: "text=%",
      },
    } as unknown as GoogleAppsScript.Events.DoPost;
    const malformedResult = parseFormPayload(malformedPercentEvent);
    expect(malformedResult.ok).toBe(false);
    if (!malformedResult.ok) {
      expect(malformedResult.error).toContain("Invalid URL-encoded form body");
    }

    const brokenPayloadEvent = {
      parameter: { payload: "{broken" },
      postData: { type: "application/x-www-form-urlencoded" },
    } as unknown as GoogleAppsScript.Events.DoPost;

    expect(parseFormPayload(brokenPayloadEvent).ok).toBe(false);
    expect(parseFormPayload(undefined).ok).toBe(false);
  });

  test("postJson は HTTP 2xx / 4xx / 空 URL を構造化して返す", () => {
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
        getContentText: () => '{"id":"msg-1"}',
      })
      .mockReturnValueOnce({
        getResponseCode: () => 500,
        getContentText: () => "internal error",
      });

    mockChain("UrlFetchApp.fetch", (url, params) => fetchSpy(url, params));

    expect(postJson("", { hello: true }).ok).toBe(false);

    const okRes = postJson(
      "https://example.com/api",
      { text: "hi" },
      { headers: { Authorization: "Bearer tok" } },
    );
    expect(okRes).toEqual({
      ok: true,
      statusCode: 200,
      body: '{"id":"msg-1"}',
      json: { id: "msg-1" },
    });

    const errRes = postJson("https://example.com/api", { text: "hi" });
    expect(errRes.ok).toBe(false);
    expect(errRes.statusCode).toBe(500);
    expect(errRes.error).toContain("HTTP 500");
  });
});
