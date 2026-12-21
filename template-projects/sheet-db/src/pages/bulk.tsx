import { useCallback, useEffect, useRef, useState } from "react";
import { DiffPreviewModal } from "@/components/DiffPreviewModal";
import { ErrorReportToast } from "@/components/ErrorReportToast";
import { RecordPicker } from "@/components/RecordPicker";
import { useDraftStorage } from "@/hooks/useDraftStorage";
import {
  commitMutationWithRetry,
  generateTxId,
  type PartialCommitFailureDetails,
  serverScripts,
} from "@/lib/server";
import {
  mapRowsToAssetInputsWithWarnings,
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

interface BulkRow extends AssetInput {
  rowKey: string;
}

let rowSeq = 1;
function makeRowKey(): string {
  return `r-${Date.now()}-${rowSeq++}`;
}

function toBulkRow(input: AssetInput): BulkRow {
  return { ...input, rowKey: makeRowKey() };
}

function toAssetInput(row: BulkRow): AssetInput {
  const { rowKey: _ignored, ...rest } = row;
  return rest;
}

const ASSET_STATUS_SET = new Set<string>(ASSET_STATUS_VALUES);

function isBulkRowArray(raw: unknown): raw is BulkRow[] {
  return (
    Array.isArray(raw) &&
    raw.length > 0 &&
    raw.every((item) => {
      if (item == null || typeof item !== "object") return false;
      const r = item as Record<string, unknown>;
      return (
        typeof r.rowKey === "string" &&
        r.rowKey.trim() !== "" &&
        typeof r.assetName === "string" &&
        typeof r.category === "string" &&
        typeof r.subCategory === "string" &&
        typeof r.serialNumber === "string" &&
        typeof r.status === "string" &&
        ASSET_STATUS_SET.has(r.status) &&
        typeof r.assignee === "string" &&
        typeof r.location === "string" &&
        typeof r.purchasedAt === "string" &&
        typeof r.purchasePrice === "number" &&
        Number.isFinite(r.purchasePrice) &&
        typeof r.disposedAt === "string" &&
        typeof r.note === "string"
      );
    })
  );
}

const INITIAL_ROWS: BulkRow[] = [toBulkRow(createEmptyAssetInput())];

export default function BulkInputPage() {
  const {
    value: rows,
    setValue: setRows,
    hasDraft,
    clearDraft,
  } = useDraftStorage<BulkRow[]>("bulk_rows", INITIAL_ROWS, isBulkRowArray);

  const [masters, setMasters] = useState<MasterItem[]>([]);
  const [assets, setAssets] = useState<AssetViewRecord[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [showPasteBox, setShowPasteBox] = useState(false);

  const [preview, setPreview] = useState<PreviewMutationResult | null>(null);
  const [pendingOps, setPendingOps] = useState<MutationOperation[]>([]);
  const pendingTxIdRef = useRef<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [error, setError] = useState<ApiErrorPayload | null>(null);
  const [notice, setNotice] = useState("");

  const loadData = useCallback(async () => {
    try {
      const res = await serverScripts.getInitialData();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMasters(res.data.masters);
      setAssets(res.data.assets);
    } catch (err) {
      setError({
        code: "RETRYABLE_GAS_ERROR",
        message:
          err instanceof Error ? err.message : "データの取得に失敗しました。",
        correlationId: `client-${Date.now()}`,
        retryable: true,
      });
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const categories = masters.filter(
    (m) => m.masterType === "category" && m.isActive,
  );
  const defaultCategory = categories[0]?.code ?? "";

  const updateRow = <K extends keyof AssetInput>(
    idx: number,
    key: K,
    val: AssetInput[K],
  ) => {
    pendingTxIdRef.current = "";
    setRows((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        if (key === "category") {
          return { ...row, category: String(val), subCategory: "" };
        }
        return { ...row, [key]: val };
      }),
    );
  };

  const duplicateRow = (idx: number) => {
    pendingTxIdRef.current = "";
    setRows((prev) => {
      const target = prev[idx];
      if (target == null) return prev;
      const copy: BulkRow = {
        ...target,
        rowKey: makeRowKey(),
        serialNumber: "",
        assignee: "",
      };
      return [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)];
    });
  };

  const removeRow = (idx: number) => {
    pendingTxIdRef.current = "";
    setRows((prev) =>
      prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx),
    );
  };

  const handleQuoteAppend = (record: AssetViewRecord) => {
    pendingTxIdRef.current = "";
    setRows((prev) => [...prev, toBulkRow(cloneAssetRecord(record))]);
    setShowPicker(false);
    setNotice(`${record.id} を引用行として追加しました。`);
  };

  const handleImportPaste = () => {
    const parsed = parseClipboardTable(pasteText);
    if (parsed.rows.length === 0) {
      setNotice("取り込み可能なテーブル行が見つかりませんでした。");
      return;
    }
    const { inputs, warnings } = mapRowsToAssetInputsWithWarnings(
      parsed.rows,
      parsed.columnMapping,
    );
    const mapped = inputs.map((inp) =>
      toBulkRow({
        ...inp,
        category: inp.category || defaultCategory,
      }),
    );
    pendingTxIdRef.current = "";
    setRows((prev) => {
      const hasOnlyEmpty =
        prev.length === 1 && prev[0]?.assetName.trim() === "";
      return hasOnlyEmpty ? mapped : [...prev, ...mapped];
    });
    setPasteText("");
    setShowPasteBox(false);
    const warnSuffix =
      warnings.length > 0
        ? `（警告 ${warnings.length} 件: ${warnings[0]}）`
        : "";
    setNotice(
      `クリップボードから ${mapped.length} 行を取り込みました${parsed.hasDetectedHeader ? "（ヘッダー自動認識）" : ""}。${warnSuffix}`,
    );
  };

  const handlePreview = async () => {
    setError(null);
    setNotice("");
    const ops: MutationOperation[] = rows.map((row, idx) => ({
      kind: "create",
      clientRowIndex: idx,
      input: toAssetInput(row),
    }));
    try {
      const res = await serverScripts.previewMutation(ops);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      pendingTxIdRef.current = generateTxId();
      setPendingOps(ops);
      setPreview(res.data);
    } catch (err) {
      setError({
        code: "RETRYABLE_GAS_ERROR",
        message:
          err instanceof Error
            ? err.message
            : "プレビューの取得に失敗しました。",
        correlationId: `client-${Date.now()}`,
        retryable: true,
      });
    }
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    setProgressText(`0 / ${pendingOps.length} 件処理中...`);
    try {
      const txId = pendingTxIdRef.current || generateTxId();
      pendingTxIdRef.current = txId;
      const res = await commitMutationWithRetry(
        {
          txId,
          source: "WEBAPP_BULK",
          operations: pendingOps,
        },
        (done, total) => setProgressText(`${done} / ${total} 件処理中...`),
      );

      if (!res.ok) {
        const details = res.error.details as
          | PartialCommitFailureDetails
          | undefined;
        // 一部チャンクが確定済みの場合は下書き・再試行対象から確定済み分だけ除外し、未処理分を残す
        if (details != null && details.committedOpsCount > 0) {
          const remainingRows = rows.slice(details.committedOpsCount);
          const remainingOps = pendingOps
            .slice(details.committedOpsCount)
            .map((op, i) => ({ ...op, clientRowIndex: i }));
          setRows(remainingRows);
          setPendingOps(remainingOps);
          setPreview(null);
          pendingTxIdRef.current = generateTxId();
          setNotice(
            `${details.committedOpsCount} 件は確定済みのため除外しました。未処理の ${remainingRows.length} 件のみ残しています。内容を確認し、再度「差分プレビューして確定」を実行してください。`,
          );
        }
        setError(res.error);
        return;
      }

      pendingTxIdRef.current = "";
      setPreview(null);
      clearDraft();
      setNotice(
        `一括登録が完了しました（${res.data.committedCount}件）。${res.data.quotaWarning ?? ""}`,
      );
      await loadData();
    } catch (err) {
      setError({
        code: "RETRYABLE_GAS_ERROR",
        message:
          err instanceof Error ? err.message : "一括登録の通信に失敗しました。",
        correlationId: `client-${Date.now()}`,
        retryable: true,
      });
    } finally {
      setSubmitting(false);
      setProgressText("");
    }
  };

  return (
    <section className="panel">
      <div className="row-between">
        <h2>複数レコード同時入力 ({rows.length}行)</h2>
        {hasDraft && (
          <button
            type="button"
            className="btn-xs"
            onClick={() => {
              pendingTxIdRef.current = "";
              clearDraft();
            }}
          >
            下書きをリセット
          </button>
        )}
      </div>

      <div className="action-bar">
        <button
          type="button"
          className="btn-xs"
          onClick={() =>
            setRows((prev) => [
              ...prev,
              toBulkRow({
                ...createEmptyAssetInput(),
                category: defaultCategory,
              }),
            ])
          }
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
            スプレッドシートの表をコピーして貼り付けてください（ヘッダー自動認識・セル内改行・日本語ステータス対応）。
          </p>
          <textarea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={
              "資産名\t大分類\tシリアル番号\tステータス\t利用者\nMacBook Pro\tPC\tSN001\t貸出中\tuser@example.com"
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
              <th>利用者 / 廃棄日</th>
              <th>金額</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const hasCategoryInActive =
                row.category === "" ||
                categories.some((c) => c.code === row.category);
              return (
                <tr key={row.rowKey}>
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
                      onChange={(e) =>
                        updateRow(idx, "category", e.target.value)
                      }
                    >
                      <option value="">-- 選択 --</option>
                      {!hasCategoryInActive && (
                        <option value={row.category}>
                          {row.category} (無効)
                        </option>
                      )}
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
                    {row.status === "DISPOSED" ? (
                      <input
                        type="date"
                        aria-label="廃棄日"
                        value={row.disposedAt}
                        onChange={(e) =>
                          updateRow(idx, "disposedAt", e.target.value)
                        }
                      />
                    ) : (
                      <input
                        aria-label="利用者"
                        value={row.assignee}
                        onChange={(e) =>
                          updateRow(idx, "assignee", e.target.value)
                        }
                      />
                    )}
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
              );
            })}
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
