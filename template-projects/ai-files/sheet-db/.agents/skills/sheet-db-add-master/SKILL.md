---
name: sheet-db-add-master
description: Add a new master data category or entry to sheet-db (Masters sheet, default seed data, server validation, View_Assets lookup, and UI dropdowns).
---

# sheet-db-add-master — マスタ種別・項目追加手順

`sheet-db` に新しいマスタ種別（例: `vendor`, `floor` 等）または初期マスタ項目を追加する手順です。

## 手順

1. **既存マスタ種別に項目だけを追加する場合**
   - スプレッドシートの `Masters` シートに行を追加し、`/settings` から「マスタ入力規則を同期（`syncDataValidations`）」を実行すればコード変更なしで反映されます。
   - 初期セットアップ時のデフォルト値にも含める場合は `server/config/sheets.ts` の `DEFAULT_MASTERS` に追加します。
2. **新しいマスタ種別（`masterType`）を追加する場合**
   - `shared/types.ts` の `MasterType` ユニオン型に新しい種別を追加する。
   - `server/config/sheets.ts` の `DEFAULT_MASTERS` に初期シード行を追加する。
   - `server/db/setup.ts` の `syncDataValidations()` に対象列と `masterType` の紐付けを追加する。
   - `server/validation/server-validator.ts` で、入力されたコードが有効なマスタに存在するかの検証を追加する。
   - `src/pages/index.tsx` / `src/pages/bulk.tsx` のプルダウン選択肢を `masters` から生成するように接続する。
   - `src/lib/server.ts` のモックマスタデータにもサンプルを追加する。
3. **検証**
   - `pnpm run check && pnpm run test && pnpm run build` を実行し、全テストが通ることを確認する。
