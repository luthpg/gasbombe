export interface ApiSuccessBody<T = undefined> {
  readonly ok: true;
  readonly data?: T;
}

export interface ApiErrorBody {
  readonly ok: false;
  readonly error: {
    readonly code: string;
    readonly message: string;
  };
}

export type ParseJsonResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string };

export interface ParsedFormPayload {
  readonly params: Readonly<Record<string, string>>;
  /** Slack Interactivity などの `payload` フィールドに含まれる JSON（存在しない場合は null） */
  readonly jsonPayload: Record<string, unknown> | null;
}

export interface HttpPostOptions {
  readonly headers?: Readonly<Record<string, string>>;
}

export interface HttpPostResult {
  readonly ok: boolean;
  readonly statusCode: number;
  readonly body: string;
  readonly json?: unknown;
  readonly error?: string;
}

/**
 * 任意のペイロードを application/json の TextOutput として返却する。
 * Google Chat の `{ text: "..." }` や Slack の `{ challenge: "..." }` のような
 * プラットフォーム固有レスポンスを返す際に使用します。
 */
export function jsonResponse<T>(
  payload: T,
): GoogleAppsScript.Content.TextOutput {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

/**
 * 標準化された成功 JSON レスポンスを返却する。
 */
export function okJson<T = undefined>(
  data?: T,
): GoogleAppsScript.Content.TextOutput {
  const body: ApiSuccessBody<T> =
    data === undefined ? { ok: true } : { ok: true, data };
  return jsonResponse(body);
}

/**
 * 標準化されたエラー JSON レスポンスを返却する。
 * GAS の ContentService は HTTP ステータスコードを任意指定できないため、
 * `ok: false` とエラーコードで異常系を表現します。
 */
export function errorJson(
  code: string,
  message: string,
): GoogleAppsScript.Content.TextOutput {
  const body: ApiErrorBody = {
    ok: false,
    error: {
      code,
      message,
    },
  };
  return jsonResponse(body);
}

/**
 * 値がプレーンな JSON オブジェクトであることを判定する型ガード。
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * doPost イベントの JSON ボディを安全にパースする。
 */
export function parseJsonBody<T = Record<string, unknown>>(
  e: GoogleAppsScript.Events.DoPost | undefined,
): ParseJsonResult<T> {
  const raw = e?.postData?.contents;
  if (raw == null || raw.trim() === "") {
    return { ok: false, error: "Request body is empty." };
  }

  try {
    const parsed = JSON.parse(raw) as T;
    return { ok: true, data: parsed };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Invalid JSON body: ${detail}` };
  }
}

/**
 * クエリパラメータを安全に取得する。
 */
export function getQueryParam(
  e: GoogleAppsScript.Events.DoGet | GoogleAppsScript.Events.DoPost | undefined,
  key: string,
): string | undefined {
  const value = e?.parameter?.[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * リクエストが `application/x-www-form-urlencoded` 形式であるかを判定する。
 */
export function isFormUrlEncodedPost(
  e: GoogleAppsScript.Events.DoPost | undefined,
): boolean {
  const contentType = e?.postData?.type?.toLowerCase() ?? "";
  return contentType.startsWith("application/x-www-form-urlencoded");
}

/**
 * Slack Slash Commands や Interactivity 等の `application/x-www-form-urlencoded` POST を安全にパースする。
 * `e.parameter.payload` が JSON オブジェクト文字列であれば `jsonPayload` として展開します。
 */
export function parseFormPayload(
  e: GoogleAppsScript.Events.DoPost | undefined,
): ParseJsonResult<ParsedFormPayload> {
  const params: Record<string, string> = {};
  const rawParams = e?.parameter;

  if (rawParams != null) {
    for (const [key, value] of Object.entries(rawParams)) {
      if (typeof value === "string") {
        params[key] = value;
      }
    }
  }

  // `e.parameter` が空かつ `e.postData.contents` に `k=v&...` がある場合も補完パースする
  if (
    Object.keys(params).length === 0 &&
    typeof e?.postData?.contents === "string" &&
    e.postData.contents.trim() !== ""
  ) {
    try {
      for (const pair of e.postData.contents.split("&")) {
        if (pair === "") {
          continue;
        }
        const eqIndex = pair.indexOf("=");
        const rawKey = eqIndex >= 0 ? pair.slice(0, eqIndex) : pair;
        const rawVal = eqIndex >= 0 ? pair.slice(eqIndex + 1) : "";
        const key = decodeURIComponent(rawKey.replace(/\+/g, " "));
        const val = decodeURIComponent(rawVal.replace(/\+/g, " "));
        params[key] = val;
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `Invalid URL-encoded form body: ${detail}` };
    }
  }

  if (Object.keys(params).length === 0) {
    return { ok: false, error: "Form body is empty." };
  }

  let jsonPayload: Record<string, unknown> | null = null;
  if (typeof params.payload === "string" && params.payload.trim() !== "") {
    try {
      const parsed = JSON.parse(params.payload) as unknown;
      if (!isRecord(parsed)) {
        return {
          ok: false,
          error: "Form payload field must be a JSON object.",
        };
      }
      jsonPayload = parsed;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `Invalid JSON in form payload: ${detail}` };
    }
  }

  return {
    ok: true,
    data: {
      params,
      jsonPayload,
    },
  };
}

/**
 * `UrlFetchApp.fetch` を用いて JSON ボディを安全に POST 送信する共通ヘルパー。
 * `muteHttpExceptions: true` を常に有効化し、HTTP ステータスコードとレスポンスボディを構造化して返却します。
 */
export function postJson(
  url: string,
  payload: unknown,
  options?: HttpPostOptions,
): HttpPostResult {
  if (url.trim() === "") {
    return {
      ok: false,
      statusCode: 0,
      body: "",
      error: "Target URL must not be empty.",
    };
  }

  const fetchOptions: GoogleAppsScript.URL_Fetch.URLFetchRequestOptions = {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    ...(options?.headers != null ? { headers: { ...options.headers } } : {}),
  };

  const response = UrlFetchApp.fetch(url, fetchOptions);
  const statusCode = response.getResponseCode();
  const body = response.getContentText();

  let json: unknown;
  if (body.trim() !== "") {
    try {
      json = JSON.parse(body) as unknown;
    } catch {
      // Plain text ("ok") や空ボディ (HTTP 204) はそのまま許容する
    }
  }

  const ok = statusCode >= 200 && statusCode < 300;
  return {
    ok,
    statusCode,
    body,
    ...(json !== undefined ? { json } : {}),
    ...(ok ? {} : { error: `HTTP ${statusCode}: ${body}` }),
  };
}
