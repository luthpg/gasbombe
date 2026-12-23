import { useCallback, useEffect, useState } from "react";
import { ErrorReportToast } from "@/components/ErrorReportToast";
import { serverScripts } from "@/lib/server";
import type {
  ApiErrorPayload,
  SheetRole,
  SystemHealthResult,
} from "~/shared/types";

function toClientError(err: unknown): ApiErrorPayload {
  return {
    code: "RETRYABLE_GAS_ERROR",
    message:
      err instanceof Error ? err.message : "サーバー通信に失敗しました。",
    correlationId: `client-${Date.now()}`,
    retryable: true,
  };
}

export default function SettingsPage() {
  const [health, setHealth] = useState<SystemHealthResult | null>(null);
  const [ssInput, setSsInput] = useState("");
  const [newSsTitle, setNewSsTitle] = useState("sheet-db 資産管理台帳");
  const [error, setError] = useState<ApiErrorPayload | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const loadHealth = useCallback(async () => {
    try {
      const res = await serverScripts.getSystemHealth();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setHealth(res.data);
      if (res.data.spreadsheetId != null) {
        setSsInput(res.data.spreadsheetId);
      }
    } catch (err) {
      setError(toClientError(err));
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const handleConfigure = async (initialize: boolean) => {
    if (ssInput.trim() === "") {
      setNotice("スプレッドシート ID または URL を入力してください。");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await serverScripts.configureSpreadsheet(
        ssInput.trim(),
        initialize,
      );
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(
        `接続先スプレッドシートを "${res.data.spreadsheetName}" に設定しました。`,
      );
      await loadHealth();
    } catch (err) {
      setError(toClientError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSpreadsheet = async () => {
    if (
      !window.confirm(
        `新規スプレッドシート「${newSsTitle}」を作成し、初期 5 シートを構築して接続しますか？`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await serverScripts.createAndBindSpreadsheet(newSsTitle);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(
        `新規台帳 "${res.data.spreadsheetName}" を作成・接続しました: ${res.data.spreadsheetUrl}`,
      );
      await loadHealth();
    } catch (err) {
      setError(toClientError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRebind = async (role: SheetRole, targetSheetId: number) => {
    const targetName =
      health?.allSheetOptions.find((opt) => opt.sheetId === targetSheetId)
        ?.name ?? `#${targetSheetId}`;
    if (
      !window.confirm(
        `ロール "${role}" の紐付け先を "${targetName}" へ変更しますか？（対象シートの A1 マーカーが更新されます）`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await serverScripts.rebindSheet(role, targetSheetId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(
        `ロール "${role}" の紐付け先を "${res.data.sheetName}" へ変更しました。`,
      );
      await loadHealth();
    } catch (err) {
      setError(toClientError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSetup = async () => {
    if (
      !window.confirm(
        "初期シートの構築・冪等修復・セル書式文字列統一・保護設定を実行しますか？（既存の列順・データは保持されます）",
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await serverScripts.runSetupSheets();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice("初期シートの構築・修復・保護設定が完了しました。");
      await loadHealth();
    } catch (err) {
      setError(toClientError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncValidations = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await serverScripts.runSyncValidations();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(
        `データ入力規則を同期しました (${res.data.syncedColumns.join(", ") || "対象なし"})。`,
      );
    } catch (err) {
      setError(toClientError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveLogs = async () => {
    if (
      !window.confirm(
        "直近 2,000 行を残して古い監査ログを別スプレッドシートへアーカイブしますか？",
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await serverScripts.runArchiveAuditLogs(2000);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.data.archivedCount === 0) {
        setNotice("アーカイブ対象の古い監査ログはありません。");
      } else {
        setNotice(
          `${res.data.archivedCount} 件の監査ログをアーカイブしました: ${res.data.archiveUrl ?? ""}`,
        );
      }
      await loadHealth();
    } catch (err) {
      setError(toClientError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyImportRange = async () => {
    if (health == null || health.importRangeFormula === "") return;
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
        <h2>設定・シート紐付け診断</h2>
        {health?.configured && (
          <button
            type="button"
            className="btn-xs"
            onClick={handleSetup}
            disabled={busy}
          >
            初期構築 / 修復
          </button>
        )}
      </div>

      <ErrorReportToast error={error} onClose={() => setError(null)} />
      {notice && <div className="alert alert-info">{notice}</div>}

      <h3>接続先スプレッドシート（スタンドアロン GAS 設定）</h3>
      <div className="diff-card">
        <p className="muted">
          接続先スプレッドシートの ID または URL を登録して{" "}
          <code>ScriptProperties</code> に保存します。
        </p>
        <input
          value={ssInput}
          onChange={(e) => setSsInput(e.target.value)}
          placeholder="スプレッドシート ID または https://docs.google.com/spreadsheets/d/..."
        />
        <div className="action-bar" style={{ marginTop: "6px" }}>
          <button
            type="button"
            className="btn-xs"
            disabled={busy}
            onClick={() => void handleConfigure(false)}
          >
            既存シートへ接続
          </button>
          <button
            type="button"
            className="btn-xs"
            disabled={busy}
            onClick={() => void handleConfigure(true)}
          >
            接続して初期シート構築
          </button>
        </div>
        <hr style={{ margin: "8px 0" }} />
        <input
          value={newSsTitle}
          onChange={(e) => setNewSsTitle(e.target.value)}
          placeholder="新規スプレッドシート名"
        />
        <button
          type="button"
          className="btn-xs"
          style={{ marginTop: "6px" }}
          disabled={busy}
          onClick={() => void handleCreateSpreadsheet()}
        >
          新規台帳スプレッドシートを作成して接続
        </button>
      </div>

      {health?.configured && (
        <>
          <div className="action-bar" style={{ marginTop: "8px" }}>
            <button
              type="button"
              className="btn-xs"
              disabled={busy}
              onClick={() => void handleSyncValidations()}
            >
              マスタ入力規則を同期
            </button>
            <button
              type="button"
              className="btn-xs"
              disabled={busy}
              onClick={() => void handleArchiveLogs()}
            >
              古い監査ログをアーカイブ
            </button>
          </div>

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
                          if (e.target.value === "") return;
                          const id = Number(e.target.value);
                          if (!Number.isInteger(id) || id < 0) return;
                          void handleRebind(s.role, id);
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
