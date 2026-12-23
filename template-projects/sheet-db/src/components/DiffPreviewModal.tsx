import type { PreviewMutationResult } from "~/shared/types";
import { ValidationBanner } from "./ValidationBanner";

export function DiffPreviewModal({
  preview,
  submitting,
  progressText,
  onCancel,
  onConfirm,
}: {
  preview: PreviewMutationResult;
  submitting: boolean;
  progressText?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="modal-backdrop">
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="書き込み前 Diff 確認"
      >
        <h3>書き込み前 Diff 確認</h3>
        <p className="muted">
          新規: {preview.summary.createCount}件 / 更新:{" "}
          {preview.summary.updateCount}件 / 削除: {preview.summary.deleteCount}
          件 / 復元: {preview.summary.restoreCount}件 / エラー:{" "}
          {preview.summary.errorCount}件
        </p>

        <ValidationBanner issues={preview.issues} />

        <div className="diff-list">
          {preview.items.map((item) => (
            <div
              key={`${item.kind}-${item.recordId}-${item.clientRowIndex}`}
              className={`diff-card diff-${item.kind}`}
            >
              <div className="row-between">
                <strong>
                  [{item.kind.toUpperCase()}] {item.recordId}
                  {item.isProvisionalId ? " (仮採番)" : ""}
                </strong>
                <span className="muted">
                  Ver {item.versionBefore ?? "-"} → {item.versionAfter}
                </span>
              </div>
              {item.diffs.length === 0 ? (
                <p className="muted">変更項目なし</p>
              ) : (
                <table className="diff-table">
                  <thead>
                    <tr>
                      <th>項目</th>
                      <th>変更前</th>
                      <th>変更後</th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.diffs.map((d) => (
                      <tr key={String(d.field)}>
                        <td>{d.label}</td>
                        <td
                          className="diff-before"
                          style={{ whiteSpace: "pre-wrap" }}
                        >
                          {d.before == null ? "—" : String(d.before)}
                        </td>
                        <td
                          className="diff-after"
                          style={{ whiteSpace: "pre-wrap" }}
                        >
                          {String(d.after ?? "")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}
        </div>

        {progressText && <p className="muted">{progressText}</p>}

        <div className="modal-actions">
          <button type="button" onClick={onCancel} disabled={submitting}>
            戻って修正
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!preview.canCommit || submitting}
            onClick={onConfirm}
          >
            {submitting ? "書き込み中..." : "この内容で確定書き込み"}
          </button>
        </div>
      </div>
    </div>
  );
}
