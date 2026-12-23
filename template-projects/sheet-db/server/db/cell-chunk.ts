import { LIMITS } from "~/server/config/sheets";

export interface EncodedAuditChunks {
  chunkIndex: number;
  totalChunks: number;
  beforeJson: string;
  afterJson: string;
  diffJson: string;
}

/**
 * サロゲートペア（絵文字等の UTF-16 2コード単位文字）を境界で分断せずに分割する。
 */
function sliceByChunkSize(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) {
    return [text];
  }
  const safeMax = Math.max(2, maxChars);
  const chunks: string[] = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(offset + safeMax, text.length);
    if (end < text.length) {
      const prevCode = text.charCodeAt(end - 1);
      const nextCode = text.charCodeAt(end);
      // 上位サロゲート(0xD800..0xDBFF) と 下位サロゲート(0xDC00..0xDFFF) の間なら1文字戻す
      if (
        prevCode >= 0xd800 &&
        prevCode <= 0xdbff &&
        nextCode >= 0xdc00 &&
        nextCode <= 0xdfff
      ) {
        end -= 1;
      }
    }
    chunks.push(text.slice(offset, end));
    offset = end;
  }
  return chunks;
}

/**
 * セル文字数上限（50,000文字）を超過する JSON 文字列を複数行へ自動分割する。
 */
export function encodeAuditJsonChunks(
  beforeJson: string,
  afterJson: string,
  diffJson: string,
  maxChars: number = LIMITS.MAX_CELL_CHARS,
): EncodedAuditChunks[] {
  const beforeParts = sliceByChunkSize(beforeJson, maxChars);
  const afterParts = sliceByChunkSize(afterJson, maxChars);
  const diffParts = sliceByChunkSize(diffJson, maxChars);

  const totalChunks = Math.max(
    beforeParts.length,
    afterParts.length,
    diffParts.length,
  );

  const result: EncodedAuditChunks[] = [];
  for (let i = 0; i < totalChunks; i++) {
    result.push({
      chunkIndex: i,
      totalChunks,
      beforeJson: beforeParts[i] ?? "",
      afterJson: afterParts[i] ?? "",
      diffJson: diffParts[i] ?? "",
    });
  }
  return result;
}

export interface RawAuditChunkRow {
  logId: string;
  chunkIndex: number;
  totalChunks: number;
  beforeJson: string;
  afterJson: string;
  diffJson: string;
}

export interface DecodedAuditChunkResult<T> {
  rows: T[];
  incompleteLogIds: string[];
}

/**
 * 分割保存された監査ログ行を logId 単位で順序通り結合し直す。
 * チャンクの重複は先勝ちで排除し、欠落がある logId は警告用に記録する。
 */
export function decodeAuditJsonChunksWithDiagnostics<
  T extends RawAuditChunkRow,
>(rows: readonly T[]): DecodedAuditChunkResult<T> {
  const grouped = new Map<string, Map<number, T>>();
  const order: string[] = [];

  for (const row of rows) {
    let byIndex = grouped.get(row.logId);
    if (byIndex == null) {
      byIndex = new Map<number, T>();
      grouped.set(row.logId, byIndex);
      order.push(row.logId);
    }
    if (!byIndex.has(row.chunkIndex)) {
      byIndex.set(row.chunkIndex, row);
    }
  }

  const merged: T[] = [];
  const incompleteLogIds: string[] = [];

  for (const logId of order) {
    const byIndex = grouped.get(logId);
    if (byIndex == null || byIndex.size === 0) continue;
    const parts = Array.from(byIndex.values()).sort(
      (a, b) => a.chunkIndex - b.chunkIndex,
    );
    const first = parts[0];
    if (first == null) continue;
    const expectedTotal = Math.max(
      ...parts.map((p) => p.totalChunks),
      parts.length,
    );
    const isComplete =
      parts.length === expectedTotal &&
      parts.every((p, idx) => p.chunkIndex === idx);
    if (!isComplete) {
      incompleteLogIds.push(logId);
    }
    merged.push({
      ...first,
      chunkIndex: 0,
      totalChunks: 1,
      beforeJson: isComplete ? parts.map((p) => p.beforeJson).join("") : "",
      afterJson: isComplete ? parts.map((p) => p.afterJson).join("") : "",
      diffJson: isComplete ? parts.map((p) => p.diffJson).join("") : "{}",
    });
  }
  return { rows: merged, incompleteLogIds };
}

/**
 * 分割保存された監査ログ行を logId 単位で順序通り結合し直す。
 */
export function decodeAuditJsonChunks<T extends RawAuditChunkRow>(
  rows: readonly T[],
): T[] {
  return decodeAuditJsonChunksWithDiagnostics(rows).rows;
}
