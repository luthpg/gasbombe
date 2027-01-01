# Invariants（破壊厳禁の不変条件）

本リポジトリの変更において、ユーザーの明示的な破壊的変更合意なしに破ってはならない契約と制約。

## 1. Public API & SemVer 契約

- `package.json` の `exports["."]`（ESM / CJS + 型定義）と `bin.gasbombe` の公開経路を維持する。
- [`src/index.ts`](../src/index.ts) の公開関数（`generateProject`）・公開エラークラス（`ProjectExistsError`, `OperationCancelledError`）・公開型（`ProjectOptions`, `TemplateType`, `PackageManager`, `ClaspOption`）の既存シグネチャを後方非互換に変更しない。
- [`src/cli.ts`](../src/cli.ts) の既存 CLI フラグ（`-n/--name`, `-p/--pkg`, `-t/--template`, `-c/--clasp`, `--skip-install`, `-g/--git`, `--no-git`, `--with-dgs`, `--no-dgs`, `-v/--version`）およびサブコマンド（`env`, `deploy`, `update`）の意味と既定動作を破壊しない。
- 新しい `TemplateType` を追加するときは以下を同期更新する:
  - [`types/index.ts`](../types/index.ts) の `TemplateType`
  - [`src/cli.ts`](../src/cli.ts) の `-t` ヘルプ・`select` 選択肢・`templateTypes` 検証配列
  - [`src/index.ts`](../src/index.ts) の `SERVER_ONLY_TEMPLATES` / `CIDERJS_TEMPLATES`
  - [`scripts/copyTemplates.ts`](../scripts/copyTemplates.ts) の `TEMPLATE_AI_MAPPING`
  - [`tests/templates.spec.ts`](../tests/templates.spec.ts) の `TEMPLATES`・`TYPECHECK_COMMANDS`
  - [`README.md`](../README.md)・[`README.ja.md`](../README.ja.md)・[`package.json`](../package.json) ショートカット

## 2. パッケージング・型整合性・Tarball クリーン性

- `package.json` の `"files"` ホワイトリスト（`["dist", "dist/templates/common/.env.dev.ejs", "dist/templates/common/.env.prod.ejs", "LICENSE", "README.md", "README.ja.md"]`）を公開物の唯一の SSoT とする（npmignore ファイルは置かず、`ci.yml` の tarball 衛生チェックで保護する）。
- `exports["."]` の条件は必ず `"types"` を `"default"` より先頭に置く（`import.types` → `import.default`、`require.types` → `require.default`）。
- 公開ソース（`src/`, `types/`）では相対パスインポートのみを使用し、非標準パスエイリアス（`@/*` 等）を導入しない。
- `scripts/knowledge/*.ts` は `tsconfig.json` で型チェック対象としつつ、`tsdown.config.ts` の `entry` には絶対に含めない（`dist/` 汚染禁止）。
- CLI ランタイム必須 5 依存（`@inquirer/prompts`, `commander`, `consola`, `ejs`, `glob`）はルート `package.json` の `dependencies` に宣言し、`tsdown.config.ts` の `deps.neverBundle` と同期を維持する。
- `package.json` の `"types"` は実在する `"dist/index.d.mts"` を指し、`tsdown.config.ts` では `publint: true`・`sourcemap: false`・`dts: { sourcemap: false }` を維持してパッケージ整合性検証とリンク切れ `.map` 混入防止を行う。

## 3. テンプレート生成パイプライン不変条件

- **Vue テンプレートの TypeScript 5.x 維持**: `template-projects/vue` と `template-projects/vue-ciderjs` の `"typescript"` は `vue-tsc` 互換のため `^5.8.3` を維持し、サーバー型チェックは `"@typescript/v7"` で分離する（`pnpm -r update -L` の無条件実行禁止）。
- **クロスプラットフォーム変数展開・`deploy` / `update` 実行**: 全 11 テンプレートの `package.json` の `deploy:*` / `update:*` スクリプトは `<%= dlxCommand %> @ciderjs/gasbombe deploy|update <dev|prod>` を呼び出し、本体 CLI 側で `.env.<env>` の安全読み書き・`GAS_DEPLOYMENT_ID` 検証・ローカル `@google/clasp` の直接起動（`shell: true` なし）を行う。サブスクリプト呼び出しは `node --run` を使用する（`cross-var` / `dotenv-cli` 再導入禁止）。
- **`.agents/AGENTS.md` の相対リンク**: ユーザー生成物向け `template-projects/ai-files/base/.agents/AGENTS.md` 内のリンクは `.agents/` 起点の相対パス（`rules/...`, `skills/...`）で統一する。
- **クリーンな `dist/templates/` 生成**: `template-projects/` 配下に一時生成物（`src/generated/`, `types/appsscript/client.ts` 等）が残存した状態で公開用ビルドを実行しない（`.ai/pitfalls/packaging-and-types.md` 参照）。
- **テンプレート用プレースホルダー `.env.*`**: 共通テンプレート配下のダミー環境ファイル（`template-projects/common/common_.env.dev` / `common_.env.prod`、内容 `GAS_DEPLOYMENT_ID=`）は意図的に追跡・配布しており、`package.json` の `"files"` にも `dist/templates/common/.env.dev.ejs` / `.env.prod.ejs` を明示登録して pnpm パッキング互換を維持する（逆に実運用シークレットを含む `.env*` は絶対にコミット・閲覧しない）。

## 4. セキュリティ不変条件

- CLI のプロジェクト名検証（`isValidProjectName`）で下位相対パス（例: `apps/my-app`）は許可しつつ、上位トラバーサル（`..`）と絶対パスを拒否する契約を維持する。
- ReDoS を招く入れ子量指定子・多項式正規表現を書かない（文字列トリム等は線形時間実装を優先）。
- 外部コマンド実行では引数配列を用いる（`scripts/knowledge/` では `execFileSync` を使用しシェル展開を避ける）。

## 5. CI / リリース整合性

- [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) は Node.js 22.x / 24.x / 26.x マトリクスで実行し、`actions/checkout` は `fetch-depth: 0` を維持して PR ベースブランチとの diff 検証（`check:doc-sync`）を動作させる。
- [`.github/workflows/publish.yml`](../.github/workflows/publish.yml) は公開前に `pnpm run ci` を実行し、`workflow_dispatch` の `dry_run` 既定値を `true` に保ちつつ、Node.js 24.x・OIDC Trusted Publisher（`contents: read`, `id-token: write`, `--provenance --access public --ignore-scripts`）で公開する。
- GitHub Actions の外部アクション参照は `gh actions-lock`（[`.github/workflows/actions.lock`](../.github/workflows/actions.lock)）でコミット SHA にピン留めする。
- ワークフロー変更時は `actionlint` を通過させる。
- ルート `package.json` の `devEngines.packageManager` は Turborepo の単一メジャー制約と CI の `pnpm/action-setup` の両立を意識して維持する（`.ai/pitfalls/workflow-ci.md` 参照）。
- テンプレートの GitHub Actions（`template-projects/*/.github/workflows/appsscript.yml` と `gas-deploy` スキル）が参照する clasp 認証アクションは `ciderjs/setup-clasp-auth`（`v1`）で統一し、`pnpm-workspace.yaml` の catalog `@ciderjs/clasp-auth` のメジャーバージョンと揃える。
- リリースでバージョンを更新するときは、ルート [`package.json`](../package.json) と [`packages/create-gasbombe/package.json`](../packages/create-gasbombe/package.json) の `version` を常に同期する（`dependencies["@ciderjs/gasbombe"]` は `"workspace:*"` を維持）。
