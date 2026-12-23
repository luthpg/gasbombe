import { describe, expect, it } from "vitest";
import { commitMutationWithRetry } from "@/lib/server";
import {
  mapRowsToAssetInputsWithWarnings,
  parseClipboardTable,
  parseTsvMatrix,
} from "@/utils/clipboard-table";
import { buildAssetsCsv, escapeCsvCell } from "@/utils/csv-export";
import { type AssetViewRecord, isValidIsoCalendarDate } from "~/shared/schema";

describe("clipboard-table, csv-export, schema date & commitMutationWithRetry", () => {
  it("セル内改行・日本語ステータス・警告付き TSV パースが動作すること", () => {
    const tsv = [
      "資産名\t大分類\tシリアル番号\tステータス\t購入金額\t備考",
      'MacBook Pro\tPC\tSN001\t貸出中\t"298,000"\t"1行目\n2行目"',
      "Dell 27\tDISPLAY\tSN002\t不明状態\tabc\t予備機",
    ].join("\r\n");

    const matrix = parseTsvMatrix(tsv);
    expect(matrix).toHaveLength(3);
    expect(matrix[1]?.[5]).toBe("1行目\n2行目");

    const parsed = parseClipboardTable(tsv);
    expect(parsed.hasDetectedHeader).toBe(true);
    const { inputs, warnings } = mapRowsToAssetInputsWithWarnings(
      parsed.rows,
      parsed.columnMapping,
    );
    expect(inputs[0]?.status).toBe("IN_USE");
    expect(inputs[0]?.purchasePrice).toBe(298000);
    expect(inputs[1]?.status).toBe("IN_STOCK");
    expect(inputs[1]?.purchasePrice).toBe(0);
    expect(warnings.length).toBe(2);
  });

  it("CSV エクスポートが BOM・空白付き数式エスケープ・数値負数保持を行うこと", () => {
    expect(escapeCsvCell("=SUM(A1:A2)", true)).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("  =SUM(A1:A2)", true)).toBe("'  =SUM(A1:A2)");
    expect(escapeCsvCell(-100, true)).toBe("-100");
    expect(escapeCsvCell('a,"b"', true)).toBe('"a,""b"""');

    const record: AssetViewRecord = {
      id: "AST-2026-0001",
      version: 1,
      assetName: "=cmd|' /C calc'!A0",
      category: "PC",
      subCategory: "LAPTOP_MAC",
      serialNumber: "00123",
      status: "IN_STOCK",
      assignee: "",
      location: "HQ_STORAGE",
      purchasedAt: "2026-04-01",
      purchasePrice: 200000,
      disposedAt: "",
      note: "テスト,備考",
      isDeleted: false,
      createdAt: "2026-04-01T00:00:00Z",
      createdBy: "admin@example.com",
      updatedAt: "2026-04-01T00:00:00Z",
      updatedBy: "admin@example.com",
      categoryLabel: "PC本体",
      subCategoryLabel: "Macノート",
      statusLabel: "在庫",
      locationLabel: "本社倉庫",
    };

    const csv = buildAssetsCsv([record], {
      withBom: true,
      preventFormulaInjection: true,
    });
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("'=cmd|' /C calc'!A0");
    expect(csv).toContain("00123");
    expect(csv).toContain('"テスト,備考"');
  });

  it("isValidIsoCalendarDate が実在しない日付を弾き閏年を許可すること", () => {
    expect(isValidIsoCalendarDate("2026-02-31")).toBe(false);
    expect(isValidIsoCalendarDate("2026-04-31")).toBe(false);
    expect(isValidIsoCalendarDate("2024-02-29")).toBe(true);
    expect(isValidIsoCalendarDate("2026-02-29")).toBe(false);
  });

  it("commitMutationWithRetry が通信 reject をリトライし remainingStartIndex を継続送信すること", async () => {
    const ops = [0, 1, 2].map((i) => ({
      kind: "create" as const,
      clientRowIndex: i,
      input: {
        assetName: `Item ${i}`,
        category: "PC",
        subCategory: "",
        serialNumber: "",
        status: "IN_STOCK" as const,
        assignee: "",
        location: "",
        purchasedAt: "",
        purchasePrice: 0,
        disposedAt: "",
        note: "",
      },
    }));

    let callCount = 0;
    const res = await commitMutationWithRetry(
      { txId: "tx-cont", source: "WEBAPP_BULK", operations: ops },
      undefined,
      async (req) => {
        callCount++;
        if (callCount === 1) {
          throw new Error("Network timeout");
        }
        if (callCount === 2) {
          // 1件だけ確定し残り2件を remainingStartIndex=1 で返す
          return {
            ok: true,
            correlationId: "c1",
            data: {
              txId: req.txId,
              duplicateSkipped: false,
              committedCount: 1,
              remainingStartIndex: 1,
              affectedIds: ["AST-1"],
            },
          };
        }
        return {
          ok: true,
          correlationId: "c2",
          data: {
            txId: req.txId,
            duplicateSkipped: false,
            committedCount: req.operations.length,
            remainingStartIndex: null,
            affectedIds: ["AST-2", "AST-3"],
          },
        };
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.committedCount).toBe(3);
      expect(res.data.affectedIds).toEqual(["AST-1", "AST-2", "AST-3"]);
    }
    expect(callCount).toBe(3);
  });
});
