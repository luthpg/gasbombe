# Pitfalls: Testing & Runtime

Vitest・テンプレート統合テスト・GAS モック・Rolldown ビルドに関する落とし穴。

## `dist/templates/common` 未生成のままのテスト実行

- **NG**: クリーンチェックアウト直後に `pnpm run build` / `pnpm run generate` を実行せず `dist/templates/` 依存のテストや `generateProject` を動かす。
- **OK**: テスト前に `pnpm run build`（または `pnpm run generate`）を実行する。なお [`tests/templates.spec.ts`](../../tests/templates.spec.ts) の `.agents` 検証は `dist/templates/common` 不在時に自動で `pnpm run generate` を実行するガードを備えている。
- **理由**: `src/index.ts` は `dist/templates/` と `dist/catalog.json` を読み込むため、未生成だと ENOENT で失敗する。
- **参照**: [`../testing.md`](../testing.md), [`../../tests/templates.spec.ts`](../../tests/templates.spec.ts)

## サンドボックス環境の `.npmrc` 読み取り警告による Biome テスト偽陽性

- **NG**: サンドボックス内で `tests/templates.spec.ts` の Biome テストが `stderr` に `"error"` を含むとして落ちたとき、実装やテンプレート設定の不具合と誤断してコードを変える。
- **OK**: `stderr` の内容を確認し、`[WARN] Issue while reading "...\.npmrc". (os error 5)` のようなサンドボックス起因の pnpm 警告であれば、Biome 本体の終了コード 0 を確認した上で CI（GitHub Actions）または通常環境で再検証する。
- **理由**: `tests/templates.spec.ts` はサブプロセスの `stderr` に `"error"` が含まれないことをチェックしているため、OS エラー文言を含む pnpm 警告で偽陽性が起きる。
- **参照**: [`../testing.md`](../testing.md)

## `@ciderjs/vitest-plugin-gas-mock` と Vitest v5 の型推論

- **NG**: `GasRegistry` に未登録のサービス（`ContentService`, `ScriptApp` 等）へ `mockChain` を型引数なしで呼び出す、または Vitest v5 で `ReturnType<typeof vi.fn>` をそのまま呼び出し可能な関数型として使う。
- **OK**: `mockChain<"ScriptApp.getProjectTriggers", typeof ScriptApp.getProjectTriggers>(...)` のように第 2 型引数を明示し、`vi.fn<(...) => ...>()` で具体的な関数シグネチャを指定する。
- **理由**: 未登録サービスの `mockChain` は引数型が `never` に推論され、Vitest v5 の素の `vi.fn` は `Mock<Constructable | Procedure>`（TS2348）になるため。
- **参照**: [`../testing.md`](../testing.md)

## `rolldown` と `rolldown-plugin-remove-export` のバージョン不整合

- **NG**: `rolldown` のみを更新して古い `rolldown-plugin-remove-export@0.1.3` のまま放置する。
- **OK**: `rolldown` 更新時は `rolldown-plugin-remove-export`（`>=0.1.4` 系の AST ベース除去版）も併せて更新し、ビルド後の `dist/app.js` 末尾に `export { ... };` が残っていないことを確認する。
- **理由**: GAS の V8 ランタイムは ES Module の `export` 文を実行時構文エラーとするため、`export` が 1 行でも残るとデプロイ後に起動不能になる。
- **参照**: [`../../pnpm-workspace.yaml`](../../pnpm-workspace.yaml)
