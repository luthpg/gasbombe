# Sheet-DB アーキテクチャ規約 (sheet-db-architecture)

本ドキュメントは、スプレッドシートを DB とする **スタンドアロン GAS Web アプリ型** 備品・資産管理台帳テンプレート（`sheet-db`）における設計・データ整合性・運用規約です。

---

## 🚨 Critical Constraints (エージェント遵守事項)

```text
- NEVER use container-bound APIs (`getActiveSpreadsheet()`, `getDocumentProperties()`, `getDocumentLock()`, `getDocumentCache()`, `getUi()`) — ALWAYS use `getTargetSpreadsheetOrThrow()` (`ScriptProperties` + `openById`) and Script-scoped Lock/Properties/Cache.
- NEVER reference sheets by hardcoded name (`getSheetByName("Records")`) in application logic — ALWAYS resolve via `resolveSheet(role)` in `server/db/sheet-registry.ts`.
- NEVER hardcode column indices (0, 1, 2...) or row numbers — ALWAYS resolve columns via hidden Row 1 (`Col_*`) and header row via Column A (`Row_header`) in `server/db/sheet-client.ts`.
- NEVER mutate `Records` or `AuditLogs` without `runExclusive()` (`ScriptLock`), `previewMutation` / `commitMutation` flow, and `txId` idempotency check.
- NEVER use `sheet.appendRow()` on DB sheets — ALWAYS write via `appendRowsBatched` / `updateRowsBatched` so `setNumberFormat("@")` and `sanitizeSheetCellValue()` are applied.
- NEVER add `onEdit` triggers to monitor manual sheet edits — protect `Records` / `View_Assets` / `AuditLogs` / `ErrorLogs` with warning-only sheet protection and route edits through the React Web App UI.
- NEVER write raw strings exceeding 45,000 characters into a single cell — ALWAYS encode/decode via `encodeAuditJsonChunks` / `decodeAuditJsonChunks` (`server/db/cell-chunk.ts`).
- ALWAYS call `ensureSheetCapacity()` before writing rows/columns and guard against the 10,000,000-cell spreadsheet quota via `quota-guard.ts`.
- ALWAYS keep `shared/schema.ts` as the Single Source of Truth for `Col_*` keys, labels, Zod validation, and `cloneable` flags.
- ALWAYS run `pnpm run generate` (`gasnuki`) after adding or changing exported functions in `server/api/ledger-api.ts`.
```

---

## 1. レイヤー構成と責務

| パス                                    | 責務                                                                                                                                                                                                                                          |
| :-------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared/schema.ts`                      | フィールド定義（`Col_*` キー、日本語見出し、`cloneable`、Zod スキーマ `assetInputSchema`・`mutationOperationSchema`・`commitMutationRequestSchema`、`pickAssetInput` / `cloneAssetInput` / `cloneAssetRecord`）の SSoT                        |
| `shared/diff.ts`                        | 変更前後レコードのフィールド差分計算（`computeRecordDiff`）および Revert 操作生成（`buildRevertOperation`）                                                                                                                                   |
| `shared/types.ts`                       | API 入出力・トランザクション・監査ログ・シート診断・クォータ状態の型定義                                                                                                                                                                      |
| `server/lib/proxy-spreadsheet.ts`       | `ScriptProperties`（`SHEET_DB_SPREADSHEET_ID`）+ `SpreadsheetApp.openById` 接続解決                                                                                                                                                           |
| `server/lib/proxy-properties.ts`        | `Script` / `User` スコープの Proxy キャッシュ付きプロパティストア                                                                                                                                                                             |
| `server/lib/lock.ts`                    | `LockService.getScriptLock()` 排他ラッパー（`runExclusive`）                                                                                                                                                                                  |
| `server/db/sheet-registry.ts`           | `ScriptProperties` の `sheetId` → `getSheetById` → 非表示 A1 マーカー（`__SHEET_ROLE__:<role>`）の 3 段階シート解決と検証付き再バインド                                                                                                       |
| `server/db/sheet-client.ts`             | 非表示 1 行目（`Col_*`）＋ A 列（`Row_header`）の動的テーブル読み書き、全セル書式 `"@"` 強制、`sanitizeSheetCellValue`、`columnToLetter`                                                                                                      |
| `server/db/cell-chunk.ts`               | 45,000 文字上限に備えたサロゲートペア安全な JSON チャンク分割・復元（`encodeAuditJsonChunks` / `decodeAuditJsonChunks`）                                                                                                                      |
| `server/db/quota-guard.ts`              | 空行列の自動拡張（`ensureSheetCapacity`）、1,000 万セル使用率計算、純増セル見積もり、管理対象 4 シート限定の末尾空白トリム（`trimEmptyEdges`）                                                                                                |
| `server/db/setup.ts`                    | 初期 5 シート構築・列順保持の冪等修復、`Col_*` 動的解決による `View_Assets` 数式、警告保護、マスタ連動入力規則、`IMPORTRANGE` 数式生成                                                                                                        |
| `server/db/transaction.ts`              | Dry-Run Diff 生成（`previewMutation`）、`ScriptLock` 排他・冪等性・4 分マージン・補償ロールバック付き確定（`commitMutation`）                                                                                                                 |
| `server/validation/server-validator.ts` | Layer 2 検証（`validateOperations`: バッチ内重複、状態遷移、シリアル重複、マスタ整合、楽観ロック `version`、セル文字数）                                                                                                                      |
| `server/log/audit-logger.ts`            | 変更前後スナップショット監査ログ、履歴取得、Revert 操作生成（`DELETE` 復元対応）、チャンク境界安全なアーカイブ                                                                                                                                |
| `server/api/ledger-api.ts`              | `gasnuki` がスキャンする公開サーバー関数 **14 本**（`gasnuki.config.ts` の `srcDir: "server/api"`）                                                                                                                                           |
| `src/pages/`                            | `_root`, `index`（新規登録・検索付き一覧・編集・削除・引用・CSV 出力）, `bulk`（一括登録・引用・TSV 貼付）, `history`（監査ログ・Revert）, `settings`（接続先 SPREADSHEET 設定・診断・再バインド・同期・アーカイブ・`IMPORTRANGE`・クォータ） |

---

## 2. 書き込みフロー（Dry-Run → Diff → Commit）

1. **Layer 1 検証（Client + Shared）**: `shared/schema.ts` の `assetInputSchema` とクロスフィールド検証で即時チェック。
2. **Dry-Run (`previewMutation`)**: サーバー側で Layer 2 検証（`validateOperations`）と `computeRecordDiff` を実行し、書き込み直前の Diff を UI（`DiffPreviewModal`）に表示。
3. **確定コミット (`commitMutation`)**: `ScriptLock`（`runExclusive`）で排他制御し、`txId` で二重送信を防止（最新状態が `ROLLBACK` なら再試行許可）。事前スナップショットを確保し、書式 `"@"` 強制＋無害化のもとで `Records` → `AuditLogs` へ書き込み、途中失敗時は実追記差分行の削除＋事前スナップショット復元＋`ROLLBACK` 記録を行う。

---

## 3. シート構成と事後変更耐性

- **正本 (`Records`) / マスタ (`Masters`) / 参照ビュー (`View_Assets`) / 監査ログ (`AuditLogs`) / エラーログ (`ErrorLogs`)** の 5 シート構成。
- 一覧表示は数式結合済みの `View_Assets` から 1 通信で取得し、書き込みは `Records` のみに行う軽量 CQRS を採用。
- `View_Assets` 以外の DB 4 シートは全セル書式 `"@"`（文字列）に統一し、読み込み直後にも `"@"` へ強制リセットすることで手動編集由来の型崩れ（`0` 始まり消失・日付化）を防ぐ。
- アプリ内個別ロール認可は標準では実装せず、`access: "DOMAIN"` + `executeAs: "USER_ACCESSING"` およびスプレッドシート共有権限を前提とする。管理者・編集者等のロール認可（個別メールアドレス／Google グループ所属判定）を追加する場合は `skills/sheet-db-add-auth/SKILL.md` に従うこと。

---

## 4. ドメイン項目のカスタマイズ方針（列の置換・削除）

- **システム必須列（削除・改名不可）**: `Col_id`, `Col_version`, `Col_isDeleted`, `Col_createdAt`, `Col_createdBy`, `Col_updatedAt`, `Col_updatedBy` の 7 列のみ。
- **ドメイン列・マスタ結合列（置換・削除可）**: サンプル備品項目（`assetName`, `category`, `subCategory`, `serialNumber`, `purchasePrice` 等）および `View_Assets` の `Masters` 結合列（`Col_categoryLabel` 等）は、案件ドメイン（社給スマホ台帳・契約管理台帳等）に合わせて自由に置換・削除してよい。
- 変更時は `shared/schema.ts`（`ASSET_COLUMNS`, `assetInputSchema`, `createEmptyAssetInput`）を SSoT として更新すれば、`pickAssetInput`・`cloneAssetInput`・`cloneAssetRecord`・`buildRevertOperation`・`computeRecordDiff`・`bulk.tsx` ドラフト検証は自動追従する。
