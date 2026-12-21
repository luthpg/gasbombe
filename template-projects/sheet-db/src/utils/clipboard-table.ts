import {
  ASSET_COLUMNS,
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

const INPUT_COLUMNS = ASSET_COLUMNS.filter((c) => !c.system);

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
 * パース済み行と列マッピングから AssetInput 配列へ変換する。
 */
export function mapRowsToAssetInputs(
  rows: readonly string[][],
  columnMapping: readonly (InputFieldKey | null)[],
): AssetInput[] {
  return rows.map((row) => {
    const item = createEmptyAssetInput();
    for (let c = 0; c < columnMapping.length; c++) {
      const field = columnMapping[c];
      if (field == null) continue;
      const raw = (row[c] ?? "").trim();

      if (field === "purchasePrice") {
        const cleaned = raw.replace(/[,¥￥円\s]/g, "");
        item.purchasePrice = cleaned === "" ? 0 : Number(cleaned) || 0;
      } else if (field === "status") {
        const upper = raw.toUpperCase();
        if ((ASSET_STATUS_VALUES as readonly string[]).includes(upper)) {
          item.status = upper as AssetStatus;
        }
      } else {
        item[field] = raw;
      }
    }
    return item;
  });
}
