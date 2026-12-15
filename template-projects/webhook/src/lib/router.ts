import {
  InvalidPropertyValueError,
  MissingPropertyError,
} from "@/config/properties";
import { errorJson, getQueryParam } from "@/lib/http";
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

export type RouteMap<THandler> = Readonly<Record<string, THandler>>;

export interface RouteOptions {
  /** ルーティングに使用するクエリパラメータ名（デフォルト: "action"） */
  readonly actionParam?: string;
  /** 未捕捉例外時に呼び出されるエラー通知フック（未指定時はデフォルト通知フックを使用） */
  readonly onError?: WebhookErrorNotifier;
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
    const normalized = rawPathInfo.replace(/^\/+|\/+$/g, "");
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
 * doGet リクエストをルートマップへ安全にディスパッチする。
 */
export function routeGet(
  e: GoogleAppsScript.Events.DoGet,
  routes: RouteMap<GetHandler>,
  fallback?: GetHandler,
  options?: RouteOptions,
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

    return handler(e);
  } catch (err) {
    return handleRouteError("GET", routeKey, err, options?.onError);
  }
}

/**
 * doPost リクエストをルートマップへ安全にディスパッチする。
 */
export function routePost(
  e: GoogleAppsScript.Events.DoPost,
  routes: RouteMap<PostHandler>,
  fallback?: PostHandler,
  options?: RouteOptions,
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

    return handler(e);
  } catch (err) {
    return handleRouteError("POST", routeKey, err, options?.onError);
  }
}
