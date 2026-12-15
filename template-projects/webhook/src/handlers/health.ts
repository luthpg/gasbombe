import { okJson } from "@/lib/http";

export interface HealthStatus {
  readonly status: "healthy";
  readonly timestamp: string;
}

/**
 * doGet 用の疎通確認（ヘルスチェック）ハンドラ。
 */
export function handleHealthCheck(
  _e: GoogleAppsScript.Events.DoGet,
): GoogleAppsScript.Content.TextOutput {
  const data: HealthStatus = {
    status: "healthy",
    timestamp: new Date().toISOString(),
  };
  return okJson(data);
}
