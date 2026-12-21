import {
  ASSET_COLUMNS,
  ASSET_STATUS_LABELS,
  ASSET_STATUS_VALUES,
  type AssetInput,
  type AssetStatus,
  createEmptyAssetInput,
} from "~/shared/schema";

export type InputFieldKey = keyof AssetInput;

export interface ParsedClipboardTable {
  headers: string[];
  hasDetectedHeader: boolean;
  columnMapping: (InputFieldKey | null)[];
  rows: string[][];
}

export interface MapRowsResult {
  inputs: AssetInput[];
  warnings: string[];
}

const INPUT_COLUMNS = ASSET_COLUMNS.filter((c) => !c.system);

const STATUS_LABEL_TO_CODE = new Map<string, AssetStatus>(
  ASSET_STATUS_VALUES.map((code) => [ASSET_STATUS_LABELS[code], code]),
);

/**
 * RFC 4180 準拠の TSV パーサー。
 * Excel / Google スプレッドシートからコピーされた「ダブルクォート内の改行・タブ」を正しく扱う。
 */
export function parseTsvMatrix(text: string): string[][] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"' && currentCell === "") {
      inQuotes = true;
    } else if (ch === "\t") {
      currentRow.push(currentCell);
      currentCell = "";
    } else if (ch === "\n") {
      currentRow.push(currentCell);
      if (currentRow.some((cell) => cell.trim() !== "")) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell);
  if (currentRow.some((cell) => cell.trim() !== "")) {
    rows.push(currentRow);
  }

  return rows;
}

function matchHeaderToField(header: string): InputFieldKey | null {
  const normalized = header.trim().toLowerCase();
  if (normalized === "") return null;

  for (const col of INPUT_COLUMNS) {
    if (
      normalized === col.key.toLowerCase() ||
      normalized === col.colKey.toLowerCase() ||
      normalized === col.label.toLowerCase()
    ) {
      return col.key as InputFieldKey;
    }
  }
  return null;
}

/**
 * クリップボードの表テキストを解析し、1行目のヘッダー自動判定と列マッピング候補を返す。
 */
export function parseClipboardTable(text: string): ParsedClipboardTable {
  const matrix = parseTsvMatrix(text);
  if (matrix.length === 0) {
    return {
      headers: [],
      hasDetectedHeader: false,
      columnMapping: [],
      rows: [],
    };
  }

  const firstRow = matrix[0] ?? [];
  const detectedMapping = firstRow.map(matchHeaderToField);
  const matchedCount = detectedMapping.filter((m) => m != null).length;
  const hasDetectedHeader =
    matchedCount >= 2 || (firstRow.length === 1 && matchedCount === 1);

  if (hasDetectedHeader) {
    return {
      headers: firstRow,
      hasDetectedHeader: true,
      columnMapping: detectedMapping,
      rows: matrix.slice(1),
    };
  }

  const defaultOrder = INPUT_COLUMNS.map((c) => c.key as InputFieldKey);
  const fallbackMapping = firstRow.map((_, idx) => defaultOrder[idx] ?? null);
  return {
    headers: firstRow.map((_, idx) => `列 ${idx + 1}`),
    hasDetectedHeader: false,
    columnMapping: fallbackMapping,
    rows: matrix,
  };
}

/**
 * パース済み行と列マッピングから AssetInput 配列＋変換警告一覧へ変換する。
 * 日本語ステータス名（「在庫」「貸出中」等）の逆引きにも対応する。
 */
export function mapRowsToAssetInputsWithWarnings(
  rows: readonly string[][],
  columnMapping: readonly (InputFieldKey | null)[],
): MapRowsResult {
  const warnings: string[] = [];
  const inputs = rows.map((row, rowIdx) => {
    const item = createEmptyAssetInput();
    for (let c = 0; c < columnMapping.length; c++) {
      const field = columnMapping[c];
      if (field == null) continue;
      const raw = (row[c] ?? "").trim();

      if (field === "purchasePrice") {
        const cleaned = raw.replace(/[,¥￥円\s]/g, "");
        if (cleaned === "") {
          item.purchasePrice = 0;
        } else {
          const parsedNum = Number(cleaned);
          if (!Number.isFinite(parsedNum) || parsedNum < 0) {
            item.purchasePrice = 0;
            warnings.push(
              `行 ${rowIdx + 1}: 購入金額 "${raw}" を数値解釈できなかったため 0 に設定しました`,
            );
          } else {
            item.purchasePrice = Math.trunc(parsedNum);
          }
        }
      } else if (field === "status") {
        if (raw === "") continue;
        const upper = raw.toUpperCase();
        const byLabel = STATUS_LABEL_TO_CODE.get(raw);
        if ((ASSET_STATUS_VALUES as readonly string[]).includes(upper)) {
          item.status = upper as AssetStatus;
        } else if (byLabel != null) {
          item.status = byLabel;
        } else {
          warnings.push(
            `行 ${rowIdx + 1}: ステータス "${raw}" を認識できなかったため「在庫 (IN_STOCK)」に設定しました`,
          );
        }
      } else {
        item[field] = raw;
      }
    }
    return item;
  });

  return { inputs, warnings };
}

/**
 * パース済み行と列マッピングから AssetInput 配列へ変換する。
 */
export function mapRowsToAssetInputs(
  rows: readonly string[][],
  columnMapping: readonly (InputFieldKey | null)[],
): AssetInput[] {
  return mapRowsToAssetInputsWithWarnings(rows, columnMapping).inputs;
}
