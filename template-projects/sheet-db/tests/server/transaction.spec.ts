import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupSheets } from "~/server/db/setup";
import { commitMutation, previewMutation } from "~/server/db/transaction";
import {
  buildRevertOperation,
  getRecordHistory,
} from "~/server/log/audit-logger";
import { createFakeSpreadsheet } from "~/tests/helpers/fakeSheet";

describe("transaction / validation / audit-log / rollback", () => {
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

    mockChain("PropertiesService.getDocumentProperties", () => mockProps);
    mockChain("PropertiesService.getScriptProperties", () => mockProps);
    mockChain("CacheService.getDocumentCache", () => mockCache);
    mockChain("LockService.getDocumentLock", () => mockLock);
    mockChain("Session.getActiveUser.getEmail", () => "tester@example.com");
    mockChain(
      "Utilities.getUuid",
      () => `uuid-${Math.random().toString(36).slice(2, 8)}`,
    );
    mockChain("SpreadsheetApp.flush", () => {});
  });

  it("Dry-Run Diff 確認 -> 確定コミット -> 冪等性スキップ -> 履歴取得 & Revert が一貫動作すること", () => {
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
      { txId: "tx-create-1", source: "SIDEBAR", operations: createOps },
      fake.spreadsheet,
    );
    expect(commit1.committedCount).toBe(1);
    expect(commit1.duplicateSkipped).toBe(false);
    const createdId = commit1.affectedIds[0] as string;

    const commitDup = commitMutation(
      { txId: "tx-create-1", source: "SIDEBAR", operations: createOps },
      fake.spreadsheet,
    );
    expect(commitDup.duplicateSkipped).toBe(true);
    expect(commitDup.committedCount).toBe(0);

    const dupPreview = previewMutation(createOps, fake.spreadsheet);
    expect(dupPreview.canCommit).toBe(false);
    expect(dupPreview.issues[0]?.code).toBe("DUPLICATE_SERIAL_NUMBER");

    const baseInput = createOps[0]?.input;
    expect(baseInput).toBeDefined();
    if (baseInput == null) return;

    const updateRes = commitMutation(
      {
        txId: "tx-update-1",
        source: "SIDEBAR",
        operations: [
          {
            kind: "update",
            clientRowIndex: 0,
            recordId: createdId,
            expectedVersion: 1,
            input: {
              ...baseInput,
              status: "IN_USE",
              assignee: "yamada@example.com",
            },
          },
        ],
      },
      fake.spreadsheet,
    );
    expect(updateRes.committedCount).toBe(1);

    const history = getRecordHistory(createdId, fake.spreadsheet);
    expect(history).toHaveLength(2);
    expect(history[0]?.action).toBe("UPDATE");
    expect(history[0]?.before?.status).toBe("IN_STOCK");
    expect(history[0]?.after?.status).toBe("IN_USE");

    const conflictPreview = previewMutation(
      [
        {
          kind: "update",
          clientRowIndex: 0,
          recordId: createdId,
          expectedVersion: 1,
          input: baseInput,
        },
      ],
      fake.spreadsheet,
    );
    expect(conflictPreview.canCommit).toBe(false);
    expect(conflictPreview.issues[0]?.code).toBe("OPTIMISTIC_LOCK_CONFLICT");

    const latestHistory = history[0];
    expect(latestHistory).toBeDefined();
    if (latestHistory == null) return;

    const revertOp = buildRevertOperation(latestHistory, 2);
    expect(revertOp).not.toBeNull();
    if (revertOp == null) return;

    const revertRes = commitMutation(
      {
        txId: "tx-revert-1",
        source: "REVERT",
        operations: [revertOp],
      },
      fake.spreadsheet,
    );
    expect(revertRes.committedCount).toBe(1);
  });

  it("監査ログ書き込み中に失敗した場合、Records が補償ロールバックされること", () => {
    const fake = createFakeSpreadsheet();
    setupSheets(fake.spreadsheet);

    const recordsSheet = fake.spreadsheet.getSheetByName("Records");
    expect(recordsSheet).not.toBeNull();
    if (recordsSheet == null) return;
    const beforeLastRow = recordsSheet.getLastRow();

    mockChain("SpreadsheetApp.flush", () => {
      throw new Error("Service Spreadsheets failed");
    });

    const spyErr = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      commitMutation(
        {
          txId: "tx-fail-1",
          source: "SIDEBAR",
          operations: [
            {
              kind: "create",
              clientRowIndex: 0,
              input: {
                assetName: "Rollback Target",
                category: "PC",
                subCategory: "LAPTOP_MAC",
                serialNumber: "SN-RB-1",
                status: "IN_STOCK",
                assignee: "",
                location: "HQ_STORAGE",
                purchasedAt: "",
                purchasePrice: 100000,
                disposedAt: "",
                note: "",
              },
            },
          ],
        },
        fake.spreadsheet,
      ),
    ).toThrow(/Service Spreadsheets failed/);
    spyErr.mockRestore();

    expect(recordsSheet.getLastRow()).toBe(beforeLastRow);
  });
});
