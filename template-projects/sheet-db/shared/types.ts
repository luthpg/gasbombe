import type { FieldDiff } from "./diff";
import type { AssetInput, AssetRecord, AssetViewRecord } from "./schema";

export type SheetRole =
  "records" | "masters" | "view_assets" | "audit_logs" | "error_logs";

export type MutationSource =
  "WEBAPP_SINGLE" | "WEBAPP_BULK" | "REVERT" | "SYSTEM";

export type AuditAction =
  "CREATE" | "UPDATE" | "DELETE" | "RESTORE" | "ROLLBACK";

export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "CONFLICT_ERROR"
  | "LOCK_TIMEOUT"
  | "RETRYABLE_GAS_ERROR"
  | "QUOTA_EXCEEDED"
  | "SPREADSHEET_NOT_CONFIGURED"
  | "SHEET_NOT_FOUND"
  | "AMBIGUOUS_SHEET_MAPPING"
  | "INVALID_LAYOUT"
  | "PERMISSION_DENIED"
  | "INTERNAL_ERROR";

export interface ApiErrorPayload {
  code: AppErrorCode;
  message: string;
  correlationId: string;
  retryable: boolean;
  details?: unknown;
}

export type ApiResult<T> =
  | { ok: true; data: T; correlationId: string }
  | { ok: false; error: ApiErrorPayload };

export interface MasterItem {
  masterType: string;
  code: string;
  label: string;
  parentCode: string;
  sortOrder: number;
  isActive: boolean;
}

export type MutationOperation =
  | {
      kind: "create";
      clientRowIndex: number;
      input: AssetInput;
      note?: string;
    }
  | {
      kind: "update";
      clientRowIndex: number;
      recordId: string;
      expectedVersion: number;
      input: AssetInput;
      note?: string;
    }
  | {
      kind: "delete";
      clientRowIndex: number;
      recordId: string;
      expectedVersion: number;
      note?: string;
    }
  | {
      kind: "restore";
      clientRowIndex: number;
      recordId: string;
      expectedVersion: number;
      note?: string;
    };

export interface ValidationIssue {
  clientRowIndex: number;
  recordId?: string;
  field: string;
  code: string;
  message: string;
  severity: "error" | "warning";
}

export interface PreviewItem {
  clientRowIndex: number;
  kind: MutationOperation["kind"];
  recordId: string;
  isProvisionalId: boolean;
  versionBefore: number | null;
  versionAfter: number;
  before: AssetRecord | null;
  after: AssetRecord;
  diffs: FieldDiff[];
}

export interface PreviewMutationResult {
  canCommit: boolean;
  items: PreviewItem[];
  issues: ValidationIssue[];
  summary: {
    createCount: number;
    updateCount: number;
    deleteCount: number;
    restoreCount: number;
    errorCount: number;
    warningCount: number;
  };
}

export interface CommitMutationRequest {
  txId: string;
  source: MutationSource;
  operations: MutationOperation[];
  chunkIndex?: number;
  totalChunks?: number;
}

export interface CommitMutationResult {
  txId: string;
  duplicateSkipped: boolean;
  committedCount: number;
  remainingStartIndex: number | null;
  affectedIds: string[];
  quotaWarning?: string;
}

export interface AuditLogEntry {
  logId: string;
  txId: string;
  timestamp: string;
  actor: string;
  source: MutationSource;
  action: AuditAction;
  recordId: string;
  versionBefore: number | null;
  versionAfter: number | null;
  changedFields: string[];
  before: AssetRecord | null;
  after: AssetRecord | null;
  diff: Record<string, { before: unknown; after: unknown }>;
  note: string;
}

export interface SheetHealthItem {
  role: SheetRole;
  defaultName: string;
  boundSheetId: number | null;
  resolvedSheetId: number | null;
  resolvedSheetName: string | null;
  status: "OK" | "AUTO_HEALED" | "AMBIGUOUS" | "MISSING";
  candidateSheetNames: string[];
  rowCount: number;
  colCount: number;
  cellCount: number;
}

export interface QuotaStatus {
  totalCells: number;
  maxCells: number;
  usageRatio: number;
  level: "OK" | "WARNING" | "CRITICAL" | "BLOCKED";
}

export interface SystemHealthResult {
  configured: boolean;
  spreadsheetId: string | null;
  spreadsheetName: string | null;
  sheets: SheetHealthItem[];
  allSheetOptions: { sheetId: number; name: string }[];
  quota: QuotaStatus;
  importRangeFormula: string;
}

export interface InitialPayload {
  configured: boolean;
  spreadsheetId: string | null;
  userEmail: string;
  masters: MasterItem[];
  assets: AssetViewRecord[];
  quota: QuotaStatus;
}
