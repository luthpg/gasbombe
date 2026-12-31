import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureSpreadsheet, getInitialData } from "~/server/api/ledger-api";
import { makeSheetRoleMarker, ROW_HEADER_ANCHOR } from "~/server/config/sheets";
import { setupSheets } from "~/server/db/setup";
import { commitMutation, previewMutation } from "~/server/db/transaction";
import {
  archiveAuditLogs,
  buildRevertOperation,
  getRecordHistory,
  hasCommittedTxId,
} from "~/server/log/audit-logger";
import { validateOperations } from "~/server/validation/server-validator";
import { createFakeSpreadsheet } from "~/tests/helpers/fakeSheet";

describe("transaction / validation / audit-log / rollback / standalone", () => {
  let propBag: Record<string, string>;
  let cacheBag: Record<string, string>;

  beforeEach(() => {
    propBag = {};
    cacheBag = {};

    const mockProps = {
      getProperty: (k: string) => propBag[k] ?? null,
      setProperty: (k: string, v: string) => {
        propBag[k] = v;
        return mockProps;
      },
      deleteProperty: (k: string) => {
        delete propBag[k];
        return mockProps;
      },
    } as unknown as GoogleAppsScript.Properties.Properties;
    const mockCache = {
      get: (k: string) => cacheBag[k] ?? null,
      put: (k: string, v: string) => {
        cacheBag[k] = v;
      },
      remove: (k: string) => {
        delete cacheBag[k];
      },
    };
    const mockLock = {
      tryLock: () => true,
      releaseLock: () => {},
    };

    // スタンドアロン GAS 前提：Script スコープのみモック
    mockChain("PropertiesService.getScriptProperties", () => mockProps);
    mockChain("CacheService.getScriptCache", () => mockCache);
    mockChain("LockService.getScriptLock", () => mockLock);
    mockChain("Session.getActiveUser.getEmail", () => "tester@example.com");
    mockChain(
      "Utilities.getUuid",
      () => `uuid-${Math.random().toString(36).slice(2, 8)}`,
    );
    mockChain("SpreadsheetApp.flush", () => {});
  });

  it("未設定時の getInitialData は configured: false を返し、configureSpreadsheet で接続・初期化できること", () => {
    const fake = createFakeSpreadsheet("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs");
    mockChain("SpreadsheetApp.openById", () => fake.spreadsheet);

    const initial = getInitialData();
    expect(initial.ok).toBe(true);
    if (initial.ok) {
      expect(initial.data.configured).toBe(false);
    }

    const cfg = configureSpreadsheet(
      "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs/edit",
      true,
    );
    expect(cfg.ok).toBe(true);

    const after = getInitialData();
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect(after.data.configured).toBe(true);
      expect(after.data.spreadsheetId).toBe(
        "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs",
      );
    }
  });

  it("Dry-Run Diff -> 確定コミット -> 冪等性スキップ -> 履歴取得 & DELETE 復元 Revert が一貫動作すること", () => {
    const fake = createFakeSpreadsheet();
    setupSheets(fake.spreadsheet);

    const createOps = [
      {
        kind: "create" as const,
        clientRowIndex: 0,
        input: {
          assetName: "MacBook Pro 14",
          category: "PC",
          subCategory: "LAPTOP_MAC",
          serialNumber: "SN-1001",
          status: "IN_STOCK" as const,
          assignee: "",
          location: "HQ_STORAGE",
          purchasedAt: "2026-04-01",
          purchasePrice: 298000,
          disposedAt: "",
          note: "新規購入",
        },
      },
    ];

    const preview = previewMutation(createOps, fake.spreadsheet);
    expect(preview.canCommit).toBe(true);
    expect(preview.items).toHaveLength(1);
    expect(preview.items[0]?.recordId).toMatch(/^AST-\d{4}-0001$/);

    const commit1 = commitMutation(
      { txId: "tx-create-1", source: "WEBAPP_SINGLE", operations: createOps },
      fake.spreadsheet,
    );
    expect(commit1.committedCount).toBe(1);
    expect(commit1.duplicateSkipped).toBe(false);
    const createdId = commit1.affectedIds[0] as string;

    const commitDup = commitMutation(
      { txId: "tx-create-1", source: "WEBAPP_SINGLE", operations: createOps },
      fake.spreadsheet,
    );
    expect(commitDup.duplicateSkipped).toBe(true);
    expect(commitDup.committedCount).toBe(1);

    // 論理削除 -> DELETE 履歴からの Revert が kind: "restore" となり論理削除解除されること
    commitMutation(
      {
        txId: "tx-del-1",
        source: "WEBAPP_SINGLE",
        operations: [
          {
            kind: "delete",
            clientRowIndex: 0,
            recordId: createdId,
            expectedVersion: 1,
          },
        ],
      },
      fake.spreadsheet,
    );

    const historyAfterDel = getRecordHistory(createdId, fake.spreadsheet);
    expect(historyAfterDel[0]?.action).toBe("DELETE");
    const delLog = historyAfterDel[0];
    expect(delLog).toBeDefined();
    if (delLog == null) return;

    const revertOp = buildRevertOperation(delLog, 2, true);
    expect(revertOp?.kind).toBe("restore");
    if (revertOp == null) return;

    const revertRes = commitMutation(
      { txId: "tx-revert-del-1", source: "REVERT", operations: [revertOp] },
      fake.spreadsheet,
    );
    expect(revertRes.committedCount).toBe(1);
  });

  it("監査ログ書込後に flush が失敗して ROLLBACK された txId は、同一 txId のリトライで再コミットできること", () => {
    const fake = createFakeSpreadsheet();
    setupSheets(fake.spreadsheet);

    const recordsSheet = fake.spreadsheet.getSheetByName("Records");
    expect(recordsSheet).not.toBeNull();
    if (recordsSheet == null) return;
    const beforeLastRow = recordsSheet.getLastRow();

    let shouldFail = true;
    mockChain("SpreadsheetApp.flush", () => {
      if (shouldFail) {
        shouldFail = false;
        throw new Error("Service Spreadsheets failed");
      }
    });

    const ops = [
      {
        kind: "create" as const,
        clientRowIndex: 0,
        input: {
          assetName: "Rollback Target",
          category: "PC",
          subCategory: "LAPTOP_MAC",
          serialNumber: "SN-RB-1",
          status: "IN_STOCK" as const,
          assignee: "",
          location: "HQ_STORAGE",
          purchasedAt: "",
          purchasePrice: 100000,
          disposedAt: "",
          note: "",
        },
      },
    ];

    const spyErr = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      commitMutation(
        { txId: "tx-retry-after-rb", source: "WEBAPP_SINGLE", operations: ops },
        fake.spreadsheet,
      ),
    ).toThrow(/Service Spreadsheets failed/);
    spyErr.mockRestore();

    // Records は元に戻っている
    expect(recordsSheet.getLastRow()).toBe(beforeLastRow);
    // 最新行が ROLLBACK のため未コミット扱いになる
    expect(hasCommittedTxId("tx-retry-after-rb", fake.spreadsheet)).toBe(false);

    // 同一 txId でのリトライがスキップされず成功する
    const retryRes = commitMutation(
      { txId: "tx-retry-after-rb", source: "WEBAPP_SINGLE", operations: ops },
      fake.spreadsheet,
    );
    expect(retryRes.duplicateSkipped).toBe(false);
    expect(retryRes.committedCount).toBe(1);
    expect(recordsSheet.getLastRow()).toBe(beforeLastRow + 1);
  });

  it("setupSheets 修復が既存列順・ラベルを保持し、View_Assets 数式を動的列文字で生成すること", () => {
    const fake = createFakeSpreadsheet();
    const rec = fake.addSheet(
      "Records",
      [
        [
          makeSheetRoleMarker("records"),
          "Col_assetName",
          "Col_id",
          "Col_version",
          "Col_category",
        ],
        [ROW_HEADER_ANCHOR, "カスタム品名", "カスタムID", "Ver", "分類"],
        ["", "ThinkPad", "AST-2026-0001", "1", "PC"],
      ],
      101,
    );
    const mst = fake.addSheet(
      "Masters",
      [
        [
          makeSheetRoleMarker("masters"),
          "Col_label",
          "Col_code",
          "Col_masterType",
        ],
        [ROW_HEADER_ANCHOR, "名称", "コード", "種別"],
        ["", "PC本体", "PC", "category"],
      ],
      102,
    );

    setupSheets(fake.spreadsheet);

    // 既存列順・カスタム日本語ラベルが壊れていないこと
    const header1 = rec.sheet.getRange(1, 1, 1, 5).getValues()[0];
    const header2 = rec.sheet.getRange(2, 1, 1, 5).getValues()[0];
    expect(header1).toEqual([
      makeSheetRoleMarker("records"),
      "Col_assetName",
      "Col_id",
      "Col_version",
      "Col_category",
    ]);
    expect(header2).toEqual([
      ROW_HEADER_ANCHOR,
      "カスタム品名",
      "カスタムID",
      "Ver",
      "分類",
    ]);

    // View_Assets の数式が Records の実列（Col_assetName = B, Col_id = C）を動的に参照していること
    const viewHandle = Array.from(fake.sheets.values()).find(
      (s) => s.name === "View_Assets",
    );
    expect(viewHandle).toBeDefined();
    const viewHeaderKeys = (viewHandle?.rows[0] ?? []).map((v) =>
      String(v ?? ""),
    );
    const colOf = (key: string) => viewHeaderKeys.indexOf(key) + 1;
    expect(colOf("Col_id")).toBeGreaterThan(0);
    expect(colOf("Col_assetName")).toBeGreaterThan(0);
    expect(colOf("Col_categoryLabel")).toBeGreaterThan(0);

    expect(viewHandle?.formulas.get(`3:${colOf("Col_id")}`)).toBe(
      "=ARRAYFORMULA(IF('Records'!C3:C=\"\",\"\",'Records'!C3:C))",
    );
    expect(viewHandle?.formulas.get(`3:${colOf("Col_assetName")}`)).toBe(
      "=ARRAYFORMULA(IF(('Records'!C3:C=\"\")+('Records'!B3:B=\"\"),\"\",'Records'!B3:B))",
    );
    // Masters の実列（Col_masterType = D, Col_code = C, Col_label = B）を参照していること
    const catLabelFormula =
      viewHandle?.formulas.get(`3:${colOf("Col_categoryLabel")}`) ?? "";
    expect(catLabelFormula).toContain("'Masters'!D3:D");
    expect(catLabelFormula).toContain("'Masters'!C3:C");
    expect(catLabelFormula).toContain("'Masters'!B3:B");
    expect(mst.sheet.getLastRow()).toBe(3);
  });

  it("setupSheets 修復が View_Assets の利用者追加列の3行目数式・値を上書き消去しないこと", () => {
    const fake = createFakeSpreadsheet();
    fake.addSheet(
      "Records",
      [
        [
          makeSheetRoleMarker("records"),
          "Col_id",
          "Col_assetName",
          "Col_version",
        ],
        [ROW_HEADER_ANCHOR, "ID", "品名", "Ver"],
        ["", "AST-2026-0001", "ThinkPad", "1"],
      ],
      101,
    );
    fake.addSheet(
      "Masters",
      [
        [
          makeSheetRoleMarker("masters"),
          "Col_masterType",
          "Col_code",
          "Col_label",
        ],
        [ROW_HEADER_ANCHOR, "種別", "コード", "名称"],
        ["", "category", "PC", "PC本体"],
      ],
      102,
    );
    const view = fake.addSheet(
      "View_Assets",
      [
        [
          makeSheetRoleMarker("view_assets"),
          "Col_id",
          "Col_customNote",
          "Col_assetName",
        ],
        [ROW_HEADER_ANCHOR, "ID", "カスタムメモ", "品名"],
        ["", "", "=42", ""],
      ],
      103,
    );
    view.sheet.getRange(3, 3).setFormula("=42");

    setupSheets(fake.spreadsheet);

    expect(view.sheet.getRange(3, 3).getValue()).toBe("=42");
    expect(view.formulas.get("3:3")).toBe("=42");
    expect(view.formulas.get("3:2")).toContain("'Records'!B3:B");
    expect(view.formulas.get("3:4")).toContain("'Records'!C3:C");
  });

  it("validateOperations: バッチ内重複 recordId・状態遷移・restore シリアル重複・空マスタを検出すること", () => {
    const existingById = new Map([
      [
        "AST-1",
        {
          id: "AST-1",
          version: 1,
          assetName: "Active",
          category: "PC",
          subCategory: "",
          serialNumber: "SN-DUP",
          status: "IN_STOCK" as const,
          assignee: "",
          location: "",
          purchasedAt: "",
          purchasePrice: 0,
          disposedAt: "",
          note: "",
          isDeleted: false,
          createdAt: "",
          createdBy: "",
          updatedAt: "",
          updatedBy: "",
        },
      ],
      [
        "AST-2",
        {
          id: "AST-2",
          version: 1,
          assetName: "Deleted",
          category: "PC",
          subCategory: "",
          serialNumber: "SN-DUP",
          status: "IN_STOCK" as const,
          assignee: "",
          location: "",
          purchasedAt: "",
          purchasePrice: 0,
          disposedAt: "",
          note: "",
          isDeleted: true,
          createdAt: "",
          createdBy: "",
          updatedAt: "",
          updatedBy: "",
        },
      ],
    ]);

    const res = validateOperations(
      [
        {
          kind: "delete",
          clientRowIndex: 0,
          recordId: "AST-1",
          expectedVersion: 1,
        },
        {
          kind: "delete",
          clientRowIndex: 1,
          recordId: "AST-1",
          expectedVersion: 1,
        },
        {
          kind: "restore",
          clientRowIndex: 2,
          recordId: "AST-2",
          expectedVersion: 1,
        },
      ],
      { existingById, masters: [] },
    );

    expect(res.issues.some((i) => i.code === "DUPLICATE_RECORD_IN_BATCH")).toBe(
      true,
    );
    expect(res.issues.some((i) => i.code === "DUPLICATE_SERIAL_NUMBER")).toBe(
      true,
    );

    // category マスタが空でも検証がスキップされないこと
    const emptyMasterRes = validateOperations(
      [
        {
          kind: "create",
          clientRowIndex: 0,
          input: {
            assetName: "X",
            category: "UNKNOWN",
            subCategory: "",
            serialNumber: "",
            status: "IN_STOCK",
            assignee: "",
            location: "",
            purchasedAt: "",
            purchasePrice: 0,
            disposedAt: "",
            note: "",
          },
        },
      ],
      { existingById: new Map(), masters: [] },
    );
    expect(
      emptyMasterRes.issues.some((i) => i.code === "INVALID_MASTER_CODE"),
    ).toBe(true);
  });

  it("archiveAuditLogs: keepLatestRows 下限検証と logId チャンク境界保護が機能すること", () => {
    const fake = createFakeSpreadsheet();
    setupSheets(fake.spreadsheet);
    const archiveFake = createFakeSpreadsheet("arch-id", "Archive");
    mockChain("SpreadsheetApp.create", () => archiveFake.spreadsheet);
    mockChain("Utilities.formatDate", () => "20261221_1200");

    expect(() => archiveAuditLogs(10, fake.spreadsheet)).toThrow(
      /100 以上の整数/,
    );

    const auditHandle = Array.from(fake.sheets.values()).find(
      (s) => s.name === "AuditLogs",
    );
    expect(auditHandle).toBeDefined();
    if (auditHandle == null) return;

    // 102 行（うち最後の 2 行が同じ logId のチャンク）
    const baseRow = [
      "",
      "log-0",
      "tx-0",
      "0",
      "1",
      "2026-01-01",
      "a",
      "SYSTEM",
      "CREATE",
      "AST-1",
      "",
      "1",
      "",
      "",
      "",
      "{}",
      "",
    ];
    for (let i = 0; i < 100; i++) {
      const r = [...baseRow];
      r[1] = `log-${i}`;
      auditHandle.rows.push(r);
    }
    const splitA = [...baseRow];
    splitA[1] = "log-split";
    splitA[3] = "0";
    splitA[4] = "2";
    const splitB = [...baseRow];
    splitB[1] = "log-split";
    splitB[3] = "1";
    splitB[4] = "2";
    // logId が同じチャンクが境界(cut=2)にまたがる位置へ配置
    auditHandle.rows.splice(2, 0, splitA, splitB);
    auditHandle.maxRows = 200;
    auditHandle.maxCols = 20;

    const result = archiveAuditLogs(101, fake.spreadsheet);
    // 単純計算なら cut=1 だが splitA/splitB を分断しないため 0 件退避となる
    expect(result.archivedCount).toBe(0);
  });

  it("commitMutation: 未知の kind を Zod 検証で拒否すること", () => {
    const fake = createFakeSpreadsheet();
    setupSheets(fake.spreadsheet);
    expect(() =>
      commitMutation(
        {
          txId: "tx-bad",
          source: "WEBAPP_SINGLE",
          operations: [
            {
              kind: "unknown_op" as "delete",
              clientRowIndex: 0,
              recordId: "AST-1",
              expectedVersion: 1,
            },
          ],
        },
        fake.spreadsheet,
      ),
    ).toThrow();
  });

  it("commitMutation: 部分コミット後にレスポンス消失で同一チャンクが再送された場合、キャッシュ有無によらず remainingStartIndex を返すこと", () => {
    const fake = createFakeSpreadsheet();
    setupSheets(fake.spreadsheet);

    const ops = [0, 1, 2].map((i) => ({
      kind: "create" as const,
      clientRowIndex: i,
      input: {
        assetName: `Partial Item ${i}`,
        category: "PC",
        subCategory: "LAPTOP_MAC",
        serialNumber: `SN-PART-${i}`,
        status: "IN_STOCK" as const,
        assignee: "",
        location: "HQ_STORAGE",
        purchasedAt: "",
        purchasePrice: 100000,
        disposedAt: "",
        note: "",
      },
    }));

    // 1 件処理した後に 4 分制限超過をシミュレート
    let nowCall = 0;
    const baseTime = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => {
      nowCall++;
      // startedAt -> 0ms, i=1 チェック時 -> +300,000ms (MAX_EXECUTION_MS=240,000ms 超過)
      return nowCall === 1 ? baseTime : baseTime + 300_000;
    });

    try {
      const first = commitMutation(
        {
          txId: "tx-partial-retry",
          source: "WEBAPP_BULK",
          chunkIndex: 0,
          totalChunks: 1,
          operations: ops,
        },
        fake.spreadsheet,
      );
      expect(first.committedCount).toBe(1);
      expect(first.remainingStartIndex).toBe(1);

      // 1) キャッシュヒット時の再送でも remainingStartIndex: 1 / committedCount: 1 が返ること
      const retryCached = commitMutation(
        {
          txId: "tx-partial-retry",
          source: "WEBAPP_BULK",
          chunkIndex: 0,
          totalChunks: 1,
          operations: ops,
        },
        fake.spreadsheet,
      );
      expect(retryCached.duplicateSkipped).toBe(true);
      expect(retryCached.committedCount).toBe(1);
      expect(retryCached.remainingStartIndex).toBe(1);

      // 2) キャッシュ失効後の再送（AuditLogs 走査）でも remainingStartIndex: 1 / committedCount: 1 が復元されること
      cacheBag = {};
      const retryFromAudit = commitMutation(
        {
          txId: "tx-partial-retry",
          source: "WEBAPP_BULK",
          chunkIndex: 0,
          totalChunks: 1,
          operations: ops,
        },
        fake.spreadsheet,
      );
      expect(retryFromAudit.duplicateSkipped).toBe(true);
      expect(retryFromAudit.committedCount).toBe(1);
      expect(retryFromAudit.remainingStartIndex).toBe(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("commitMutation: AuditLogs 走査窓（2,000行）の先頭まで同一 txId が達している場合は安全側（全件スキップ）へ倒すこと", () => {
    const fake = createFakeSpreadsheet();
    setupSheets(fake.spreadsheet);
    const auditHandle = Array.from(fake.sheets.values()).find(
      (s) => s.name === "AuditLogs",
    );
    expect(auditHandle).toBeDefined();
    if (auditHandle == null) return;

    const makeAuditRow = (logId: string, txId: string) => [
      "",
      logId,
      txId,
      "0",
      "1",
      "2026-01-01T00:00:00.000Z",
      "tester@example.com",
      "WEBAPP_BULK",
      "CREATE",
      "AST-2026-0001",
      "",
      "1",
      "",
      "",
      "",
      "{}",
      "",
    ];

    // 先頭に 5 行の同一 txId を積み、その下に 1,999 行の別 txId を追加（合計 2,004 行 > 2,000 行）
    // 走査窓（末尾 2,000 行）の先頭行が tx-truncated#0 になる境界状態を再現
    for (let i = 0; i < 5; i++) {
      auditHandle.rows.push(makeAuditRow(`log-trunc-${i}`, "tx-truncated#0"));
    }
    for (let i = 0; i < 1999; i++) {
      auditHandle.rows.push(makeAuditRow(`log-other-${i}`, `tx-other-${i}`));
    }
    auditHandle.maxRows = 2100;
    auditHandle.maxCols = 20;

    const ops = [0, 1, 2].map((i) => ({
      kind: "create" as const,
      clientRowIndex: i,
      input: {
        assetName: `Truncated Item ${i}`,
        category: "PC",
        subCategory: "LAPTOP_MAC",
        serialNumber: `SN-TRUNC-${i}`,
        status: "IN_STOCK" as const,
        assignee: "",
        location: "HQ_STORAGE",
        purchasedAt: "",
        purchasePrice: 100000,
        disposedAt: "",
        note: "",
      },
    }));

    const res = commitMutation(
      {
        txId: "tx-truncated",
        source: "WEBAPP_BULK",
        chunkIndex: 0,
        totalChunks: 1,
        operations: ops,
      },
      fake.spreadsheet,
    );
    expect(res.duplicateSkipped).toBe(true);
    expect(res.committedCount).toBe(1);
    expect(res.remainingStartIndex).toBeNull();
  });

  it("configureSpreadsheet: 初期化に失敗した場合は旧接続先 ID とシート ID マップを維持すること", () => {
    const fake1 = createFakeSpreadsheet("1OldSheetId1234567890", "OldLedger");
    const fake2 = createFakeSpreadsheet("1NewSheetId1234567890", "NewLedger");
    // fake2 の getSheetByName が例外を投げることで setupSheetsUnlocked を失敗させる
    const brokenSs = {
      ...fake2.spreadsheet,
      getSheets: () => {
        throw new Error("Simulated permission failure during setup");
      },
    } as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet;

    mockChain("SpreadsheetApp.openById", (id: string) =>
      id === "1OldSheetId1234567890" ? fake1.spreadsheet : brokenSs,
    );

    const okRes = configureSpreadsheet("1OldSheetId1234567890", true);
    expect(okRes.ok).toBe(true);
    const savedMapBefore = propBag.SHEET_DB_SHEET_ID_MAP;
    expect(savedMapBefore).toBeDefined();

    const failRes = configureSpreadsheet("1NewSheetId1234567890", true);
    expect(failRes.ok).toBe(false);
    // 旧接続先 ID と旧 SHEET_ID_MAP がそのまま復元されていること
    expect(propBag.SHEET_DB_SPREADSHEET_ID).toBe("1OldSheetId1234567890");
    expect(propBag.SHEET_DB_SHEET_ID_MAP).toBe(savedMapBefore);
  });
});
