import { z } from "zod";

export const ASSET_STATUS_VALUES = [
  "IN_STOCK",
  "IN_USE",
  "MAINTENANCE",
  "DISPOSED",
] as const;

export type AssetStatus = (typeof ASSET_STATUS_VALUES)[number];

export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  IN_STOCK: "在庫",
  IN_USE: "貸出中",
  MAINTENANCE: "修理・保守中",
  DISPOSED: "廃棄済",
};

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoCalendarDate(value: string): boolean {
  const match = ISO_DATE_REGEX.exec(value);
  if (match == null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

const optionalDateString = z
  .string()
  .trim()
  .refine((v) => v === "" || isValidIsoCalendarDate(v), {
    message: "日付は実在する YYYY-MM-DD 形式で入力してください",
  });

const purchasePriceSchema = z.preprocess(
  (val) => {
    if (val === "" || val == null) return 0;
    if (typeof val === "boolean") return Number.NaN;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed === "") return 0;
      const num = Number(trimmed);
      return Number.isFinite(num) ? num : Number.NaN;
    }
    return val;
  },
  z
    .number({ message: "購入金額は数値で入力してください" })
    .int("購入金額は整数で入力してください")
    .min(0, "購入金額は0以上で入力してください")
    .max(999_999_999, "購入金額が上限を超えています"),
);

export const assetInputSchema = z
  .object({
    assetName: z
      .string()
      .trim()
      .min(1, "資産名は必須です")
      .max(120, "資産名は120文字以内で入力してください"),
    category: z
      .string()
      .trim()
      .min(1, "大分類は必須です")
      .max(100, "大分類は100文字以内で入力してください"),
    subCategory: z
      .string()
      .trim()
      .max(100, "小分類は100文字以内で入力してください")
      .default(""),
    serialNumber: z
      .string()
      .trim()
      .max(100, "シリアル番号は100文字以内で入力してください")
      .default(""),
    status: z.enum(ASSET_STATUS_VALUES).default("IN_STOCK"),
    assignee: z
      .string()
      .trim()
      .max(120, "利用者は120文字以内で入力してください")
      .default(""),
    location: z
      .string()
      .trim()
      .max(120, "保管場所は120文字以内で入力してください")
      .default(""),
    purchasedAt: optionalDateString.default(""),
    purchasePrice: purchasePriceSchema.default(0),
    disposedAt: optionalDateString.default(""),
    note: z
      .string()
      .max(10_000, "備考は10,000文字以内で入力してください")
      .default(""),
  })
  .superRefine((data, ctx) => {
    if (data.status === "IN_USE" && data.assignee.trim() === "") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["assignee"],
        message: "ステータスが「貸出中」の場合は利用者が必須です",
      });
    }
    if (data.status === "DISPOSED" && data.disposedAt.trim() === "") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["disposedAt"],
        message: "ステータスが「廃棄済」の場合は廃棄日が必須です",
      });
    }
    if (
      data.purchasedAt !== "" &&
      data.disposedAt !== "" &&
      data.disposedAt < data.purchasedAt
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["disposedAt"],
        message: "廃棄日は購入日以降の日付を指定してください",
      });
    }
  });

export type AssetInput = z.infer<typeof assetInputSchema>;

export interface AssetRecord extends AssetInput {
  id: string;
  version: number;
  isDeleted: boolean;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface AssetViewRecord extends AssetRecord {
  categoryLabel: string;
  subCategoryLabel: string;
  statusLabel: string;
  locationLabel: string;
}

export interface ColumnSpec<K extends string = string> {
  readonly key: K;
  readonly colKey: `Col_${string}`;
  readonly label: string;
  readonly system: boolean;
  readonly cloneable: boolean;
  readonly width?: number;
}

export const ASSET_COLUMNS: readonly ColumnSpec<keyof AssetRecord>[] = [
  {
    key: "id",
    colKey: "Col_id",
    label: "資産番号",
    system: true,
    cloneable: false,
    width: 140,
  },
  {
    key: "version",
    colKey: "Col_version",
    label: "Version",
    system: true,
    cloneable: false,
    width: 80,
  },
  {
    key: "assetName",
    colKey: "Col_assetName",
    label: "資産名",
    system: false,
    cloneable: true,
    width: 220,
  },
  {
    key: "category",
    colKey: "Col_category",
    label: "大分類",
    system: false,
    cloneable: true,
    width: 120,
  },
  {
    key: "subCategory",
    colKey: "Col_subCategory",
    label: "小分類",
    system: false,
    cloneable: true,
    width: 130,
  },
  {
    key: "serialNumber",
    colKey: "Col_serialNumber",
    label: "シリアル番号",
    system: false,
    cloneable: false,
    width: 160,
  },
  {
    key: "status",
    colKey: "Col_status",
    label: "ステータス",
    system: false,
    cloneable: false,
    width: 120,
  },
  {
    key: "assignee",
    colKey: "Col_assignee",
    label: "利用者",
    system: false,
    cloneable: false,
    width: 160,
  },
  {
    key: "location",
    colKey: "Col_location",
    label: "保管場所",
    system: false,
    cloneable: true,
    width: 140,
  },
  {
    key: "purchasedAt",
    colKey: "Col_purchasedAt",
    label: "購入日",
    system: false,
    cloneable: true,
    width: 120,
  },
  {
    key: "purchasePrice",
    colKey: "Col_purchasePrice",
    label: "購入金額",
    system: false,
    cloneable: true,
    width: 110,
  },
  {
    key: "disposedAt",
    colKey: "Col_disposedAt",
    label: "廃棄日",
    system: false,
    cloneable: false,
    width: 120,
  },
  {
    key: "note",
    colKey: "Col_note",
    label: "備考",
    system: false,
    cloneable: true,
    width: 260,
  },
  {
    key: "isDeleted",
    colKey: "Col_isDeleted",
    label: "論理削除",
    system: true,
    cloneable: false,
    width: 90,
  },
  {
    key: "createdAt",
    colKey: "Col_createdAt",
    label: "作成日時",
    system: true,
    cloneable: false,
    width: 170,
  },
  {
    key: "createdBy",
    colKey: "Col_createdBy",
    label: "作成者",
    system: true,
    cloneable: false,
    width: 180,
  },
  {
    key: "updatedAt",
    colKey: "Col_updatedAt",
    label: "更新日時",
    system: true,
    cloneable: false,
    width: 170,
  },
  {
    key: "updatedBy",
    colKey: "Col_updatedBy",
    label: "更新者",
    system: true,
    cloneable: false,
    width: 180,
  },
] as const;

export const MASTER_COLUMNS = [
  {
    key: "masterType",
    colKey: "Col_masterType",
    label: "マスタ種別",
    width: 130,
  },
  { key: "code", colKey: "Col_code", label: "コード", width: 130 },
  { key: "label", colKey: "Col_label", label: "表示名", width: 180 },
  {
    key: "parentCode",
    colKey: "Col_parentCode",
    label: "親コード",
    width: 130,
  },
  { key: "sortOrder", colKey: "Col_sortOrder", label: "並び順", width: 80 },
  { key: "isActive", colKey: "Col_isActive", label: "有効", width: 80 },
] as const;

export const AUDIT_LOG_COLUMNS = [
  { key: "logId", colKey: "Col_logId", label: "ログID", width: 180 },
  { key: "txId", colKey: "Col_txId", label: "トランザクションID", width: 180 },
  {
    key: "chunkIndex",
    colKey: "Col_chunkIndex",
    label: "チャンク番号",
    width: 90,
  },
  {
    key: "totalChunks",
    colKey: "Col_totalChunks",
    label: "総チャンク数",
    width: 90,
  },
  { key: "timestamp", colKey: "Col_timestamp", label: "日時", width: 170 },
  { key: "actor", colKey: "Col_actor", label: "実行者", width: 180 },
  { key: "source", colKey: "Col_source", label: "操作経路", width: 130 },
  { key: "action", colKey: "Col_action", label: "操作種別", width: 110 },
  { key: "recordId", colKey: "Col_recordId", label: "対象資産ID", width: 140 },
  {
    key: "versionBefore",
    colKey: "Col_versionBefore",
    label: "変更前Ver",
    width: 90,
  },
  {
    key: "versionAfter",
    colKey: "Col_versionAfter",
    label: "変更後Ver",
    width: 90,
  },
  {
    key: "changedFields",
    colKey: "Col_changedFields",
    label: "変更項目",
    width: 180,
  },
  {
    key: "beforeJson",
    colKey: "Col_beforeJson",
    label: "変更前データ",
    width: 260,
  },
  {
    key: "afterJson",
    colKey: "Col_afterJson",
    label: "変更後データ",
    width: 260,
  },
  { key: "diffJson", colKey: "Col_diffJson", label: "差分JSON", width: 260 },
  { key: "note", colKey: "Col_note", label: "メモ", width: 200 },
] as const;

export const ERROR_LOG_COLUMNS = [
  {
    key: "correlationId",
    colKey: "Col_correlationId",
    label: "エラーID",
    width: 180,
  },
  { key: "timestamp", colKey: "Col_timestamp", label: "日時", width: 170 },
  { key: "actor", colKey: "Col_actor", label: "実行者", width: 180 },
  { key: "operation", colKey: "Col_operation", label: "API名", width: 160 },
  {
    key: "errorCode",
    colKey: "Col_errorCode",
    label: "エラーコード",
    width: 150,
  },
  { key: "retryable", colKey: "Col_retryable", label: "リトライ可", width: 90 },
  { key: "message", colKey: "Col_message", label: "メッセージ", width: 300 },
  {
    key: "paramsSummary",
    colKey: "Col_paramsSummary",
    label: "パラメータ要約",
    width: 260,
  },
  { key: "stack", colKey: "Col_stack", label: "スタック", width: 320 },
] as const;

export const mutationOperationSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("create"),
    clientRowIndex: z.number().int().min(0),
    input: assetInputSchema,
    note: z.string().max(1000).optional(),
  }),
  z.object({
    kind: z.literal("update"),
    clientRowIndex: z.number().int().min(0),
    recordId: z.string().trim().min(1),
    expectedVersion: z.number().int().min(1),
    input: assetInputSchema,
    note: z.string().max(1000).optional(),
  }),
  z.object({
    kind: z.literal("delete"),
    clientRowIndex: z.number().int().min(0),
    recordId: z.string().trim().min(1),
    expectedVersion: z.number().int().min(1),
    note: z.string().max(1000).optional(),
  }),
  z.object({
    kind: z.literal("restore"),
    clientRowIndex: z.number().int().min(0),
    recordId: z.string().trim().min(1),
    expectedVersion: z.number().int().min(1),
    note: z.string().max(1000).optional(),
  }),
]);

export const mutationSourceSchema = z.enum([
  "WEBAPP_SINGLE",
  "WEBAPP_BULK",
  "REVERT",
  "SYSTEM",
]);

export const commitMutationRequestSchema = z.object({
  txId: z
    .string()
    .trim()
    .min(1, "txId は必須です")
    .max(128, "txId が長すぎます"),
  source: mutationSourceSchema,
  operations: z
    .array(mutationOperationSchema)
    .max(500, "1回のリクエストで処理できる件数は500件までです"),
  chunkIndex: z.number().int().min(0).optional(),
  totalChunks: z.number().int().min(1).optional(),
});

export function createEmptyAssetInput(): AssetInput {
  return {
    assetName: "",
    category: "",
    subCategory: "",
    serialNumber: "",
    status: "IN_STOCK",
    assignee: "",
    location: "",
    purchasedAt: "",
    purchasePrice: 0,
    disposedAt: "",
    note: "",
  };
}

const DOMAIN_INPUT_KEYS = ASSET_COLUMNS.filter((c) => !c.system).map(
  (c) => c.key as keyof AssetInput,
);

const CLONEABLE_INPUT_KEYS = ASSET_COLUMNS.filter(
  (c) => !c.system && c.cloneable,
).map((c) => c.key as keyof AssetInput);

/**
 * AssetRecord からシステム列を除いたドメイン入力オブジェクト (AssetInput) を抽出する。
 * `ASSET_COLUMNS` の `system: false` 定義を SSoT として自動抽出する。
 */
export function pickAssetInput(record: AssetRecord): AssetInput {
  const result = createEmptyAssetInput();
  const dst = result as Record<string, unknown>;
  const src = record as unknown as Record<string, unknown>;
  for (const key of DOMAIN_INPUT_KEYS) {
    if (key in src) {
      dst[key] = src[key];
    }
  }
  return result;
}

/**
 * 入力オブジェクトから `cloneable: true` の項目のみ引き継いだ新規入力オブジェクトを生成する。
 */
export function cloneAssetInput(source: AssetInput): AssetInput {
  const result = createEmptyAssetInput();
  const dst = result as Record<string, unknown>;
  const src = source as unknown as Record<string, unknown>;
  for (const key of CLONEABLE_INPUT_KEYS) {
    if (key in src) {
      dst[key] = src[key];
    }
  }
  return result;
}

/**
 * 既存レコードから引用入力用の新規入力オブジェクトを生成する。
 * `cloneable: true` の項目のみ引き継ぎ、固有項目は安全に初期化する。
 */
export function cloneAssetRecord(source: AssetRecord): AssetInput {
  return cloneAssetInput(pickAssetInput(source));
}
