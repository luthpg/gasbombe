import { useState } from "react";
import type { ApiErrorPayload } from "~/shared/types";

export function ErrorReportToast({
  error,
  onClose,
}: {
  error: ApiErrorPayload | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (error == null) return null;

  const copyReport = async () => {
    const report = [
      `エラーコード: ${error.code}`,
      `エラーID: ${error.correlationId}`,
      `リトライ可: ${error.retryable ? "はい" : "いいえ"}`,
      `メッセージ: ${error.message}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="alert alert-error" role="alert">
      <div className="row-between">
        <strong>{error.code}</strong>
        <button type="button" className="btn-xs" onClick={onClose}>
          ✕
        </button>
      </div>
      <p style={{ margin: "4px 0" }}>{error.message}</p>
      <div className="row-between" style={{ fontSize: "11px" }}>
        <code>ID: {error.correlationId}</code>
        <button type="button" className="btn-xs" onClick={copyReport}>
          {copied ? "コピーしました" : "管理者報告用コピー"}
        </button>
      </div>
    </div>
  );
}
