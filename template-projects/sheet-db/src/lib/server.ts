import {
  getPromisedServerScripts,
  type PartialScriptType,
} from "@ciderjs/gasnuki/promise";
import { computeRecordDiff } from "~/shared/diff";
import {
  ASSET_STATUS_LABELS,
  type AssetRecord,
  type AssetViewRecord,
  assetInputSchema,
} from "~/shared/schema";
import type {
  ApiResult,
  AuditLogEntry,
  CommitMutationRequest,
  CommitMutationResult,
  MasterItem,
  MutationOperation,
  PreviewItem,
  PreviewMutationResult,
  SystemHealthResult,
  ValidationIssue,
} from "~/shared/types";
import type { ServerScripts } from "~/types/appsscript/client";

const MOCK_MASTERS: MasterItem[] = [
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
    code: "MONITOR_27",
    label: "27インチモニター",
    parentCode: "DISPLAY",
    sortOrder: 1,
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

let mockSpreadsheetId = "mock-spreadsheet-id";

const mockAssets: AssetRecord[] = [
  {
    id: "AST-2026-0001",
    version: 2,
    assetName: "MacBook Pro 14 M4",
    category: "PC",
    subCategory: "LAPTOP_MAC",
    serialNumber: "C02MBP0001",
    status: "IN_USE",
    assignee: "tanaka@example.com",
    location: "REMOTE",
    purchasedAt: "2026-04-01",
    purchasePrice: 298000,
    disposedAt: "",
    note: "開発チーム標準機",
    isDeleted: false,
    createdAt: "2026-04-01T09:00:00.000Z",
    createdBy: "admin@example.com",
    updatedAt: "2026-04-10T10:00:00.000Z",
    updatedBy: "admin@example.com",
  },
  {
    id: "AST-2026-0002",
    version: 1,
    assetName: "Dell U2723QE 27インチ4K",
    category: "DISPLAY",
    subCategory: "MONITOR_27",
    serialNumber: "DL-U27-0092",
    status: "IN_STOCK",
    assignee: "",
    location: "HQ_STORAGE",
    purchasedAt: "2026-05-15",
    purchasePrice: 78000,
    disposedAt: "",
    note: "USB-C ハブ内蔵",
    isDeleted: false,
    createdAt: "2026-05-15T09:00:00.000Z",
    createdBy: "admin@example.com",
    updatedAt: "2026-05-15T09:00:00.000Z",
    updatedBy: "admin@example.com",
  },
];

const mockHistory: AuditLogEntry[] = [
  {
    logId: "log-demo-2",
    txId: "tx-demo-2",
    timestamp: "2026-04-10T10:00:00.000Z",
    actor: "admin@example.com",
    source: "WEBAPP_SINGLE",
    action: "UPDATE",
    recordId: "AST-2026-0001",
    versionBefore: 1,
    versionAfter: 2,
    changedFields: ["status", "assignee", "location"],
    before: {
      ...(mockAssets[0] as AssetRecord),
      version: 1,
      status: "IN_STOCK",
      assignee: "",
      location: "HQ_STORAGE",
    },
    after: mockAssets[0] as AssetRecord,
    diff: {
      status: { before: "IN_STOCK", after: "IN_USE" },
      assignee: { before: "", after: "tanaka@example.com" },
      location: { before: "HQ_STORAGE", after: "REMOTE" },
    },
    note: "新入社員へ貸出",
  },
];

function toViewRecord(r: AssetRecord): AssetViewRecord {
  const findLabel = (type: string, code: string) =>
    MOCK_MASTERS.find((m) => m.masterType === type && m.code === code)?.label ??
    code;
  return {
    ...r,
    categoryLabel: findLabel("category", r.category),
    subCategoryLabel: findLabel("sub_category", r.subCategory),
    statusLabel: ASSET_STATUS_LABELS[r.status] ?? r.status,
    locationLabel: findLabel("location", r.location),
  };
}

function mockOk<T>(data: T): ApiResult<T> {
  return { ok: true, data, correlationId: `mock-${Date.now()}` };
}

function runMockPreview(ops: MutationOperation[]): PreviewMutationResult {
  const issues: ValidationIssue[] = [];
  const items: PreviewItem[] = [];
  let seq = mockAssets.length;
  let createCount = 0;
  let updateCount = 0;
  let deleteCount = 0;
  let restoreCount = 0;

  for (const op of ops) {
    if (op.kind === "create") {
      createCount++;
      const parsed = assetInputSchema.safeParse(op.input);
      if (!parsed.success) {
        for (const zi of parsed.error.issues) {
          issues.push({
            clientRowIndex: op.clientRowIndex,
            field: zi.path.join(".") || "_root",
            code: "SCHEMA_VALIDATION",
            message: zi.message,
            severity: "error",
          });
        }
        continue;
      }
      seq++;
      const id = `AST-2026-${String(seq).padStart(4, "0")}`;
      const now = new Date().toISOString();
      const after: AssetRecord = {
        ...parsed.data,
        id,
        version: 1,
        isDeleted: false,
        createdAt: now,
        createdBy: "demo-user@example.com",
        updatedAt: now,
        updatedBy: "demo-user@example.com",
      };
      items.push({
        clientRowIndex: op.clientRowIndex,
        kind: "create",
        recordId: id,
        isProvisionalId: true,
        versionBefore: null,
        versionAfter: 1,
        before: null,
        after,
        diffs: computeRecordDiff(null, after).items,
      });
    } else {
      const existing = mockAssets.find((a) => a.id === op.recordId);
      if (existing == null) {
        issues.push({
          clientRowIndex: op.clientRowIndex,
          recordId: op.recordId,
          field: "id",
          code: "RECORD_NOT_FOUND",
          message: `対象レコード (${op.recordId}) が見つかりません`,
          severity: "error",
        });
        continue;
      }
      if (op.kind === "update") {
        updateCount++;
        const parsed = assetInputSchema.safeParse(op.input);
        if (!parsed.success) {
          for (const zi of parsed.error.issues) {
            issues.push({
              clientRowIndex: op.clientRowIndex,
              recordId: op.recordId,
              field: zi.path.join(".") || "_root",
              code: "SCHEMA_VALIDATION",
              message: zi.message,
              severity: "error",
            });
          }
          continue;
        }
        const after: AssetRecord = {
          ...existing,
          ...parsed.data,
          version: existing.version + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: "demo-user@example.com",
        };
        items.push({
          clientRowIndex: op.clientRowIndex,
          kind: "update",
          recordId: existing.id,
          isProvisionalId: false,
          versionBefore: existing.version,
          versionAfter: after.version,
          before: existing,
          after,
          diffs: computeRecordDiff(existing, after).items,
        });
      } else if (op.kind === "delete") {
        deleteCount++;
        const after: AssetRecord = {
          ...existing,
          isDeleted: true,
          version: existing.version + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: "demo-user@example.com",
        };
        items.push({
          clientRowIndex: op.clientRowIndex,
          kind: "delete",
          recordId: existing.id,
          isProvisionalId: false,
          versionBefore: existing.version,
          versionAfter: after.version,
          before: existing,
          after,
          diffs: [
            {
              field: "isDeleted",
              label: "論理削除",
              before: false,
              after: true,
            },
          ],
        });
      } else {
        restoreCount++;
        const after: AssetRecord = {
          ...existing,
          isDeleted: false,
          version: existing.version + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: "demo-user@example.com",
        };
        items.push({
          clientRowIndex: op.clientRowIndex,
          kind: "restore",
          recordId: existing.id,
          isProvisionalId: false,
          versionBefore: existing.version,
          versionAfter: after.version,
          before: existing,
          after,
          diffs: [
            {
              field: "isDeleted",
              label: "論理削除",
              before: true,
              after: false,
            },
          ],
        });
      }
    }
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;

  return {
    canCommit: errorCount === 0 && ops.length > 0,
    items,
    issues,
    summary: {
      createCount,
      updateCount,
      deleteCount,
      restoreCount,
      errorCount,
      warningCount,
    },
  };
}

const mockupFunctions: PartialScriptType<ServerScripts> = {
  getInitialData: async () =>
    mockOk({
      configured: true,
      spreadsheetId: mockSpreadsheetId,
      userEmail: "demo-user@example.com",
      masters: MOCK_MASTERS,
      assets: mockAssets.filter((a) => !a.isDeleted).map(toViewRecord),
      quota: {
        totalCells: 1200,
        maxCells: 10_000_000,
        usageRatio: 0.00012,
        level: "OK",
      },
    }),
  listAssets: async (includeDeleted = false) =>
    mockOk(
      mockAssets
        .filter((a) => includeDeleted || !a.isDeleted)
        .map(toViewRecord),
    ),
  previewMutation: async (ops) => mockOk(runMockPreview(ops)),
  commitMutation: async (req) => {
    const preview = runMockPreview(req.operations);
    if (!preview.canCommit) {
      return {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message:
            preview.issues[0]?.message ?? "入力検証エラーが発生しました。",
          correlationId: `mock-err-${Date.now()}`,
          retryable: false,
          details: preview.issues,
        },
      };
    }
    const affectedIds: string[] = [];
    for (const item of preview.items) {
      if (item.kind === "create") {
        mockAssets.push(item.after);
      } else {
        const idx = mockAssets.findIndex((a) => a.id === item.recordId);
        if (idx >= 0) mockAssets[idx] = item.after;
      }
      affectedIds.push(item.recordId);
      mockHistory.unshift({
        logId: `log-${Date.now()}-${affectedIds.length}`,
        txId: req.txId,
        timestamp: new Date().toISOString(),
        actor: "demo-user@example.com",
        source: req.source,
        action:
          item.kind === "create"
            ? "CREATE"
            : item.kind === "delete"
              ? "DELETE"
              : item.kind === "restore"
                ? "RESTORE"
                : "UPDATE",
        recordId: item.recordId,
        versionBefore: item.versionBefore,
        versionAfter: item.versionAfter,
        changedFields: item.diffs.map((d) => String(d.field)),
        before: item.before,
        after: item.after,
        diff: Object.fromEntries(
          item.diffs.map((d) => [
            d.field,
            { before: d.before, after: d.after },
          ]),
        ),
        note: "",
      });
    }
    return mockOk({
      txId: req.txId,
      duplicateSkipped: false,
      committedCount: affectedIds.length,
      remainingStartIndex: null,
      affectedIds,
    });
  },
  getRecordHistory: async (recordId) =>
    mockOk(mockHistory.filter((h) => h.recordId === recordId)),
  exportRecordsForCsv: async (includeDeleted = false) =>
    mockOk(
      mockAssets
        .filter((a) => includeDeleted || !a.isDeleted)
        .map(toViewRecord),
    ),
  getSystemHealth: async (): Promise<ApiResult<SystemHealthResult>> =>
    mockOk({
      configured: true,
      spreadsheetId: mockSpreadsheetId,
      spreadsheetName: "備品・資産管理台帳 (Local Mock)",
      sheets: [
        {
          role: "records",
          defaultName: "Records",
          boundSheetId: 1,
          resolvedSheetId: 1,
          resolvedSheetName: "Records",
          status: "OK",
          candidateSheetNames: ["Records"],
          rowCount: 50,
          colCount: 19,
          cellCount: 950,
        },
        {
          role: "masters",
          defaultName: "Masters",
          boundSheetId: 2,
          resolvedSheetId: 2,
          resolvedSheetName: "Masters",
          status: "OK",
          candidateSheetNames: ["Masters"],
          rowCount: 30,
          colCount: 7,
          cellCount: 210,
        },
        {
          role: "view_assets",
          defaultName: "View_Assets",
          boundSheetId: 3,
          resolvedSheetId: 3,
          resolvedSheetName: "View_Assets",
          status: "OK",
          candidateSheetNames: ["View_Assets"],
          rowCount: 50,
          colCount: 23,
          cellCount: 1150,
        },
        {
          role: "audit_logs",
          defaultName: "AuditLogs",
          boundSheetId: 4,
          resolvedSheetId: 4,
          resolvedSheetName: "AuditLogs",
          status: "OK",
          candidateSheetNames: ["AuditLogs"],
          rowCount: 40,
          colCount: 17,
          cellCount: 680,
        },
        {
          role: "error_logs",
          defaultName: "ErrorLogs",
          boundSheetId: 5,
          resolvedSheetId: 5,
          resolvedSheetName: "ErrorLogs",
          status: "OK",
          candidateSheetNames: ["ErrorLogs"],
          rowCount: 20,
          colCount: 10,
          cellCount: 200,
        },
      ],
      allSheetOptions: [
        { sheetId: 1, name: "Records" },
        { sheetId: 2, name: "Masters" },
        { sheetId: 3, name: "View_Assets" },
        { sheetId: 4, name: "AuditLogs" },
        { sheetId: 5, name: "ErrorLogs" },
      ],
      quota: {
        totalCells: 3190,
        maxCells: 10_000_000,
        usageRatio: 0.000319,
        level: "OK",
      },
      importRangeFormula: `=IMPORTRANGE("${mockSpreadsheetId}", "'View_Assets'!B2:Z")`,
    }),
  configureSpreadsheet: async (idOrUrl, initialize = false) => {
    mockSpreadsheetId = idOrUrl.trim() || "mock-spreadsheet-id";
    return mockOk({
      spreadsheetId: mockSpreadsheetId,
      spreadsheetName: "備品・資産管理台帳 (Local Mock)",
      initializedRoles: initialize
        ? ["records", "masters", "view_assets", "audit_logs", "error_logs"]
        : [],
    });
  },
  createAndBindSpreadsheet: async (title) => {
    mockSpreadsheetId = `mock-created-${Date.now()}`;
    return mockOk({
      spreadsheetId: mockSpreadsheetId,
      spreadsheetName: title?.trim() || "sheet-db 資産管理台帳",
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${mockSpreadsheetId}`,
      initializedRoles: [
        "records",
        "masters",
        "view_assets",
        "audit_logs",
        "error_logs",
      ],
    });
  },
  rebindSheet: async (role, targetSheetId) =>
    mockOk({
      role,
      sheetId: targetSheetId,
      sheetName: `Sheet#${targetSheetId}`,
    }),
  runSetupSheets: async () =>
    mockOk({
      initializedRoles: [
        "records",
        "masters",
        "view_assets",
        "audit_logs",
        "error_logs",
      ],
    }),
  runSyncValidations: async () =>
    mockOk({
      syncedColumns: [
        "Col_category",
        "Col_subCategory",
        "Col_status",
        "Col_location",
      ],
    }),
  runArchiveAuditLogs: async () =>
    mockOk({ archivedCount: 0, archiveUrl: null }),
  getRecordById: async (recordId) =>
    mockOk(mockAssets.find((a) => a.id === recordId) ?? null),
};

export const serverScripts = getPromisedServerScripts<ServerScripts>({
  mockupFunctions,
  parseJson: true,
  strictMock: false,
});

const CHUNK_SIZE = 100;
const MAX_RETRIES = 3;
const MAX_CONTINUATIONS = 100;

export function generateTxId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface PartialCommitFailureDetails {
  committedCount: number;
  affectedIds: string[];
  committedOpsCount: number;
  remainingOpsCount: number;
  txId: string;
}

/**
 * 大量オペレーションのチャンク分割送信＋通信 reject リトライ＋`remainingStartIndex` 継続送信付きコミット。
 * - `remainingStartIndex != null` が返された場合は未処理スライスをサブチャンクキーで継続送信する。
 * - 通信例外（Promise reject）も捕捉して指数バックオフでリトライする。
 * - 途中で失敗した場合はコミット済み件数・未処理件数を `error.details` に保持して返す。
 */
export async function commitMutationWithRetry(
  request: Omit<CommitMutationRequest, "chunkIndex" | "totalChunks">,
  onProgress?: (done: number, total: number) => void,
  commitFn: (
    req: CommitMutationRequest,
  ) => Promise<ApiResult<CommitMutationResult>> = (r) =>
    serverScripts.commitMutation(r),
): Promise<ApiResult<CommitMutationResult>> {
  const ops = request.operations;
  const totalOps = ops.length;
  const allAffectedIds: string[] = [];
  let totalCommitted = 0;
  let allSkipped = totalOps > 0;
  let lastWarning: string | undefined;

  let cursor = 0;
  let chunkIndex = 0;
  let continuations = 0;

  while (cursor < totalOps) {
    continuations++;
    if (continuations > MAX_CONTINUATIONS) {
      const details: PartialCommitFailureDetails = {
        committedCount: totalCommitted,
        affectedIds: allAffectedIds,
        committedOpsCount: cursor,
        remainingOpsCount: totalOps - cursor,
        txId: request.txId,
      };
      return {
        ok: false,
        error: {
          code: "RETRYABLE_GAS_ERROR",
          message: `分割送信回数が上限に達しました（確定済み: ${totalCommitted}件 / 未処理: ${totalOps - cursor}件）。`,
          correlationId: `client-${Date.now()}`,
          retryable: true,
          details,
        },
      };
    }

    const slice = ops.slice(cursor, cursor + CHUNK_SIZE);
    const totalChunks = Math.max(1, Math.ceil(totalOps / CHUNK_SIZE));
    let attempt = 0;
    let chunkResult: ApiResult<CommitMutationResult> | null = null;

    while (attempt < MAX_RETRIES) {
      attempt++;
      let res: ApiResult<CommitMutationResult>;
      try {
        res = await commitFn({
          ...request,
          operations: slice,
          chunkIndex,
          totalChunks,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        res = {
          ok: false,
          error: {
            code: "RETRYABLE_GAS_ERROR",
            message: `通信エラーが発生しました: ${msg}`,
            correlationId: `client-${Date.now()}`,
            retryable: true,
          },
        };
      }

      if (res.ok) {
        chunkResult = res;
        break;
      }
      if (!res.error.retryable || attempt >= MAX_RETRIES) {
        const details: PartialCommitFailureDetails = {
          committedCount: totalCommitted,
          affectedIds: allAffectedIds,
          committedOpsCount: cursor,
          remainingOpsCount: totalOps - cursor,
          txId: request.txId,
        };
        return {
          ok: false,
          error: {
            ...res.error,
            message:
              cursor > 0
                ? `${res.error.message}（確定済み: ${totalCommitted}件 / 未処理: ${totalOps - cursor}件）`
                : res.error.message,
            details,
          },
        };
      }
      await delay(500 * 2 ** (attempt - 1));
    }

    if (chunkResult == null || !chunkResult.ok) {
      const details: PartialCommitFailureDetails = {
        committedCount: totalCommitted,
        affectedIds: allAffectedIds,
        committedOpsCount: cursor,
        remainingOpsCount: totalOps - cursor,
        txId: request.txId,
      };
      return {
        ok: false,
        error: {
          code: "RETRYABLE_GAS_ERROR",
          message: `リトライ上限に達しました（確定済み: ${totalCommitted}件 / 未処理: ${totalOps - cursor}件）。下書きは保持されています。`,
          correlationId: `client-${Date.now()}`,
          retryable: true,
          details,
        },
      };
    }

    totalCommitted += chunkResult.data.committedCount;
    allAffectedIds.push(...chunkResult.data.affectedIds);
    if (!chunkResult.data.duplicateSkipped) {
      allSkipped = false;
    }
    if (chunkResult.data.quotaWarning != null) {
      lastWarning = chunkResult.data.quotaWarning;
    }

    const remIdx = chunkResult.data.remainingStartIndex;
    if (remIdx != null && remIdx >= 0 && remIdx < slice.length) {
      if (remIdx === 0) {
        // 進捗ゼロで時間超過が返った場合は安全停止（無限ループ防止）
        const details: PartialCommitFailureDetails = {
          committedCount: totalCommitted,
          affectedIds: allAffectedIds,
          committedOpsCount: cursor,
          remainingOpsCount: totalOps - cursor,
          txId: request.txId,
        };
        return {
          ok: false,
          error: {
            code: "RETRYABLE_GAS_ERROR",
            message: `実行時間制限により処理を中断しました（確定済み: ${totalCommitted}件 / 未処理: ${totalOps - cursor}件）。時間を置いて再実行してください。`,
            correlationId: `client-${Date.now()}`,
            retryable: true,
            details,
          },
        };
      }
      cursor += remIdx;
    } else {
      cursor += slice.length;
    }

    chunkIndex++;
    onProgress?.(cursor, totalOps);
  }

  return {
    ok: true,
    correlationId: request.txId,
    data: {
      txId: request.txId,
      duplicateSkipped: allSkipped,
      committedCount: totalCommitted,
      remainingStartIndex: null,
      affectedIds: allAffectedIds,
      quotaWarning: lastWarning,
    },
  };
}
