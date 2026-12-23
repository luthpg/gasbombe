import { LIMITS } from "~/server/config/sheets";
import {
  type AssetInput,
  type AssetRecord,
  assetInputSchema,
} from "~/shared/schema";
import type {
  MasterItem,
  MutationOperation,
  ValidationIssue,
} from "~/shared/types";

export interface ValidationContext {
  existingById: Map<string, AssetRecord>;
  masters: readonly MasterItem[];
}

/**
 * Layer 1（Zod 再検証）+ Layer 2（DB状態依存検証）を実行する。
 * - 同一バッチ内の recordId 重複防止
 * - 削除済み/未削除の状態遷移チェック
 * - serialNumber の一意性（既存有効レコード + バッチ内重複、restore 含む）
 * - Masters 有効コード・親子カテゴリ整合性（category 空マスタもスキップしない）
 * - version 楽観ロック照合
 * - セル文字数上限ガード
 */
export function validateOperations(
  operations: readonly MutationOperation[],
  ctx: ValidationContext,
): {
  issues: ValidationIssue[];
  parsedInputs: Map<number, AssetInput>;
} {
  const issues: ValidationIssue[] = [];
  const parsedInputs = new Map<number, AssetInput>();

  const activeMastersByType = new Map<string, Map<string, MasterItem>>();
  for (const m of ctx.masters) {
    if (!m.isActive) continue;
    const map =
      activeMastersByType.get(m.masterType) ?? new Map<string, MasterItem>();
    map.set(m.code, m);
    activeMastersByType.set(m.masterType, map);
  }

  // 既存有効レコードのシリアル番号 -> recordId マップ
  const existingSerialOwner = new Map<string, string>();
  for (const record of ctx.existingById.values()) {
    if (!record.isDeleted && record.serialNumber !== "") {
      existingSerialOwner.set(record.serialNumber.toLowerCase(), record.id);
    }
  }

  // バッチ内重複検知用
  const batchSerialRows = new Map<string, number>();
  const batchRecordIds = new Map<string, number>();

  for (let i = 0; i < operations.length; i++) {
    const op = operations[i];
    if (op == null) continue;
    const rowIndex = op.clientRowIndex;

    if (op.kind === "update" || op.kind === "delete" || op.kind === "restore") {
      const prevBatchRow = batchRecordIds.get(op.recordId);
      if (prevBatchRow != null) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: op.recordId,
          field: "id",
          code: "DUPLICATE_RECORD_IN_BATCH",
          message: `同一バッチ内で資産 (${op.recordId}) が重複しています（#${prevBatchRow + 1}）`,
          severity: "error",
        });
        continue;
      }
      batchRecordIds.set(op.recordId, rowIndex);

      const existing = ctx.existingById.get(op.recordId);
      if (existing == null) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: op.recordId,
          field: "id",
          code: "RECORD_NOT_FOUND",
          message: `対象レコード (${op.recordId}) が見つかりません`,
          severity: "error",
        });
        continue;
      }
      if (existing.version !== op.expectedVersion) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: op.recordId,
          field: "version",
          code: "OPTIMISTIC_LOCK_CONFLICT",
          message: `他のユーザーにより更新されています（期待Ver: ${op.expectedVersion} / 最新Ver: ${existing.version}）。再読み込みしてください。`,
          severity: "error",
        });
      }

      if (op.kind === "delete") {
        if (existing.isDeleted) {
          issues.push({
            clientRowIndex: rowIndex,
            recordId: op.recordId,
            field: "isDeleted",
            code: "INVALID_STATE_TRANSITION",
            message: `資産 (${op.recordId}) は既に論理削除されています`,
            severity: "error",
          });
        }
        continue;
      }

      if (op.kind === "restore") {
        if (!existing.isDeleted) {
          issues.push({
            clientRowIndex: rowIndex,
            recordId: op.recordId,
            field: "isDeleted",
            code: "INVALID_STATE_TRANSITION",
            message: `資産 (${op.recordId}) は削除されていないため復元できません`,
            severity: "error",
          });
          continue;
        }
        // restore 時もシリアル番号重複チェックを実施する
        if (existing.serialNumber !== "") {
          const normalizedSerial = existing.serialNumber.toLowerCase();
          const owner = existingSerialOwner.get(normalizedSerial);
          if (owner != null && owner !== existing.id) {
            issues.push({
              clientRowIndex: rowIndex,
              recordId: existing.id,
              field: "serialNumber",
              code: "DUPLICATE_SERIAL_NUMBER",
              message: `復元しようとしているシリアル番号 "${existing.serialNumber}" は既に有効な資産 (${owner}) で登録されています`,
              severity: "error",
            });
          }
          const dupRow = batchSerialRows.get(normalizedSerial);
          if (dupRow != null) {
            issues.push({
              clientRowIndex: rowIndex,
              recordId: existing.id,
              field: "serialNumber",
              code: "DUPLICATE_IN_BATCH",
              message: `シリアル番号 "${existing.serialNumber}" がバッチ内の別行（#${dupRow + 1}）と重複しています`,
              severity: "error",
            });
          } else {
            batchSerialRows.set(normalizedSerial, rowIndex);
          }
        }
        continue;
      }

      if (op.kind === "update" && existing.isDeleted) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: op.recordId,
          field: "isDeleted",
          code: "INVALID_STATE_TRANSITION",
          message: `削除済み資産 (${op.recordId}) は直接更新できません。先に復元してください。`,
          severity: "error",
        });
        continue;
      }
    }

    const parsed = assetInputSchema.safeParse(op.input);
    if (!parsed.success) {
      for (const zIssue of parsed.error.issues) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: op.kind === "update" ? op.recordId : undefined,
          field: zIssue.path.join(".") || "_root",
          code: "SCHEMA_VALIDATION",
          message: zIssue.message,
          severity: "error",
        });
      }
      continue;
    }

    const data = parsed.data;
    parsedInputs.set(i, data);

    // セル文字数上限ガード
    for (const [key, val] of Object.entries(data)) {
      if (typeof val === "string" && val.length > LIMITS.MAX_CELL_CHARS) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: op.kind === "update" ? op.recordId : undefined,
          field: key,
          code: "CELL_CHAR_LIMIT",
          message: `セル文字数上限（${LIMITS.MAX_CELL_CHARS}文字）を超えています`,
          severity: "error",
        });
      }
    }

    // Masters 整合性チェック（有効 category が 0 件の場合もスキップせずエラー化）
    const categoryMap = activeMastersByType.get("category");
    if (categoryMap == null || !categoryMap.has(data.category)) {
      issues.push({
        clientRowIndex: rowIndex,
        recordId: op.kind === "update" ? op.recordId : undefined,
        field: "category",
        code: "INVALID_MASTER_CODE",
        message: `大分類 "${data.category}" は有効なマスタに存在しません`,
        severity: "error",
      });
    }

    if (data.subCategory !== "") {
      const subMap = activeMastersByType.get("sub_category");
      const subItem = subMap?.get(data.subCategory);
      if (subMap == null || subItem == null) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: op.kind === "update" ? op.recordId : undefined,
          field: "subCategory",
          code: "INVALID_MASTER_CODE",
          message: `小分類 "${data.subCategory}" は有効なマスタに存在しません`,
          severity: "error",
        });
      } else if (
        subItem.parentCode !== "" &&
        subItem.parentCode !== data.category
      ) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: op.kind === "update" ? op.recordId : undefined,
          field: "subCategory",
          code: "INVALID_PARENT_CATEGORY",
          message: `小分類 "${data.subCategory}" は大分類 "${data.category}" に属していません`,
          severity: "error",
        });
      }
    }

    if (data.location !== "") {
      const locMap = activeMastersByType.get("location");
      if (locMap == null || !locMap.has(data.location)) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: op.kind === "update" ? op.recordId : undefined,
          field: "location",
          code: "INVALID_MASTER_CODE",
          message: `保管場所 "${data.location}" は有効なマスタに存在しません`,
          severity: "warning",
        });
      }
    }

    // シリアル番号の一意性チェック
    if (data.serialNumber !== "") {
      const normalizedSerial = data.serialNumber.toLowerCase();
      const existingOwner = existingSerialOwner.get(normalizedSerial);
      const selfId = op.kind === "update" ? op.recordId : undefined;
      if (existingOwner != null && existingOwner !== selfId) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: selfId,
          field: "serialNumber",
          code: "DUPLICATE_SERIAL_NUMBER",
          message: `シリアル番号 "${data.serialNumber}" は既に資産 (${existingOwner}) で登録されています`,
          severity: "error",
        });
      }

      const dupRow = batchSerialRows.get(normalizedSerial);
      if (dupRow != null) {
        issues.push({
          clientRowIndex: rowIndex,
          recordId: selfId,
          field: "serialNumber",
          code: "DUPLICATE_IN_BATCH",
          message: `シリアル番号 "${data.serialNumber}" が入力バッチ内の別行（#${dupRow + 1}）と重複しています`,
          severity: "error",
        });
      } else {
        batchSerialRows.set(normalizedSerial, rowIndex);
      }
    }
  }

  return { issues, parsedInputs };
}
