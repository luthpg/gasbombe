import {
  appProperties,
  InvalidPropertyValueError,
  MissingPropertyError,
} from "@/config/properties";
import {
  errorJson,
  getQueryParam,
  isFormUrlEncodedPost,
  isRecord,
  parseFormPayload,
  parseJsonBody,
} from "@/lib/http";
import { LockTimeoutError } from "@/lib/lock";
import {
  createDefaultErrorNotifier,
  type WebhookErrorNotifier,
} from "@/lib/notifier";

export type GetHandler = (
  e: GoogleAppsScript.Events.DoGet,
) => GoogleAppsScript.Content.TextOutput;

export type PostHandler = (
  e: GoogleAppsScript.Events.DoPost,
) => GoogleAppsScript.Content.TextOutput;

export type MiddlewareNext = () => GoogleAppsScript.Content.TextOutput;

export type GetMiddleware = (
  e: GoogleAppsScript.Events.DoGet,
  next: MiddlewareNext,
) => GoogleAppsScript.Content.TextOutput;

export type PostMiddleware = (
  e: GoogleAppsScript.Events.DoPost,
  next: MiddlewareNext,
) => GoogleAppsScript.Content.TextOutput;

export type RouteMap<THandler> = Readonly<Record<string, THandler>>;

export interface RouteOptions<TMiddleware = never> {
  /** ルーティングに使用するクエリパラメータ名（デフォルト: "action"） */
  readonly actionParam?: string;
  /** 未捕捉例外時に呼び出されるエラー通知フック（未指定時はデフォルト通知フックを使用） */
  readonly onError?: WebhookErrorNotifier;
  /** ハンドラ実行前に順次適用されるミドルウェア（Hono / Express スタイル） */
  readonly middlewares?: readonly TMiddleware[];
}

export interface SharedTokenMiddlewareOptions {
  /** クエリパラメータ名（デフォルト: "token"） */
  readonly queryParam?: string;
  /** 期待する共有シークレットの取得関数（デフォルト: ScriptProperties の WEBHOOK_SECRET） */
  readonly getExpectedSecret?: () => string;
}

function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;

  while (start < end && value.charCodeAt(start) === 47) {
    start += 1;
  }
  while (end > start && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }

  return value.slice(start, end);
}

/**
 * クエリパラメータ（例: `?action=health`）または `e.pathInfo` からルートキーを解決する。
 */
export function resolveRouteKey(
  e: GoogleAppsScript.Events.DoGet | GoogleAppsScript.Events.DoPost | undefined,
  actionParam = "action",
): string | undefined {
  const fromQuery = getQueryParam(e, actionParam);
  if (fromQuery !== undefined) {
    return fromQuery;
  }

  const rawPathInfo = e?.pathInfo;
  if (typeof rawPathInfo === "string") {
    const normalized = trimSlashes(rawPathInfo);
    if (normalized !== "") {
      return normalized;
    }
  }

  return undefined;
}

/**
 * 共有シークレットトークンをタイミング差を抑えて比較する。
 */
export function verifySharedToken(
  providedToken: string | undefined,
  expectedToken: string,
): boolean {
  if (expectedToken === "" || providedToken == null) {
    return false;
  }

  const maxLength = Math.max(providedToken.length, expectedToken.length);
  let mismatch = providedToken.length ^ expectedToken.length;

  for (let i = 0; i < maxLength; i++) {
    const providedCode =
      i < providedToken.length ? providedToken.charCodeAt(i) : 0;
    const expectedCode =
      i < expectedToken.length ? expectedToken.charCodeAt(i) : 0;
    mismatch |= providedCode ^ expectedCode;
  }

  return mismatch === 0;
}

function extractPostToken(
  e: GoogleAppsScript.Events.DoPost,
  queryParam: string,
): string | undefined {
  const queryToken = getQueryParam(e, queryParam);
  if (queryToken !== undefined) {
    return queryToken;
  }

  if (isFormUrlEncodedPost(e)) {
    const parsedForm = parseFormPayload(e);
    if (!parsedForm.ok) {
      return undefined;
    }
    const payloadToken = parsedForm.data.jsonPayload?.token;
    if (typeof payloadToken === "string" && payloadToken !== "") {
      return payloadToken;
    }
    const paramToken = parsedForm.data.params.token;
    return typeof paramToken === "string" && paramToken !== ""
      ? paramToken
      : undefined;
  }

  const parsedJson = parseJsonBody<unknown>(e);
  if (parsedJson.ok && isRecord(parsedJson.data)) {
    const bodyToken = parsedJson.data.token;
    if (typeof bodyToken === "string" && bodyToken !== "") {
      return bodyToken;
    }
  }

  return undefined;
}

/**
 * `WEBHOOK_SECRET` が設定されている場合に共有トークンを検証する POST 用標準ミドルウェア。
 * クエリ `?token=...`、フォーム `token` / `payload.token`、または JSON ボディ `token` を検証し、
 * 不一致の場合はハンドラを実行せず `UNAUTHORIZED` JSON を返します。
 */
export function createSharedTokenMiddleware(
  options?: SharedTokenMiddlewareOptions,
): PostMiddleware {
  const queryParam = options?.queryParam ?? "token";
  const getExpectedSecret =
    options?.getExpectedSecret ?? (() => appProperties.get("WEBHOOK_SECRET"));

  return (e, next) => {
    const expectedSecret = getExpectedSecret();
    if (expectedSecret === "") {
      return next();
    }

    const providedToken = extractPostToken(e, queryParam);
    if (!verifySharedToken(providedToken, expectedSecret)) {
      return errorJson("UNAUTHORIZED", "Invalid webhook token.");
    }

    return next();
  };
}

function executeWithMiddlewares<TEvent>(
  e: TEvent,
  middlewares: readonly ((
    event: TEvent,
    next: MiddlewareNext,
  ) => GoogleAppsScript.Content.TextOutput)[],
  handler: (event: TEvent) => GoogleAppsScript.Content.TextOutput,
): GoogleAppsScript.Content.TextOutput {
  let index = -1;

  const dispatch = (i: number): GoogleAppsScript.Content.TextOutput => {
    if (i <= index) {
      throw new Error("Middleware called next() multiple times.");
    }
    index = i;

    const middleware = middlewares[i];
    if (middleware == null) {
      return handler(e);
    }

    return middleware(e, () => dispatch(i + 1));
  };

  return dispatch(0);
}

function handleRouteError(
  method: "GET" | "POST",
  routeKey: string | undefined,
  err: unknown,
  onError?: WebhookErrorNotifier,
): GoogleAppsScript.Content.TextOutput {
  const resolvedRoute = routeKey ?? "default";
  console.error(
    `[webhook] Unhandled error in ${method} route "${resolvedRoute}":`,
    err,
  );

  const notifier = onError ?? createDefaultErrorNotifier();
  try {
    notifier({
      method,
      routeKey: resolvedRoute,
      error: err,
      occurredAt: new Date(),
    });
  } catch (notifyErr) {
    console.error("[webhook] Error notifier hook threw:", notifyErr);
  }

  if (err instanceof LockTimeoutError) {
    return errorJson("LOCK_TIMEOUT", "Server is busy. Please retry shortly.");
  }

  if (
    err instanceof MissingPropertyError ||
    err instanceof InvalidPropertyValueError
  ) {
    return errorJson("CONFIGURATION_ERROR", "Server configuration error.");
  }

  return errorJson("INTERNAL_ERROR", "Internal server error.");
}

/**
 * doGet リクエストをルートマップおよびミドルウェアチェーンへ安全にディスパッチする。
 */
export function routeGet(
  e: GoogleAppsScript.Events.DoGet,
  routes: RouteMap<GetHandler>,
  fallback?: GetHandler,
  options?: RouteOptions<GetMiddleware>,
): GoogleAppsScript.Content.TextOutput {
  const routeKey = resolveRouteKey(e, options?.actionParam);

  try {
    const handler =
      routeKey !== undefined && Object.hasOwn(routes, routeKey)
        ? routes[routeKey]
        : fallback;

    if (handler == null) {
      return errorJson(
        "NOT_FOUND",
        `Unknown GET route: ${routeKey ?? "(empty)"}`,
      );
    }

    return executeWithMiddlewares(e, options?.middlewares ?? [], handler);
  } catch (err) {
    return handleRouteError("GET", routeKey, err, options?.onError);
  }
}

/**
 * doPost リクエストをルートマップおよびミドルウェアチェーンへ安全にディスパッチする。
 */
export function routePost(
  e: GoogleAppsScript.Events.DoPost,
  routes: RouteMap<PostHandler>,
  fallback?: PostHandler,
  options?: RouteOptions<PostMiddleware>,
): GoogleAppsScript.Content.TextOutput {
  const routeKey = resolveRouteKey(e, options?.actionParam);

  try {
    const handler =
      routeKey !== undefined && Object.hasOwn(routes, routeKey)
        ? routes[routeKey]
        : fallback;

    if (handler == null) {
      return errorJson(
        "NOT_FOUND",
        `Unknown POST route: ${routeKey ?? "(empty)"}`,
      );
    }

    return executeWithMiddlewares(e, options?.middlewares ?? [], handler);
  } catch (err) {
    return handleRouteError("POST", routeKey, err, options?.onError);
  }
}
