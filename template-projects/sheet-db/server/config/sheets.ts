import type { MasterItem, SheetRole } from "~/shared/types";

export const SHEET_ROLE_MARKER_PREFIX = "__SHEET_ROLE__:";
export const ROW_HEADER_ANCHOR = "Row_header";

export const SHEET_DEFAULT_NAMES: Record<SheetRole, string> = {
  records: "Records",
  masters: "Masters",
  view_assets: "View_Assets",
  audit_logs: "AuditLogs",
  error_logs: "ErrorLogs",
};

export const SHEET_ROLES: readonly SheetRole[] = [
  "records",
  "masters",
  "view_assets",
  "audit_logs",
  "error_logs",
] as const;

export const LIMITS = {
  /** 1セルあたりの安全文字数上限（GAS上限 50,000 文字に対してマージン確保） */
  MAX_CELL_CHARS: 45_000,
  /** スプレッドシート全体のセル上限 */
  MAX_SPREADSHEET_CELLS: 10_000_000,
  /** セル使用率 警告閾値 */
  QUOTA_WARN_RATIO: 0.7,
  /** セル使用率 自動空白トリム開始閾値 */
  QUOTA_CRITICAL_RATIO: 0.85,
  /** セル使用率 書き込みブロック閾値 */
  QUOTA_BLOCK_RATIO: 0.95,
  /** 行列不足時に追加確保するバッファ行数 */
  ROW_BUFFER: 50,
  /** LockService の待機タイムアウト（ms） */
  LOCK_TIMEOUT_MS: 30_000,
  /** 1回の実行で安全に処理を打ち切る経過時間（ms: 6分制限に対して4分） */
  MAX_EXECUTION_MS: 240_000,
  /** Masters キャッシュ TTL（秒） */
  MASTER_CACHE_TTL_SEC: 600,
  /** 冪等性キー キャッシュ TTL（秒） */
  TX_CACHE_TTL_SEC: 3600,
  /** 監査ログ自動アーカイブ推奨行数 */
  AUDIT_ARCHIVE_THRESHOLD_ROWS: 10_000,
} as const;

export const PROPERTY_KEYS = {
  SPREADSHEET_ID: "SHEET_DB_SPREADSHEET_ID",
  SHEET_ID_MAP: "SHEET_DB_SHEET_ID_MAP",
  ERROR_WEBHOOK_URL: "SHEET_DB_ERROR_WEBHOOK_URL",
  ARCHIVE_FOLDER_ID: "SHEET_DB_ARCHIVE_FOLDER_ID",
  ID_PREFIX: "SHEET_DB_ID_PREFIX",
} as const;

export const DEFAULT_MASTERS: readonly MasterItem[] = [
  {
    masterType: "category",
    code: "PC",
    label: "PC本体",
    parentCode: "",
    sortOrder: 1,
    isActive: true,
  },
  {
    masterType: "category",
    code: "DISPLAY",
    label: "モニター",
    parentCode: "",
    sortOrder: 2,
    isActive: true,
  },
  {
    masterType: "category",
    code: "PERIPHERAL",
    label: "周辺機器",
    parentCode: "",
    sortOrder: 3,
    isActive: true,
  },
  {
    masterType: "category",
    code: "LICENSE",
    label: "ソフトウェアライセンス",
    parentCode: "",
    sortOrder: 4,
    isActive: true,
  },
  {
    masterType: "sub_category",
    code: "LAPTOP_MAC",
    label: "Macノート",
    parentCode: "PC",
    sortOrder: 1,
    isActive: true,
  },
  {
    masterType: "sub_category",
    code: "LAPTOP_WIN",
    label: "Windowsノート",
    parentCode: "PC",
    sortOrder: 2,
    isActive: true,
  },
  {
    masterType: "sub_category",
    code: "DESKTOP",
    label: "デスクトップ",
    parentCode: "PC",
    sortOrder: 3,
    isActive: true,
  },
  {
    masterType: "sub_category",
    code: "MONITOR_27",
    label: "27インチモニター",
    parentCode: "DISPLAY",
    sortOrder: 1,
    isActive: true,
  },
  {
    masterType: "sub_category",
    code: "MONITOR_24",
    label: "24インチモニター",
    parentCode: "DISPLAY",
    sortOrder: 2,
    isActive: true,
  },
  {
    masterType: "sub_category",
    code: "DOCK",
    label: "ドッキングステーション",
    parentCode: "PERIPHERAL",
    sortOrder: 1,
    isActive: true,
  },
  {
    masterType: "sub_category",
    code: "KEYBOARD",
    label: "キーボード・マウス",
    parentCode: "PERIPHERAL",
    sortOrder: 2,
    isActive: true,
  },
  {
    masterType: "sub_category",
    code: "SAAS",
    label: "クラウドSaaS",
    parentCode: "LICENSE",
    sortOrder: 1,
    isActive: true,
  },
  {
    masterType: "status",
    code: "IN_STOCK",
    label: "在庫",
    parentCode: "",
    sortOrder: 1,
    isActive: true,
  },
  {
    masterType: "status",
    code: "IN_USE",
    label: "貸出中",
    parentCode: "",
    sortOrder: 2,
    isActive: true,
  },
  {
    masterType: "status",
    code: "MAINTENANCE",
    label: "修理・保守中",
    parentCode: "",
    sortOrder: 3,
    isActive: true,
  },
  {
    masterType: "status",
    code: "DISPOSED",
    label: "廃棄済",
    parentCode: "",
    sortOrder: 4,
    isActive: true,
  },
  {
    masterType: "location",
    code: "HQ_STORAGE",
    label: "本社倉庫",
    parentCode: "",
    sortOrder: 1,
    isActive: true,
  },
  {
    masterType: "location",
    code: "HQ_3F",
    label: "本社3F執務室",
    parentCode: "",
    sortOrder: 2,
    isActive: true,
  },
  {
    masterType: "location",
    code: "REMOTE",
    label: "社員自宅（リモート）",
    parentCode: "",
    sortOrder: 3,
    isActive: true,
  },
];

export function makeSheetRoleMarker(role: SheetRole): string {
  return `${SHEET_ROLE_MARKER_PREFIX}${role}`;
}
