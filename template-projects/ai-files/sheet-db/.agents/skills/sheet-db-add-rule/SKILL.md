---
name: sheet-db-add-rule
description: Add a new client/server validation rule (Zod cross-field rule or server DB rule) to sheet-db with unit tests.
---

# sheet-db-add-rule — バリデーションルール追加手順

`sheet-db` の 2 層バリデーション（Layer 1: Shared Zod / Layer 2: Server DB）に新しい業務ルールを追加する手順です。

## ルール配置の判断基準

- **Layer 1（`shared/schema.ts`）**: 入力レコード単体またはフィールド間の整合性で完結するルール（例: ステータスが `IN_USE` のときは利用者必須、`DISPOSED` のときは廃棄日必須など）。クライアント即時表示とサーバー二重チェックの両方で自動実行されます。
- **Layer 2（`server/validation/server-validator.ts`）**: 他レコードとの重複チェック、状態遷移、マスタ実在チェック、楽観ロック（`version`）、セル文字数・クォータなど、スプレッドシートの現在状態が必要なルール。

## 手順

1. **Layer 1 の場合**
   - `shared/schema.ts` の `assetInputSchema.superRefine(...)` に条件を追加し、`ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...], message: "..." })` で日本語エラーメッセージを返す。
   - `tests/shared/schema.spec.ts` に正常系・異常系テストを追加する。
2. **Layer 2 の場合**
   - `server/validation/server-validator.ts` の `validateOperations()` に検証ロジックを追加し、`ValidationIssue`（`clientRowIndex`, `field`, `code`, `message`, `severity`）を `issues` 配列へ追加する。
   - Dry-Run（`previewMutation`）と確定コミット（`commitMutation`）の双方が `validateOperations()` を経由するため、自動で両方に適用される。
   - `tests/server/transaction.spec.ts` に検証テストを追加する。
3. **検証**
   - `pnpm run check && pnpm run test && pnpm run build` を実行してエラーがないことを確認する。
