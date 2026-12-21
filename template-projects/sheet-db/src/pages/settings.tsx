import { useCallback, useEffect, useState } from "react";
import { ErrorReportToast } from "@/components/ErrorReportToast";
import { serverScripts } from "@/lib/server";
import type {
  ApiErrorPayload,
  SheetRole,
  SystemHealthResult,
} from "~/shared/types";

export default function SettingsPage() {
  const [health, setHealth] = useState<SystemHealthResult | null>(null);
  const [error, setError] = useState<ApiErrorPayload | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const loadHealth = useCallback(async () => {
    const res = await serverScripts.getSystemHealth();
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setHealth(res.data);
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const handleRebind = async (role: SheetRole, targetSheetId: number) => {
    setBusy(true);
    setError(null);
    const res = await serverScripts.rebindSheet(role, targetSheetId);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice(
      `ロール "${role}" の紐付け先を "${res.data.sheetName}" へ変更しました。`,
    );
    await loadHealth();
  };

  const handleSetup = async () => {
    setBusy(true);
    const res = await serverScripts.runSetupSheets();
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice("初期シートの構築・修復・保護設定が完了しました。");
    await loadHealth();
  };

  const handleCopyImportRange = async () => {
    if (health == null) return;
    try {
      await navigator.clipboard.writeText(health.importRangeFormula);
      setNotice("参照用 IMPORTRANGE 数式をコピーしました。");
    } catch {
      setNotice(
        "クリップボードへのコピーに失敗しました。手動でコピーしてください。",
      );
    }
  };

  return (
    <section className="panel">
      <div className="row-between">
        <h2>シート紐付け設定・診断</h2>
        <button
          type="button"
          className="btn-xs"
          onClick={handleSetup}
          disabled={busy}
        >
          初期構築 / 修復
        </button>
      </div>

      <ErrorReportToast error={error} onClose={() => setError(null)} />
      {notice && <div className="alert alert-info">{notice}</div>}

      {health != null && (
        <>
          <div className="diff-card">
            <strong>
              ファイル全体のセル使用率 ({health.quota.level}):{" "}
              {(health.quota.usageRatio * 100).toFixed(2)}%
            </strong>
            <div className="muted">
              {health.quota.totalCells.toLocaleString()} /{" "}
              {health.quota.maxCells.toLocaleString()} セル
            </div>
          </div>

          <h3>参照用シート（IMPORTRANGE）</h3>
          <div className="diff-card">
            <p className="muted">
              閲覧・集計用には別スプレッドシートへ以下を貼り付けて参照分離することを推奨します。
            </p>
            <code className="code-block">{health.importRangeFormula}</code>
            <button
              type="button"
              className="btn-xs"
              style={{ marginTop: "6px" }}
              onClick={handleCopyImportRange}
            >
              数式をコピー
            </button>
          </div>

          <h3>シート紐付け状態（事後差し替え対応）</h3>
          <div className="table-scroll">
            <table className="bulk-table">
              <thead>
                <tr>
                  <th>ロール</th>
                  <th>状態</th>
                  <th>現在シート</th>
                  <th>セル数</th>
                  <th>紐付け変更</th>
                </tr>
              </thead>
              <tbody>
                {health.sheets.map((s) => (
                  <tr key={s.role}>
                    <td>
                      <code>{s.role}</code>
                    </td>
                    <td>{s.status}</td>
                    <td>{s.resolvedSheetName ?? "未解決"}</td>
                    <td>{s.cellCount.toLocaleString()}</td>
                    <td>
                      <select
                        disabled={busy}
                        value={s.resolvedSheetId ?? ""}
                        onChange={(e) => {
                          const id = Number(e.target.value);
                          if (!Number.isNaN(id)) {
                            void handleRebind(s.role, id);
                          }
                        }}
                      >
                        <option value="">-- 選択 --</option>
                        {health.allSheetOptions.map((opt) => (
                          <option key={opt.sheetId} value={opt.sheetId}>
                            {opt.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
