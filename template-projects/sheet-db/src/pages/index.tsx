import { useCallback, useEffect, useMemo, useState } from "react";
import { DiffPreviewModal } from "@/components/DiffPreviewModal";
import { ErrorReportToast } from "@/components/ErrorReportToast";
import { RecordPicker } from "@/components/RecordPicker";
import { ValidationBanner } from "@/components/ValidationBanner";
import {
  commitMutationWithRetry,
  generateTxId,
  serverScripts,
} from "@/lib/server";
import { buildAssetsCsv, triggerCsvDownload } from "@/utils/csv-export";
import {
  ASSET_STATUS_LABELS,
  ASSET_STATUS_VALUES,
  type AssetInput,
  type AssetRecord,
  type AssetViewRecord,
  assetInputSchema,
  cloneAssetRecord,
  createEmptyAssetInput,
} from "~/shared/schema";
import type {
  ApiErrorPayload,
  MasterItem,
  MutationOperation,
  PreviewMutationResult,
  ValidationIssue,
} from "~/shared/types";

export default function SingleAssetPage() {
  const [masters, setMasters] = useState<MasterItem[]>([]);
  const [assets, setAssets] = useState<AssetViewRecord[]>([]);
  const [editingRecord, setEditingRecord] = useState<AssetRecord | null>(null);
  const [form, setForm] = useState<AssetInput>(createEmptyAssetInput);
  const [note, setNote] = useState("");
  const [showPicker, setShowPicker] = useState(false);

  const [localIssues, setLocalIssues] = useState<ValidationIssue[]>([]);
  const [preview, setPreview] = useState<PreviewMutationResult | null>(null);
  const [pendingOps, setPendingOps] = useState<MutationOperation[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiErrorPayload | null>(null);
  const [notice, setNotice] = useState<string>("");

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

  const categories = useMemo(
    () => masters.filter((m) => m.masterType === "category" && m.isActive),
    [masters],
  );
  const subCategories = useMemo(
    () =>
      masters.filter(
        (m) =>
          m.masterType === "sub_category" &&
          m.isActive &&
          (m.parentCode === "" || m.parentCode === form.category),
      ),
    [masters, form.category],
  );
  const locations = useMemo(
    () => masters.filter((m) => m.masterType === "location" && m.isActive),
    [masters],
  );

  const loadActiveRow = async () => {
    const res = await serverScripts.getActiveRowAsset();
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (res.data == null) {
      setNotice("Records シート上でデータ行を選択してから実行してください。");
      return;
    }
    const r = res.data;
    setEditingRecord(r);
    setForm({
      assetName: r.assetName,
      category: r.category,
      subCategory: r.subCategory,
      serialNumber: r.serialNumber,
      status: r.status,
      assignee: r.assignee,
      location: r.location,
      purchasedAt: r.purchasedAt,
      purchasePrice: r.purchasePrice,
      disposedAt: r.disposedAt,
      note: r.note,
    });
    setNotice(`選択行 (${r.id}) を編集モードで読み込みました。`);
  };

  const handleQuoteRecord = (record: AssetViewRecord) => {
    setEditingRecord(null);
    setForm(cloneAssetRecord(record));
    setShowPicker(false);
    setNotice(`${record.id} から引用しました（固有項目は自動リセット済み）。`);
  };

  const handlePreview = async () => {
    setError(null);
    setNotice("");
    const parsed = assetInputSchema.safeParse(form);
    if (!parsed.success) {
      setLocalIssues(
        parsed.error.issues.map((i) => ({
          clientRowIndex: 0,
          field: i.path.join(".") || "_root",
          code: "SCHEMA_VALIDATION",
          message: i.message,
          severity: "error",
        })),
      );
      return;
    }
    setLocalIssues([]);

    const op: MutationOperation =
      editingRecord != null
        ? {
            kind: "update",
            clientRowIndex: 0,
            recordId: editingRecord.id,
            expectedVersion: editingRecord.version,
            input: parsed.data,
            note,
          }
        : {
            kind: "create",
            clientRowIndex: 0,
            input: parsed.data,
            note,
          };

    setPendingOps([op]);
    const res = await serverScripts.previewMutation([op]);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPreview(res.data);
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    const res = await commitMutationWithRetry({
      txId: generateTxId(),
      source: "SIDEBAR",
      operations: pendingOps,
    });
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error);
      return;
    }

    setPreview(null);
    setEditingRecord(null);
    setForm(createEmptyAssetInput());
    setNote("");
    setNotice(
      `${res.data.committedCount}件を確定しました (${res.data.affectedIds.join(", ")})。${res.data.quotaWarning ?? ""}`,
    );
    await loadData();
  };

  const handleExportCsv = async () => {
    const res = await serverScripts.exportRecordsForCsv(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const csv = buildAssetsCsv(res.data, {
      withBom: true,
      preventFormulaInjection: true,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(csv, `assets_${stamp}.csv`);
    setNotice(`CSV (${res.data.length}件) をエクスポートしました。`);
  };

  return (
    <section className="panel">
      <div className="row-between">
        <h2>
          {editingRecord != null
            ? `編集: ${editingRecord.id} (Ver.${editingRecord.version})`
            : "資産の新規登録"}
        </h2>
        <button type="button" className="btn-xs" onClick={handleExportCsv}>
          CSV出力
        </button>
      </div>

      <div className="action-bar">
        <button type="button" className="btn-xs" onClick={loadActiveRow}>
          シート選択行を編集
        </button>
        <button
          type="button"
          className="btn-xs"
          onClick={() => setShowPicker((v) => !v)}
        >
          {showPicker ? "引用ピッカーを閉じる" : "既存データから引用"}
        </button>
        {editingRecord != null && (
          <button
            type="button"
            className="btn-xs"
            onClick={() => {
              setEditingRecord(null);
              setForm(createEmptyAssetInput());
            }}
          >
            新規に戻す
          </button>
        )}
      </div>

      {showPicker && (
        <RecordPicker assets={assets} onSelect={handleQuoteRecord} />
      )}

      <ErrorReportToast error={error} onClose={() => setError(null)} />
      {notice && <div className="alert alert-info">{notice}</div>}
      <ValidationBanner issues={localIssues} />

      <div className="form-grid">
        <label>
          資産名 *
          <input
            value={form.assetName}
            onChange={(e) => setForm({ ...form, assetName: e.target.value })}
            placeholder="MacBook Pro 14 M4"
          />
        </label>

        <label>
          大分類 *
          <select
            value={form.category}
            onChange={(e) =>
              setForm({ ...form, category: e.target.value, subCategory: "" })
            }
          >
            {categories.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label} ({c.code})
              </option>
            ))}
          </select>
        </label>

        <label>
          小分類
          <select
            value={form.subCategory}
            onChange={(e) => setForm({ ...form, subCategory: e.target.value })}
          >
            <option value="">-- 未選択 --</option>
            {subCategories.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <label>
          シリアル番号（重複不可）
          <input
            value={form.serialNumber}
            onChange={(e) => setForm({ ...form, serialNumber: e.target.value })}
            placeholder="C02XXXXX"
          />
        </label>

        <label>
          ステータス *
          <select
            value={form.status}
            onChange={(e) =>
              setForm({
                ...form,
                status: e.target.value as AssetInput["status"],
              })
            }
          >
            {ASSET_STATUS_VALUES.map((s) => (
              <option key={s} value={s}>
                {ASSET_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>

        <label>
          利用者{form.status === "IN_USE" ? " *" : ""}
          <input
            value={form.assignee}
            onChange={(e) => setForm({ ...form, assignee: e.target.value })}
            placeholder="user@example.com"
          />
        </label>

        <label>
          保管場所
          <select
            value={form.location}
            onChange={(e) => setForm({ ...form, location: e.target.value })}
          >
            <option value="">-- 未選択 --</option>
            {locations.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </label>

        <label>
          購入日
          <input
            type="date"
            value={form.purchasedAt}
            onChange={(e) => setForm({ ...form, purchasedAt: e.target.value })}
          />
        </label>

        <label>
          購入金額 (円)
          <input
            type="number"
            min={0}
            value={form.purchasePrice}
            onChange={(e) =>
              setForm({ ...form, purchasePrice: Number(e.target.value) || 0 })
            }
          />
        </label>

        <label>
          廃棄日{form.status === "DISPOSED" ? " *" : ""}
          <input
            type="date"
            value={form.disposedAt}
            onChange={(e) => setForm({ ...form, disposedAt: e.target.value })}
          />
        </label>

        <label>
          備考
          <textarea
            rows={2}
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </label>

        <label>
          変更メモ（監査ログ記録用）
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="例: 新入社員配属に伴う貸出"
          />
        </label>
      </div>

      <button
        type="button"
        className="btn-primary full-width"
        onClick={handlePreview}
      >
        書き込み前 Diff を確認する
      </button>

      {preview != null && (
        <DiffPreviewModal
          preview={preview}
          submitting={submitting}
          onCancel={() => setPreview(null)}
          onConfirm={handleConfirm}
        />
      )}
    </section>
  );
}
