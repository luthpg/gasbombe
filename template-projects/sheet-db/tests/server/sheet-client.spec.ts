import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { makeSheetRoleMarker, ROW_HEADER_ANCHOR } from "~/server/config/sheets";
import {
  decodeAuditJsonChunks,
  encodeAuditJsonChunks,
} from "~/server/db/cell-chunk";
import {
  ensureSheetCapacity,
  getCellQuotaStatus,
  trimEmptyEdges,
} from "~/server/db/quota-guard";
import { resolveTableLayout } from "~/server/db/sheet-client";
import {
  diagnoseSheets,
  rebindSheetRole,
  resolveSheet,
} from "~/server/db/sheet-registry";
import { createFakeSpreadsheet } from "~/tests/helpers/fakeSheet";

describe("sheet-client / sheet-registry / cell-chunk / quota-guard", () => {
  let propBag: Record<string, string>;

  beforeEach(() => {
    propBag = {};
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
    mockChain("PropertiesService.getDocumentProperties", () => mockProps);
    mockChain("PropertiesService.getScriptProperties", () => mockProps);
  });

  it("列順が入れ替わり日本語ヘッダーが変わっても Col_* と Row_header で解決できること", () => {
    const values = [
      ["__SHEET_ROLE__:records", "Col_assetName", "Col_id", "Col_status"],
      ["", "メモ行"],
      [ROW_HEADER_ANCHOR, "備品タイトル(変更後)", "管理No", "状態"],
      ["", "ThinkPad", "AST-2026-0001", "IN_STOCK"],
    ];
    const layout = resolveTableLayout(values);
    expect(layout.headerRowIndex).toBe(2);
    expect(layout.colKeyToIndex.get("Col_id")).toBe(2);
    expect(layout.colKeyToIndex.get("Col_assetName")).toBe(1);
  });

  it("SheetRegistry: シート名変更に耐え、sheetId 消失時は A1 マーカーで自動修復し、重複時は AMBIGUOUS で停止すること", () => {
    const fake = createFakeSpreadsheet();
    const rec = fake.addSheet(
      "Records",
      [[makeSheetRoleMarker("records"), "Col_id"]],
      101,
    );

    const resolved1 = resolveSheet("records", fake.spreadsheet);
    expect(resolved1.getSheetId()).toBe(101);

    rec.sheet.setName("2026年度資産台帳");
    expect(resolveSheet("records", fake.spreadsheet).getName()).toBe(
      "2026年度資産台帳",
    );

    fake.addSheet(
      "Records_Copy",
      [[makeSheetRoleMarker("records"), "Col_id"]],
      202,
    );
    propBag = {};
    expect(() => resolveSheet("records", fake.spreadsheet)).toThrow(
      /複数見つかりました/,
    );

    const diag = diagnoseSheets(fake.spreadsheet);
    expect(diag.find((d) => d.role === "records")?.status).toBe("AMBIGUOUS");

    rebindSheetRole("records", 202, fake.spreadsheet);
    expect(resolveSheet("records", fake.spreadsheet).getSheetId()).toBe(202);
  });

  it("CellChunkCodec: 45,000文字超過 JSON を分割し、読み込み時に元通り結合すること", () => {
    const huge = "A".repeat(120);
    const chunks = encodeAuditJsonChunks(huge, '{"ok":true}', "{}", 50);
    expect(chunks.length).toBe(3);

    const decoded = decodeAuditJsonChunks(
      chunks.map((c) => ({ logId: "log-1", ...c })),
    );
    expect(decoded).toHaveLength(1);
    expect(decoded[0]?.beforeJson).toBe(huge);
    expect(decoded[0]?.afterJson).toBe('{"ok":true}');
  });

  it("ensureSheetCapacity / trimEmptyEdges / getCellQuotaStatus が行列数を制御すること", () => {
    const fake = createFakeSpreadsheet();
    const handle = fake.addSheet("Records", [["a", "b"]], 1, 5, 2);

    ensureSheetCapacity(handle.sheet, 20, 6, 10);
    expect(handle.sheet.getMaxRows()).toBe(30);
    expect(handle.sheet.getMaxColumns()).toBe(6);

    const statusBefore = getCellQuotaStatus(fake.spreadsheet);
    expect(statusBefore.totalCells).toBe(180);
    expect(statusBefore.level).toBe("OK");

    const reclaimed = trimEmptyEdges(fake.spreadsheet, 5);
    expect(reclaimed).toBeGreaterThan(0);
    expect(handle.sheet.getMaxRows()).toBe(7);
  });
});
