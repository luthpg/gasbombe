# Pitfalls: Packaging, Build & Types

`tsdown` ビルド、`pnpm pack` の tarball 品質、`copyTemplates.ts`、および型・依存整合性に関する落とし穴。

## `templates:verify` 直後の `pnpm run build` による一時生成物混入

- **NG**: `pnpm run templates:verify` や `pnpm run templates:build` を実行した直後にクリーンアップせず `pnpm run build` → `npm publish` を実行する。
- **OK**: リリース前・`pack:check` 実行前は、テンプレート配下の一時生成物（特に `react-ciderjs` / `vue-ciderjs` の `src/generated/` と `types/appsscript/client.ts`）が存在しない状態で `pnpm run build` と `pnpm run pack:check` を実行する。
- **理由**: [`scripts/copyTemplates.ts`](../../scripts/copyTemplates.ts) の `skipDirNames` は `dist` / `coverage` / `.turbo` 等を除外しているが、`src/generated` や `types/appsscript/client.ts` は除外していないため、`dist/templates/vue-ciderjs/` へ一時生成物が `.ejs` 化されて混入する実測事例がある。
- **参照**: [`../../scripts/copyTemplates.ts`](../../scripts/copyTemplates.ts), [`../../tests/templates.spec.ts`](../../tests/templates.spec.ts)

## `dist/templates/*/.env.ejs` に対する `pnpm pack` 警告

- **NG**: `pnpm pack --dry-run` の `.env.ejs` 警告を見て、テンプレート内のダミー `.env` を無断削除したり `"files"` 設定を壊したりする。
- **OK**: 7 テンプレートが意図的に配布するプレースホルダー `.env`（`GAS_DEPLOYMENT_ID=input your deployment id`）であることを理解し、`pnpm pack --dry-run` の警告内容（将来の pnpm 13 での dotenv 除外仕様）を把握した上で設計変更時はユーザーと合意する。
- **理由**: `.gitignore` の `!template-projects/**/.env*` と `.npmignore` の `!dist/**/.env` で意図的に保持されている配布ファイルであり、削除するとテンプレートの `update` スクリプト（`dotenv -e .env`）が機能しなくなる。
- **参照**: [`../../.npmignore`](../../.npmignore), [`../../.gitignore`](../../.gitignore)

## `peerDependencies` と `devDependencies` / `deps.neverBundle` のレンジ乖離

- **NG**: ルートの `devDependencies`（`@inquirer/prompts`, `commander`, `consola`, `ejs`, `glob`）をメジャーアップデートしたのに `peerDependencies` の許容レンジを更新し忘れる。
- **OK**: [`tsdown.config.ts`](../../tsdown.config.ts) の `deps.neverBundle` に含まれる 5 パッケージのメジャーバージョン更新時は、必ず `package.json` の `peerDependencies` レンジへ新メジャーを追加し、`pnpm install` で lockfile を同期する。
- **理由**: `tsdown` はこれらを外部依存として残すため、`peerDependencies` が古いと利用者の環境で peer 警告や不整合が発生する。
- **参照**: [`../../package.json`](../../package.json), [`../../tsdown.config.ts`](../../tsdown.config.ts)

## `tsconfig.json` 継承によるリンク切れ `.map` の混入

- **NG**: `tsdown.config.ts` でソースマップを無効化せず、`tsconfig.json` の `declarationMap: true` / `sourceMap: true` をそのまま引き継ぐ。
- **OK**: `tsdown.config.ts` で `sourcemap: false` と `dts: { sourcemap: false }` を明示し、`package.json` の `"types"` を `"dist/index.d.mts"` に合わせる。
- **理由**: npm 公開物には `src/`・`types/` が含まれないため、宣言マップが出力されると利用者の「定義へ移動」がリンク切れになる。
- **参照**: [`../../tsconfig.json`](../../tsconfig.json), [`../../tsdown.config.ts`](../../tsdown.config.ts)

## `exports` 条件順序と `dist/` へのスクリプト混入

- **NG**: `package.json` の `exports["."]` で `"default"` を `"types"` より前に書く、または `scripts/knowledge/*.ts` を `tsdown.config.ts` の `entry` へ追加する。
- **OK**: `exports["."]` は必ず `types` 先頭（`import.types` → `import.default`、`require.types` → `require.default`）を維持し、`tsdown.config.ts` は `entry: ["src/index.ts", "src/cli.ts"]` のみに限定する。
- **理由**: TypeScript の `moduleResolution: "bundler"` / `"node16"` は条件を上から評価するため `default` が先だと型解決が壊れる。また `scripts/` を `entry` に含めると公開 tarball を汚染する。
- **参照**: [`../../package.json`](../../package.json), [`../../tsdown.config.ts`](../../tsdown.config.ts)

## `tsconfig.json` の厳格フラグ見落とし（`scripts/knowledge/*.ts`）

- **NG**: `scripts/knowledge/*.ts` で配列添字アクセス（`arr[0]`）を無検証に文字列扱いしたり、`exactOptionalPropertyTypes` に違反する `undefined` 代入を書く。
- **OK**: [`tsconfig.json`](../../tsconfig.json) は `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` を有効にしており `scripts/` も対象になるため、必ず `pnpm run tsc` で検証する。
- **理由**: `tsx` 実行時は型エラーが出なくても、CI の `pnpm run tsc` で失敗する。
- **参照**: [`../../tsconfig.json`](../../tsconfig.json)
