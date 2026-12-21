import { LIMITS } from "~/server/config/sheets";

export interface EncodedAuditChunks {
  chunkIndex: number;
  totalChunks: number;
  beforeJson: string;
  afterJson: string;
  diffJson: string;
}

function sliceByChunkSize(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) {
    return [text];
  }
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += maxChars) {
    chunks.push(text.slice(i, i + maxChars));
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

/**
 * 分割保存された監査ログ行を logId 単位で順序通り結合し直す。
 */
export function decodeAuditJsonChunks<T extends RawAuditChunkRow>(
  rows: readonly T[],
): T[] {
  const grouped = new Map<string, T[]>();
  const order: string[] = [];

  for (const row of rows) {
    const existing = grouped.get(row.logId);
    if (existing != null) {
      existing.push(row);
    } else {
      grouped.set(row.logId, [row]);
      order.push(row.logId);
    }
  }

  const merged: T[] = [];
  for (const logId of order) {
    const parts = grouped.get(logId) ?? [];
    parts.sort((a, b) => a.chunkIndex - b.chunkIndex);
    const first = parts[0];
    if (first == null) continue;
    merged.push({
      ...first,
      chunkIndex: 0,
      totalChunks: 1,
      beforeJson: parts.map((p) => p.beforeJson).join(""),
      afterJson: parts.map((p) => p.afterJson).join(""),
      diffJson: parts.map((p) => p.diffJson).join(""),
    });
  }
  return merged;
}
