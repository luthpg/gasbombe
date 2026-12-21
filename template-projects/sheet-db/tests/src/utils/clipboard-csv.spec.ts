import { describe, expect, it } from "vitest";
import {
  mapRowsToAssetInputs,
  parseClipboardTable,
  parseTsvMatrix,
} from "@/utils/clipboard-table";
import { buildAssetsCsv, escapeCsvCell } from "@/utils/csv-export";
import type { AssetViewRecord } from "~/shared/schema";

describe("clipboard-table & csv-export", () => {
  it("セル内改行を含む TSV クリップボード表を正確にパースしヘッダー自動認識できること", () => {
    const tsv = [
      "資産名\t大分類\tシリアル番号\t購入金額\t備考",
      'MacBook Pro\tPC\tSN001\t"298,000"\t"1行目\n2行目"',
      "Dell 27\tDISPLAY\tSN002\t¥78,000\t予備機",
    ].join("\r\n");

    const matrix = parseTsvMatrix(tsv);
    expect(matrix).toHaveLength(3);
    expect(matrix[1]?.[4]).toBe("1行目\n2行目");

    const parsed = parseClipboardTable(tsv);
    expect(parsed.hasDetectedHeader).toBe(true);
    expect(parsed.rows).toHaveLength(2);

    const mapped = mapRowsToAssetInputs(parsed.rows, parsed.columnMapping);
    expect(mapped[0]?.assetName).toBe("MacBook Pro");
    expect(mapped[0]?.purchasePrice).toBe(298000);
    expect(mapped[0]?.note).toBe("1行目\n2行目");
    expect(mapped[1]?.purchasePrice).toBe(78000);
  });

  it("CSV エクスポートが BOM 付与と数式インジェクション対策を行うこと", () => {
    expect(escapeCsvCell("=SUM(A1:A2)", true)).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('a,"b"', true)).toBe('"a,""b"""');

    const record: AssetViewRecord = {
      id: "AST-2026-0001",
      version: 1,
      assetName: "=cmd|' /C calc'!A0",
      category: "PC",
      subCategory: "LAPTOP_MAC",
      serialNumber: "SN001",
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
    expect(csv).toContain('"テスト,備考"');
  });
});
