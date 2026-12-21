import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  pickAssetInput,
} from "~/shared/schema";
import type {
  ApiErrorPayload,
  MasterItem,
  MutationOperation,
  PreviewMutationResult,
  ValidationIssue,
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

export default function SingleAssetPage() {
  const [configured, setConfigured] = useState(true);
  const [masters, setMasters] = useState<MasterItem[]>([]);
  const [assets, setAssets] = useState<AssetViewRecord[]>([]);
  const [editingRecord, setEditingRecord] = useState<AssetRecord | null>(null);
  const [form, setForm] = useState<AssetInput>(createEmptyAssetInput);
  const [note, setNote] = useState("");
  const [pickerMode, setPickerMode] = useState<"none" | "edit" | "quote">(
    "none",
  );
  const [listQuery, setListQuery] = useState("");
  const [listStatus, setListStatus] = useState<string>("ALL");

  const [localIssues, setLocalIssues] = useState<ValidationIssue[]>([]);
  const [preview, setPreview] = useState<PreviewMutationResult | null>(null);
  const [pendingOps, setPendingOps] = useState<MutationOperation[]>([]);
  const pendingTxIdRef = useRef<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiErrorPayload | null>(null);
  const [notice, setNotice] = useState<string>("");

  const loadData = useCallback(async () => {
    try {
      const res = await serverScripts.getInitialData();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setConfigured(res.data.configured);
      setMasters(res.data.masters);
      setAssets(res.data.assets);
      const firstCategory = res.data.masters.find(
        (m) => m.masterType === "category" && m.isActive,
      )?.code;
      if (firstCategory != null) {
        setForm((prev) =>
          prev.category === "" ? { ...prev, category: firstCategory } : prev,
        );
      }
    } catch (err) {
      setError(toClientError(err));
    }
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

  const filteredAssets = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    return assets.filter((a) => {
      if (listStatus !== "ALL" && a.status !== listStatus) return false;
      if (q === "") return true;
      return (
        a.id.toLowerCase().includes(q) ||
        a.assetName.toLowerCase().includes(q) ||
        a.serialNumber.toLowerCase().includes(q) ||
        a.assignee.toLowerCase().includes(q) ||
        a.categoryLabel.toLowerCase().includes(q) ||
        a.locationLabel.toLowerCase().includes(q)
      );
    });
  }, [assets, listQuery, listStatus]);

  const handleEditRecord = (record: AssetViewRecord) => {
    setEditingRecord(record);
    setForm(pickAssetInput(record));
    setPickerMode("none");
    setNotice(
      `${record.id} (Ver.${record.version}) を編集モードで読み込みました。`,
    );
  };

  const handleQuoteRecord = (record: AssetViewRecord) => {
    setEditingRecord(null);
    setForm(cloneAssetRecord(record));
    setPickerMode("none");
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
      setError(toClientError(err));
    }
  };

  const handleDeletePreview = async () => {
    if (editingRecord == null) return;
    setError(null);
    setNotice("");
    const op: MutationOperation = {
      kind: editingRecord.isDeleted ? "restore" : "delete",
      clientRowIndex: 0,
      recordId: editingRecord.id,
      expectedVersion: editingRecord.version,
      note: note || undefined,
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
      setError(toClientError(err));
    }
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const txId = pendingTxIdRef.current || generateTxId();
      pendingTxIdRef.current = txId;
      const res = await commitMutationWithRetry({
        txId,
        source: "WEBAPP_SINGLE",
        operations: pendingOps,
      });

      if (!res.ok) {
        setError(res.error);
        return;
      }

      pendingTxIdRef.current = "";
      setPreview(null);
      setEditingRecord(null);
      const firstCategory = categories[0]?.code ?? "";
      setForm({ ...createEmptyAssetInput(), category: firstCategory });
      setNote("");
      setNotice(
        `${res.data.committedCount}件を確定しました (${res.data.affectedIds.join(", ")})。${res.data.quotaWarning ?? ""}`,
      );
      await loadData();
    } catch (err) {
      setError(toClientError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportCsv = async () => {
    try {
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
    } catch (err) {
      setError(toClientError(err));
    }
  };

  const hasCurrentCategoryInActive =
    form.category === "" || categories.some((c) => c.code === form.category);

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

      {!configured && (
        <div className="alert alert-error">
          接続先スプレッドシートが未設定です。上部メニューの「設定・診断」からスプレッドシート
          ID / URL を登録するか、新規作成してください。
        </div>
      )}

      <div className="action-bar">
        <button
          type="button"
          className="btn-xs"
          onClick={() => setPickerMode((m) => (m === "edit" ? "none" : "edit"))}
        >
          {pickerMode === "edit" ? "選択を閉じる" : "既存資産を編集"}
        </button>
        <button
          type="button"
          className="btn-xs"
          onClick={() =>
            setPickerMode((m) => (m === "quote" ? "none" : "quote"))
          }
        >
          {pickerMode === "quote"
            ? "引用ピッカーを閉じる"
            : "既存データから引用"}
        </button>
        {editingRecord != null && (
          <>
            <button
              type="button"
              className="btn-xs"
              onClick={() => {
                setEditingRecord(null);
                setForm({
                  ...createEmptyAssetInput(),
                  category: categories[0]?.code ?? "",
                });
              }}
            >
              新規に戻す
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={handleDeletePreview}
            >
              {editingRecord.isDeleted ? "論理削除を解除" : "論理削除"}
            </button>
          </>
        )}
      </div>

      {pickerMode !== "none" && (
        <RecordPicker
          assets={assets}
          onSelect={
            pickerMode === "edit" ? handleEditRecord : handleQuoteRecord
          }
          buttonLabel={pickerMode === "edit" ? "編集" : "引用"}
        />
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
            <option value="">-- 選択 --</option>
            {!hasCurrentCategoryInActive && (
              <option value={form.category}>{form.category} (無効)</option>
            )}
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

      <div style={{ marginTop: "16px" }}>
        <div className="row-between">
          <h3>登録済み資産一覧 ({filteredAssets.length}件)</h3>
        </div>
        <div className="action-bar">
          <input
            type="search"
            value={listQuery}
            onChange={(e) => setListQuery(e.target.value)}
            placeholder="資産ID・資産名・シリアル・利用者・分類で検索..."
            style={{ flex: "1 1 200px" }}
          />
          <select
            value={listStatus}
            onChange={(e) => setListStatus(e.target.value)}
            style={{ width: "auto", minWidth: "130px" }}
            aria-label="ステータス絞り込み"
          >
            <option value="ALL">すべてのステータス</option>
            {ASSET_STATUS_VALUES.map((s) => (
              <option key={s} value={s}>
                {ASSET_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </div>

        {filteredAssets.length === 0 ? (
          <p className="muted">該当する資産はありません。</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="diff-table">
              <thead>
                <tr>
                  <th>資産番号</th>
                  <th>資産名</th>
                  <th>分類</th>
                  <th>シリアル</th>
                  <th>ステータス</th>
                  <th>利用者</th>
                  <th>保管場所</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredAssets.map((a) => (
                  <tr key={a.id}>
                    <td>{a.id}</td>
                    <td>{a.assetName}</td>
                    <td>{a.categoryLabel || a.category}</td>
                    <td>{a.serialNumber || "—"}</td>
                    <td>{a.statusLabel || ASSET_STATUS_LABELS[a.status]}</td>
                    <td>{a.assignee || "—"}</td>
                    <td>{a.locationLabel || a.location || "—"}</td>
                    <td>
                      <div className="action-bar" style={{ marginBottom: 0 }}>
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => handleEditRecord(a)}
                        >
                          編集
                        </button>
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => handleQuoteRecord(a)}
                        >
                          引用
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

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
