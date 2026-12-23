import { ASSET_COLUMNS, type AssetViewRecord } from "~/shared/schema";

export interface CsvExportOptions {
  /** Excel 文字化け防止用の UTF-8 BOM を付与する（既定: true） */
  withBom?: boolean;
  /** CSV インジェクション対策として =, +, -, @ 先頭セルをエスケープする（既定: true） */
  preventFormulaInjection?: boolean;
}

const FORMULA_PREFIX_REGEX = /^\s*[=+\-@\t\r]/;

export function escapeCsvCell(
  value: unknown,
  preventFormulaInjection = true,
): string {
  if (value == null) return "";
  let str = String(value);
  // 数値型（負数等）は数式インジェクション対象から除外して数値表現を保持
  if (
    preventFormulaInjection &&
    typeof value !== "number" &&
    FORMULA_PREFIX_REGEX.test(str)
  ) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * AssetViewRecord の配列から RFC 4180 準拠の CSV 文字列を生成する。
 */
export function buildAssetsCsv(
  records: readonly AssetViewRecord[],
  options: CsvExportOptions = {},
): string {
  const { withBom = true, preventFormulaInjection = true } = options;

  const headers = [
    ...ASSET_COLUMNS.map((c) => c.label),
    "大分類名",
    "小分類名",
    "ステータス名",
    "保管場所名",
  ];

  const lines: string[] = [
    headers.map((h) => escapeCsvCell(h, false)).join(","),
  ];

  for (const r of records) {
    const cells = [
      ...ASSET_COLUMNS.map((c) => r[c.key]),
      r.categoryLabel,
      r.subCategoryLabel,
      r.statusLabel,
      r.locationLabel,
    ];
    lines.push(
      cells.map((v) => escapeCsvCell(v, preventFormulaInjection)).join(","),
    );
  }

  const body = lines.join("\r\n");
  return withBom ? `\uFEFF${body}` : body;
}

export function triggerCsvDownload(csvText: string, filename: string): void {
  const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // ブラウザがダウンロードを開始する前に revoke されないよう遅延解放する
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
