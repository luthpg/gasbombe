# Sheet-DB アーキテクチャ規約 (sheet-db-architecture)

本ドキュメントは、スプレッドシートを DB とする備品・資産管理台帳テンプレート（`sheet-db`）における設計・データ整合性・運用規約です。

---

## 🚨 Critical Constraints (エージェント遵守事項)

```text
- NEVER reference sheets by hardcoded name (`getSheetByName("Records")`) in application logic — ALWAYS resolve via `resolveSheet(role)` in `server/db/sheet-registry.ts`.
- NEVER hardcode column indices (0, 1, 2...) or row numbers — ALWAYS resolve columns via hidden Row 1 (`Col_*`) and header row via Column A (`Row_header`) in `server/db/sheet-client.ts`.
- NEVER mutate `Records` or `AuditLogs` without `useExclusive()` (`LockService`), `previewMutation` / `commitMutation` flow, and `txId` idempotency check.
- NEVER add `onEdit` triggers to monitor manual sheet edits — protect `Records` / `View_Assets` / `AuditLogs` / `ErrorLogs` with warning-only sheet protection and route edits through the React UI.
- NEVER write raw strings exceeding 45,000 characters into a single cell — ALWAYS encode/decode via `CellChunkCodec` (`server/db/cell-chunk.ts`).
- ALWAYS call `ensureSheetCapacity()` before writing rows/columns and guard against the 10,000,000-cell spreadsheet quota via `quota-guard.ts`.
- ALWAYS keep `shared/schema.ts` as the Single Source of Truth for `Col_*` keys, labels, Zod validation, and `cloneable` flags.
- ALWAYS run `pnpm run generate` (`gasnuki`) after adding or changing exported functions in `server/api/ledger-api.ts`.
```

---

## 1. レイヤー構成と責務

| パス | 責務 |
| :--- | :--- |
| `shared/schema.ts` | フィールド定義（`Col_*` キー、日本語見出し、`cloneable`、Zod スキーマ、クロスフィールド検証）の SSoT |
| `shared/diff.ts` | 変更前後レコードのフィールド差分計算（`computeRecordDiff`） |
| `shared/types.ts` | API 入出力・トランザクション・監査ログ・シート診断・クォータ状態の型定義 |
| `server/db/sheet-registry.ts` | `DocumentProperties` の `sheetId` → `getSheetById` → 非表示 A1 マーカー（`__SHEET_ROLE__:<role>`）の 3 段階シート解決と再バインド |
| `server/db/sheet-client.ts` | 非表示 1 行目（`Col_*`）＋ A 列（`Row_header`）による動的テーブル読み書き |
| `server/db/cell-chunk.ts` | 45,000 文字上限に備えた JSON チャンク分割・復元（`CellChunkCodec`） |
| `server/db/quota-guard.ts` | 空行列の自動拡張（`ensureSheetCapacity`）、1,000 万セル使用率計算、末尾空白トリム（`trimEmptyEdges`） |
| `server/db/setup.ts` | 初期 5 シート構築、`View_Assets` 参照結合数式、警告保護、マスタ連動入力規則、`IMPORTRANGE` 数式生成 |
| `server/db/transaction.ts` | Dry-Run Diff 生成（`previewMutation`）、排他制御・冪等性・4 分マージン・補償ロールバック付き確定（`commitMutation`） |
| `server/validation/server-validator.ts` | Layer 2 検証（シリアル番号重複、マスタ整合、楽観ロック `version`、セル文字数） |
| `server/log/audit-logger.ts` | 変更前後スナップショット監査ログ、履歴取得、1 クリック Revert 操作生成、アーカイブ |
| `server/api/ledger-api.ts` | `gasnuki` がスキャンする公開サーバー関数 14 本（`gasnuki.config.ts` の `srcDir: "server/api"`） |
| `src/pages/` | `_root`, `index`（台帳一覧・検索・編集・CSV 出力）, `bulk`（一括登録・引用・TSV 貼付）, `history`（監査ログ・Revert）, `settings`（シート診断・再バインド・`IMPORTRANGE`・クォータ） |

---

## 2. 書き込みフロー（Dry-Run → Diff → Commit）

1. **Layer 1 検証（Client + Shared）**: `shared/schema.ts` の Zod スキーマとクロスフィールド検証で即時チェック。
2. **Dry-Run (`previewMutation`)**: サーバー側で Layer 2 検証（シリアル重複・マスタ存在・楽観ロック `version`・文字数）と `computeRecordDiff` を実行し、書き込み直前の Diff を UI（`DiffPreviewModal`）に表示。
3. **確定コミット (`commitMutation`)**: `LockService`（`useExclusive`）で排他制御し、`txId` で二重送信を防止。事前スナップショットを確保した上で `Records` → `AuditLogs` へ書き込み、途中失敗時は `Records` を補償ロールバックして `ErrorLogs` に記録。

---

## 3. シート構成と事後変更耐性

- **正本 (`Records`) / マスタ (`Masters`) / 参照ビュー (`View_Assets`) / 監査ログ (`AuditLogs`) / エラーログ (`ErrorLogs`)** の 5 シート構成。
- 一覧表示は数式結合済みの `View_Assets` から 1 通信で取得し、書き込みは `Records` のみに行う軽量 CQRS を採用。
- シート名変更・列順変更・ヘッダー文言変更・行挿入が起きても `sheetId`＋A1 マーカー＋`Col_*`＋`Row_header` で自動追従し、万一シート差し替えが必要になった場合は `/settings` 画面から `rebindSheetRole` で再紐付け可能。
