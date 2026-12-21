import { useCallback, useEffect, useRef, useState } from "react";
import { DiffPreviewModal } from "@/components/DiffPreviewModal";
import { ErrorReportToast } from "@/components/ErrorReportToast";
import { RecordPicker } from "@/components/RecordPicker";
import {
  commitMutationWithRetry,
  generateTxId,
  serverScripts,
} from "@/lib/server";
import type { AssetViewRecord } from "~/shared/schema";
import type {
  ApiErrorPayload,
  AuditLogEntry,
  MutationOperation,
  PreviewMutationResult,
} from "~/shared/types";

export default function HistoryPage() {
  const [assets, setAssets] = useState<AssetViewRecord[]>([]);
  const [selectedAsset, setSelectedAsset] = useState<AssetViewRecord | null>(
    null,
  );
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [preview, setPreview] = useState<PreviewMutationResult | null>(null);
  const [pendingOps, setPendingOps] = useState<MutationOperation[]>([]);
  const pendingTxIdRef = useRef<string>("");
  const historyReqIdRef = useRef(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiErrorPayload | null>(null);
  const [notice, setNotice] = useState("");

  const loadAssets = useCallback(async () => {
    try {
      const res = await serverScripts.listAssets(true);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setAssets(res.data);
    } catch (err) {
      setError({
        code: "RETRYABLE_GAS_ERROR",
        message:
          err instanceof Error ? err.message : "資産一覧の取得に失敗しました。",
        correlationId: `client-${Date.now()}`,
        retryable: true,
      });
    }
  }, []);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  const loadHistory = async (record: AssetViewRecord) => {
    const reqId = ++historyReqIdRef.current;
    setSelectedAsset(record);
    setLogs([]); // 切替時の古いログ残留・別資産上書き事故を防止
    setError(null);
    try {
      const res = await serverScripts.getRecordHistory(record.id);
      if (reqId !== historyReqIdRef.current) return;
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setLogs(res.data);
    } catch (err) {
      if (reqId !== historyReqIdRef.current) return;
      setError({
        code: "RETRYABLE_GAS_ERROR",
        message:
          err instanceof Error ? err.message : "履歴の取得に失敗しました。",
        correlationId: `client-${Date.now()}`,
        retryable: true,
      });
    }
  };

  const handleRevertPreview = async (entry: AuditLogEntry) => {
    if (entry.before == null || selectedAsset == null) return;
    if (entry.recordId !== selectedAsset.id) {
      setError({
        code: "CONFLICT_ERROR",
        message:
          "選択中の資産と履歴の資産 ID が一致しません。再度選択してください。",
        correlationId: `client-${Date.now()}`,
        retryable: false,
      });
      return;
    }

    const b = entry.before;
    const op: MutationOperation =
      entry.action === "DELETE" || (!b.isDeleted && selectedAsset.isDeleted)
        ? {
            kind: "restore",
            clientRowIndex: 0,
            recordId: entry.recordId,
            expectedVersion: selectedAsset.version,
            note: `Revert delete from log ${entry.logId}`,
          }
        : {
            kind: "update",
            clientRowIndex: 0,
            recordId: entry.recordId,
            expectedVersion: selectedAsset.version,
            input: {
              assetName: b.assetName,
              category: b.category,
              subCategory: b.subCategory,
              serialNumber: b.serialNumber,
              status: b.status,
              assignee: b.assignee,
              location: b.location,
              purchasedAt: b.purchasedAt,
              purchasePrice: b.purchasePrice,
              disposedAt: b.disposedAt,
              note: b.note,
            },
            note: `Revert to log ${entry.logId}`,
          };

    try {
      const res = await serverScripts.previewMutation([op]);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      pendingTxIdRef.current = generateTxId();
      setPendingOps([op]);
      setPreview(res.data);
    } catch (err) {
      setError({
        code: "RETRYABLE_GAS_ERROR",
        message:
          err instanceof Error
            ? err.message
            : "復元プレビューの取得に失敗しました。",
        correlationId: `client-${Date.now()}`,
        retryable: true,
      });
    }
  };

  const handleConfirmRevert = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const txId = pendingTxIdRef.current || generateTxId();
      pendingTxIdRef.current = txId;
      const res = await commitMutationWithRetry({
        txId,
        source: "REVERT",
        operations: pendingOps,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      pendingTxIdRef.current = "";
      setPreview(null);
      setNotice("選択時点のスナップショットへ復元しました。");
      await loadAssets();
      if (selectedAsset != null) {
        const updated = await serverScripts.getRecordById(selectedAsset.id);
        if (updated.ok && updated.data != null) {
          await loadHistory({ ...selectedAsset, ...updated.data });
        }
      }
    } catch (err) {
      setError({
        code: "RETRYABLE_GAS_ERROR",
        message:
          err instanceof Error ? err.message : "復元処理の通信に失敗しました。",
        correlationId: `client-${Date.now()}`,
        retryable: true,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="panel">
      <h2>監査ログ・変更前後履歴</h2>
      <ErrorReportToast error={error} onClose={() => setError(null)} />
      {notice && <div className="alert alert-info">{notice}</div>}

      <RecordPicker
        assets={assets}
        onSelect={loadHistory}
        buttonLabel="履歴を見る"
      />

      {selectedAsset != null && (
        <div style={{ marginTop: "12px" }}>
          <h3>
            {selectedAsset.id} — {selectedAsset.assetName} (現在 Ver.
            {selectedAsset.version}
            {selectedAsset.isDeleted ? " / 削除済" : ""})
          </h3>
          {logs.length === 0 ? (
            <p className="muted">監査ログはまだありません。</p>
          ) : (
            <div className="diff-list">
              {logs.map((log) => (
                <div key={log.logId} className="diff-card">
                  <div className="row-between">
                    <strong>
                      [{log.action}] Ver.{log.versionBefore ?? "-"} →{" "}
                      {log.versionAfter ?? "-"}
                    </strong>
                    <span className="muted">{log.timestamp.slice(0, 19)}</span>
                  </div>
                  <div className="muted">
                    実行者: {log.actor} / 経路: {log.source}
                    {log.note ? ` / メモ: ${log.note}` : ""}
                  </div>
                  {Object.keys(log.diff).length > 0 && (
                    <table className="diff-table">
                      <thead>
                        <tr>
                          <th>項目</th>
                          <th>変更前</th>
                          <th>変更後</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(log.diff).map(([field, val]) => (
                          <tr key={field}>
                            <td>{field}</td>
                            <td
                              className="diff-before"
                              style={{ whiteSpace: "pre-wrap" }}
                            >
                              {val.before == null ? "—" : String(val.before)}
                            </td>
                            <td
                              className="diff-after"
                              style={{ whiteSpace: "pre-wrap" }}
                            >
                              {String(val.after ?? "")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {log.before != null && (
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => handleRevertPreview(log)}
                    >
                      {log.action === "DELETE"
                        ? "削除を取り消して復元 (Diff確認)"
                        : "この変更前の状態へ復元 (Diff確認)"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {preview != null && (
        <DiffPreviewModal
          preview={preview}
          submitting={submitting}
          onCancel={() => setPreview(null)}
          onConfirm={handleConfirmRevert}
        />
      )}
    </section>
  );
}
