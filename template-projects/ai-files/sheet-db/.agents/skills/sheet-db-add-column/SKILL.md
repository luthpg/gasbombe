---
name: sheet-db-add-column
description: Add a new column/field to the sheet-db asset ledger safely across shared schema, server repositories, setup, UI forms, TSV/CSV mapping, and tests.
---

# sheet-db-add-column — 台帳カラム追加手順

`sheet-db` 台帳に新しい項目（列）を追加するときの標準ワークフローです。`shared/schema.ts` を SSoT として、シート・サーバー・UI・テストを一貫更新します。

## 手順

1. **`shared/schema.ts` を更新する**
   - `ASSET_COLUMNS` に `{ key, colKey: "Col_<name>", label, width, cloneable, ... }` を追加する（`Col_*` キーは一意かつ変更しないこと）。
   - `assetInputSchema` / `AssetRecord` に新しいフィールドの Zod 定義を追加する。
   - 既存レコード引用（`cloneable`）の対象にするかを明示する（個体識別子やシリアル番号は `cloneable: false`）。
2. **サーバー層を確認・更新する**
   - `server/db/record-repository.ts` のレコード変換（`parseAssetRow` / `assetRecordToColEntries`）が `ASSET_COLUMNS` と一致しているか確認する。
   - `server/db/setup.ts` の `setupViewAssetsFormula` で、マスタ結合ラベル列を増やす場合は `getRoleColumns("view_assets")` と `lookupSpecs` も更新する。
   - 重複チェックやマスタ検証が必要なら `server/validation/server-validator.ts`（`validateOperations`）に追加する。
3. **フロントエンド UI & I/O を更新する**
   - `src/pages/index.tsx`（単票登録・編集フォーム）と `src/pages/bulk.tsx`（一括入力グリッド）に入力欄・表示列を追加する。
   - `src/utils/clipboard-table.ts`（ヘッダー名からの自動マッピング）と `src/utils/csv-export.ts`（エクスポート列）に反映する。
   - `src/lib/server.ts` のローカル開発用モックデータにも初期値を追加する。
4. **テストとビルドで検証する**
   - `tests/shared/schema.spec.ts`・`tests/server/transaction.spec.ts`・`tests/src/utils/clipboard-csv.spec.ts` にケースを追加する。
   - `pnpm run check && pnpm run test && pnpm run build` がすべて通過することを確認する。
5. **既存スプレッドシートへの反映**
   - 既存運用シートへ新列を反映する場合は、Web アプリの `/settings` 画面から「初期構築 / 修復（`runSetupSheets`）」を実行する（既存列順とデータを保持したまま不足 `Col_*` 列のみ末尾へ追記される）。
