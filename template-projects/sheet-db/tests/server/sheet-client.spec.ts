import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, it } from "vitest";
import {
  makeSheetRoleMarker,
  PROPERTY_KEYS,
  ROW_HEADER_ANCHOR,
} from "~/server/config/sheets";
import {
  decodeAuditJsonChunks,
  decodeAuditJsonChunksWithDiagnostics,
  encodeAuditJsonChunks,
} from "~/server/db/cell-chunk";
import {
  ensureSheetCapacity,
  getCellQuotaStatus,
  trimEmptyEdges,
} from "~/server/db/quota-guard";
import { parseAssetRow } from "~/server/db/record-repository";
import { setupSheetsUnlocked } from "~/server/db/setup";
import {
  appendRowsBatched,
  columnToLetter,
  readTableValues,
  resolveTableLayout,
  sanitizeSheetCellValue,
} from "~/server/db/sheet-client";
import {
  diagnoseSheets,
  rebindSheetRole,
  resolveSheet,
} from "~/server/db/sheet-registry";
import { extractSpreadsheetId } from "~/server/lib/proxy-spreadsheet";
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
    // スタンドアロン GAS 前提：ScriptProperties のみモック
    mockChain("PropertiesService.getScriptProperties", () => mockProps);
  });

  it("columnToLetter が 26 列超（AA, AB...）を正しく変換すること", () => {
    expect(columnToLetter(1)).toBe("A");
    expect(columnToLetter(26)).toBe("Z");
    expect(columnToLetter(27)).toBe("AA");
    expect(columnToLetter(52)).toBe("AZ");
    expect(columnToLetter(53)).toBe("BA");
  });

  it("extractSpreadsheetId が ID と URL の両方から正規化できること", () => {
    expect(extractSpreadsheetId("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs")).toBe(
      "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs",
    );
    expect(
      extractSpreadsheetId(
        "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs/edit#gid=0",
      ),
    ).toBe("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs");
    expect(() => extractSpreadsheetId("short")).toThrow(
      /有効なスプレッドシート/,
    );
  });

  it("DB シート書き込みで書式 '@' を強制し、0始まり値と数式インジェクションを安全に往復できること", () => {
    const fake = createFakeSpreadsheet();
    const rec = fake.addSheet("Records", [
      [
        makeSheetRoleMarker("records"),
        "Col_id",
        "Col_serialNumber",
        "Col_name",
      ],
      [ROW_HEADER_ANCHOR, "ID", "S/N", "名称"],
    ]);

    expect(sanitizeSheetCellValue("00123")).toBe("00123");
    expect(sanitizeSheetCellValue("=IMPORTRANGE('x','A:Z')")).toBe(
      "'=IMPORTRANGE('x','A:Z')",
    );
    expect(sanitizeSheetCellValue("  +1+1")).toBe("'  +1+1");

    appendRowsBatched(rec.sheet, [
      ["", "AST-2026-0001", "00123", "=IMPORTRANGE('other','Sheet1!A:Z')"],
    ]);

    // 書式 "@" が書き込み範囲に設定されたことを確認
    expect(Array.from(rec.numberFormats.values())).toContain("@");

    // 読み込み直後にも書式 "@" が強制リセットされること（View_Assets では false で除外）
    rec.numberFormats.clear();
    const { values } = readTableValues(rec.sheet, { enforcePlainText: true });
    expect(values[2]?.[2]).toBe("00123");
    expect(values[2]?.[3]).toBe("=IMPORTRANGE('other','Sheet1!A:Z')");
    expect(Array.from(rec.numberFormats.values())).toContain("@");

    rec.numberFormats.clear();
    readTableValues(rec.sheet, { enforcePlainText: false });
    expect(rec.numberFormats.size).toBe(0);
  });

  it("列順が入れ替わり日本語ヘッダーが変わっても Col_* と Row_header で解決でき、欠落・重複時は fail-closed 停止すること", () => {
    const values = [
      ["__SHEET_ROLE__:records", "Col_assetName", "Col_id", "Col_status"],
      ["", "メモ行"],
      [ROW_HEADER_ANCHOR, "備品タイトル(変更後)", "管理No", "状態"],
      ["", "ThinkPad", "AST-2026-0001", "IN_STOCK"],
    ];
    const layout = resolveTableLayout(values, {
      requiredColKeys: ["Col_id", "Col_assetName"],
    });
    expect(layout.headerRowIndex).toBe(2);
    expect(layout.colKeyToIndex.get("Col_id")).toBe(2);
    expect(layout.colKeyToIndex.get("Col_assetName")).toBe(1);

    expect(() =>
      resolveTableLayout([["__SHEET_ROLE__:records", "Col_id", "Col_id"]]),
    ).toThrow(/重複した列キー/);

    expect(() =>
      resolveTableLayout([["__SHEET_ROLE__:records", "Col_assetName"]], {
        requiredColKeys: ["Col_id"],
      }),
    ).toThrow(/必須の列キーが不足/);
  });

  it("SheetRegistry: シート名変更・自動修復・AMBIGUOUS 停止・rebind の重複拒否と旧マーカー清掃", () => {
    const fake = createFakeSpreadsheet();
    const rec = fake.addSheet(
      "Records",
      [[makeSheetRoleMarker("records"), "Col_id", "Col_version"]],
      101,
    );

    const resolved1 = resolveSheet("records", fake.spreadsheet);
    expect(resolved1.getSheetId()).toBe(101);

    rec.sheet.setName("2026年度資産台帳");
    expect(resolveSheet("records", fake.spreadsheet).getName()).toBe(
      "2026年度資産台帳",
    );

    const copy = fake.addSheet(
      "Records_Copy",
      [[makeSheetRoleMarker("records"), "Col_id", "Col_version"]],
      202,
    );
    propBag = {};
    expect(() => resolveSheet("records", fake.spreadsheet)).toThrow(
      /複数見つかりました/,
    );

    const diag = diagnoseSheets(fake.spreadsheet);
    expect(diag.find((d) => d.role === "records")?.status).toBe("AMBIGUOUS");

    // 必須列を持たない既存シートへの再バインドは拒否
    fake.addSheet("RandomSheet", [["タイトル", "メモ"]], 303);
    expect(() => rebindSheetRole("records", 303, fake.spreadsheet)).toThrow(
      /必須列/,
    );

    // 正常再バインド時に旧シートの A1 マーカーが清掃されること
    rebindSheetRole("records", 202, fake.spreadsheet);
    expect(resolveSheet("records", fake.spreadsheet).getSheetId()).toBe(202);
    expect(rec.sheet.getRange(1, 1).getValue()).toBe("");
    expect(copy.sheet.getRange(1, 1).getValue()).toBe(
      makeSheetRoleMarker("records"),
    );

    // 他ロールに割り当て済みのシートへの重複再バインドは拒否
    expect(() => rebindSheetRole("masters", 202, fake.spreadsheet)).toThrow(
      /既に別ロール/,
    );
  });

  it("CellChunkCodec: 絵文字（サロゲートペア）を分断せず分割し、欠落チャンクを検知すること", () => {
    const emojiText = `${"A".repeat(4)}😀${"B".repeat(5)}`;
    const chunks = encodeAuditJsonChunks(emojiText, '{"ok":true}', "{}", 5);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const c of chunks) {
      // 孤立サロゲートが存在しないこと
      expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(c.beforeJson)).toBe(
        false,
      );
      expect(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(c.beforeJson)).toBe(
        false,
      );
    }

    const decoded = decodeAuditJsonChunks(
      chunks.map((c) => ({ logId: "log-1", ...c })),
    );
    expect(decoded).toHaveLength(1);
    expect(decoded[0]?.beforeJson).toBe(emojiText);
    expect(decoded[0]?.afterJson).toBe('{"ok":true}');

    // 途中チャンク欠落の検知
    const incomplete = decodeAuditJsonChunksWithDiagnostics([
      {
        logId: "log-miss",
        chunkIndex: 0,
        totalChunks: 2,
        beforeJson: "{",
        afterJson: "",
        diffJson: "{}",
      },
    ]);
    expect(incomplete.incompleteLogIds).toEqual(["log-miss"]);
    expect(incomplete.rows[0]?.beforeJson).toBe("");
  });

  it("ensureSheetCapacity / trimEmptyEdges は管理対象 DB シートのみを対象とし View_Assets・任意シートを削らないこと", () => {
    const fake = createFakeSpreadsheet();
    const rec = fake.addSheet(
      "Records",
      [[makeSheetRoleMarker("records"), "Col_id"]],
      1,
      20,
      2,
    );
    const view = fake.addSheet(
      "View_Assets",
      [[makeSheetRoleMarker("view_assets"), "Col_id"]],
      2,
      50,
      5,
    );
    const userSheet = fake.addSheet("メモ用シート", [["memo"]], 3, 100, 10);

    ensureSheetCapacity(rec.sheet, 25, 6, 10);
    expect(rec.sheet.getMaxRows()).toBe(35);
    expect(rec.sheet.getMaxColumns()).toBe(6);

    const statusBefore = getCellQuotaStatus(fake.spreadsheet);
    expect(statusBefore.level).toBe("OK");

    const reclaimed = trimEmptyEdges(fake.spreadsheet, 5);
    expect(reclaimed).toBeGreaterThan(0);
    expect(rec.sheet.getMaxRows()).toBe(7);
    // View_Assets とユーザー追加シートは削られないこと
    expect(view.sheet.getMaxRows()).toBe(50);
    expect(userSheet.sheet.getMaxRows()).toBe(100);
  });

  it("trimEmptyEdges は SHEET_ID_MAP が別ロール/ビューを指す場合に誤トリムせずフォールバック走査で正しい管理シートをトリムすること", () => {
    const fake = createFakeSpreadsheet();
    const view = fake.addSheet(
      "View_Assets",
      [[makeSheetRoleMarker("view_assets"), "Col_id"]],
      201,
      50,
      5,
    );
    const errorLogs = fake.addSheet(
      "ErrorLogs",
      [[makeSheetRoleMarker("error_logs"), "Col_timestamp"]],
      202,
      50,
      5,
    );
    propBag[PROPERTY_KEYS.SHEET_ID_MAP] = JSON.stringify({
      error_logs: 201,
    });

    const reclaimed = trimEmptyEdges(fake.spreadsheet, 5);
    expect(reclaimed).toBeGreaterThan(0);
    // 誤紐づけされた View_Assets はトリムされず、本来の ErrorLogs がトリムされること
    expect(view.sheet.getMaxRows()).toBe(50);
    expect(errorLogs.sheet.getMaxRows()).toBe(7);
  });

  it("fakeSheet の setFormulas で空文字を書き込むと formulas マップからも削除されること", () => {
    const fake = createFakeSpreadsheet();
    const s = fake.addSheet("Test", [["", ""]], 301);
    s.sheet.getRange(1, 1).setFormula("=42");
    expect(s.formulas.get("1:1")).toBe("=42");
    s.sheet.getRange(1, 1, 1, 1).setFormulas([[""]]);
    expect(s.formulas.has("1:1")).toBe(false);
    expect(s.sheet.getRange(1, 1).getValue()).toBe("");
  });

  it("View_Assets の ARRAYFORMULA に空行ガードが付与され、parseAssetRow は id='0' のゴースト行を除外すること", () => {
    const fake = createFakeSpreadsheet();
    setupSheetsUnlocked(fake.spreadsheet);

    const viewHandle = Array.from(fake.sheets.values()).find(
      (s) => s.name === "View_Assets",
    );
    expect(viewHandle).toBeDefined();
    const idFormula = viewHandle?.formulas.get("3:2") ?? "";
    expect(idFormula).toContain('ARRAYFORMULA(IF(\'Records\'!B3:B="","",');

    const layout = resolveTableLayout([
      [makeSheetRoleMarker("records"), "Col_id", "Col_assetName"],
      [ROW_HEADER_ANCHOR, "ID", "名称"],
    ]);
    expect(parseAssetRow(["", "0", "0"], layout)).toBeNull();
    expect(parseAssetRow(["", 0, 0], layout)).toBeNull();
    expect(parseAssetRow(["", "AST-2026-0001", "MacBook"], layout)?.id).toBe(
      "AST-2026-0001",
    );
  });
});
