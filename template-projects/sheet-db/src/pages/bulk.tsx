import { useCallback, useEffect, useState } from "react";
import { DiffPreviewModal } from "@/components/DiffPreviewModal";
import { ErrorReportToast } from "@/components/ErrorReportToast";
import { RecordPicker } from "@/components/RecordPicker";
import { useDraftStorage } from "@/hooks/useDraftStorage";
import {
  commitMutationWithRetry,
  generateTxId,
  serverScripts,
} from "@/lib/server";
import {
  mapRowsToAssetInputs,
  parseClipboardTable,
} from "@/utils/clipboard-table";
import {
  ASSET_STATUS_LABELS,
  ASSET_STATUS_VALUES,
  type AssetInput,
  type AssetViewRecord,
  cloneAssetRecord,
  createEmptyAssetInput,
} from "~/shared/schema";
import type {
  ApiErrorPayload,
  MasterItem,
  MutationOperation,
  PreviewMutationResult,
} from "~/shared/types";

export default function BulkInputPage() {
  const {
    value: rows,
    setValue: setRows,
    hasDraft,
    clearDraft,
  } = useDraftStorage<AssetInput[]>("bulk_rows", [createEmptyAssetInput()]);

  const [masters, setMasters] = useState<MasterItem[]>([]);
  const [assets, setAssets] = useState<AssetViewRecord[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [showPasteBox, setShowPasteBox] = useState(false);

  const [preview, setPreview] = useState<PreviewMutationResult | null>(null);
  const [pendingOps, setPendingOps] = useState<MutationOperation[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [error, setError] = useState<ApiErrorPayload | null>(null);
  const [notice, setNotice] = useState("");

  const loadData = useCallback(async () => {
    const res = await serverScripts.getInitialData();
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMasters(res.data.masters);
    setAssets(res.data.assets);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const categories = masters.filter(
    (m) => m.masterType === "category" && m.isActive,
  );

  const updateRow = <K extends keyof AssetInput>(
    idx: number,
    key: K,
    val: AssetInput[K],
  ) => {
    setRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [key]: val } : row)),
    );
  };

  const duplicateRow = (idx: number) => {
    setRows((prev) => {
      const target = prev[idx];
      if (target == null) return prev;
      const copy: AssetInput = {
        ...target,
        serialNumber: "",
        assignee: "",
      };
      return [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)];
    });
  };

  const removeRow = (idx: number) => {
    setRows((prev) =>
      prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx),
    );
  };

  const handleQuoteAppend = (record: AssetViewRecord) => {
    setRows((prev) => [...prev, cloneAssetRecord(record)]);
    setShowPicker(false);
    setNotice(`${record.id} を引用行として追加しました。`);
  };

  const handleImportPaste = () => {
    const parsed = parseClipboardTable(pasteText);
    if (parsed.rows.length === 0) {
      setNotice("取り込み可能なテーブル行が見つかりませんでした。");
      return;
    }
    const mapped = mapRowsToAssetInputs(parsed.rows, parsed.columnMapping);
    setRows((prev) => {
      const hasOnlyEmpty =
        prev.length === 1 && prev[0]?.assetName.trim() === "";
      return hasOnlyEmpty ? mapped : [...prev, ...mapped];
    });
    setPasteText("");
    setShowPasteBox(false);
    setNotice(
      `クリップボードから ${mapped.length} 行を取り込みました${parsed.hasDetectedHeader ? "（ヘッダー自動認識）" : ""}。`,
    );
  };

  const handlePreview = async () => {
    setError(null);
    setNotice("");
    const ops: MutationOperation[] = rows.map((input, idx) => ({
      kind: "create",
      clientRowIndex: idx,
      input,
    }));
    setPendingOps(ops);
    const res = await serverScripts.previewMutation(ops);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPreview(res.data);
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    setProgressText(`0 / ${pendingOps.length} 件処理中...`);
    const res = await commitMutationWithRetry(
      {
        txId: generateTxId(),
        source: "BULK_MODAL",
        operations: pendingOps,
      },
      (done, total) => setProgressText(`${done} / ${total} 件処理中...`),
    );
    setSubmitting(false);
    setProgressText("");

    if (!res.ok) {
      setError(res.error);
      return;
    }

    setPreview(null);
    clearDraft();
    setNotice(
      `一括登録が完了しました（${res.data.committedCount}件）。${res.data.quotaWarning ?? ""}`,
    );
    await loadData();
  };

  return (
    <section className="panel">
      <div className="row-between">
        <h2>複数レコード同時入力 ({rows.length}行)</h2>
        {hasDraft && (
          <button type="button" className="btn-xs" onClick={clearDraft}>
            下書きをリセット
          </button>
        )}
      </div>

      <div className="action-bar">
        <button
          type="button"
          className="btn-xs"
          onClick={() => setRows((prev) => [...prev, createEmptyAssetInput()])}
        >
          + 空行を追加
        </button>
        <button
          type="button"
          className="btn-xs"
          onClick={() => setShowPicker((v) => !v)}
        >
          既存データから引用追加
        </button>
        <button
          type="button"
          className="btn-xs"
          onClick={() => setShowPasteBox((v) => !v)}
        >
          クリップボード表を貼り付け
        </button>
      </div>

      {showPicker && (
        <RecordPicker
          assets={assets}
          onSelect={handleQuoteAppend}
          buttonLabel="行に追加"
        />
      )}

      {showPasteBox && (
        <div className="paste-box">
          <p className="muted">
            Excel や Google
            スプレッドシートの表をコピーして貼り付けてください（ヘッダー自動認識・セル内改行対応）。
          </p>
          <textarea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={
              "資産名\t大分類\tシリアル番号\tステータス\t利用者\nMacBook Pro\tPC\tSN001\tIN_USE\tuser@example.com"
            }
          />
          <button
            type="button"
            className="btn-primary"
            onClick={handleImportPaste}
          >
            テーブルへ取り込む
          </button>
        </div>
      )}

      <ErrorReportToast error={error} onClose={() => setError(null)} />
      {notice && <div className="alert alert-info">{notice}</div>}

      <div className="table-scroll">
        <table className="bulk-table">
          <thead>
            <tr>
              <th>#</th>
              <th>資産名 *</th>
              <th>大分類 *</th>
              <th>シリアル</th>
              <th>ステータス</th>
              <th>利用者</th>
              <th>金額</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr key={`row-${idx}`}>
                <td>{idx + 1}</td>
                <td>
                  <input
                    value={row.assetName}
                    onChange={(e) =>
                      updateRow(idx, "assetName", e.target.value)
                    }
                  />
                </td>
                <td>
                  <select
                    value={row.category}
                    onChange={(e) => updateRow(idx, "category", e.target.value)}
                  >
                    {categories.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    value={row.serialNumber}
                    onChange={(e) =>
                      updateRow(idx, "serialNumber", e.target.value)
                    }
                  />
                </td>
                <td>
                  <select
                    value={row.status}
                    onChange={(e) =>
                      updateRow(
                        idx,
                        "status",
                        e.target.value as AssetInput["status"],
                      )
                    }
                  >
                    {ASSET_STATUS_VALUES.map((s) => (
                      <option key={s} value={s}>
                        {ASSET_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    value={row.assignee}
                    onChange={(e) => updateRow(idx, "assignee", e.target.value)}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    min={0}
                    value={row.purchasePrice}
                    onChange={(e) =>
                      updateRow(
                        idx,
                        "purchasePrice",
                        Number(e.target.value) || 0,
                      )
                    }
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => duplicateRow(idx)}
                  >
                    複製
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => removeRow(idx)}
                  >
                    削除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <button
        type="button"
        className="btn-primary full-width"
        onClick={handlePreview}
      >
        全 {rows.length} 件の書き込み前 Diff を確認
      </button>

      {preview != null && (
        <DiffPreviewModal
          preview={preview}
          submitting={submitting}
          progressText={progressText}
          onCancel={() => setPreview(null)}
          onConfirm={handleConfirm}
        />
      )}
    </section>
  );
}
