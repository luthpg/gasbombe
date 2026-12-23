---
name: npm-release-workflow
description: "@ciderjs/gasbombe の npm 公開前チェック（ビルド・tarball 汚染検査・peerDependencies/catalog 整合・v* タグ公開手順）を実行するワークフロー。"
---

# npm Release Workflow (`@ciderjs/gasbombe`)

`@ciderjs/gasbombe` を npm レジストリへ安全に公開するための事前検証・タグ付け手順書。
自動公開は [`../../../.github/workflows/publish.yaml`](../../../.github/workflows/publish.yaml) が `v*` タグのプッシュ（または `workflow_dispatch`）をトリガーに `npm publish --access public` を実行する。

## 1. 公開前チェックリスト

### Step 1: マニフェスト・バージョン・契約の整合確認

1. [`../../../package.json`](../../../package.json) の `version` が SemVer 方針（[`../../../.ai/api-contract.md`](../../../.ai/api-contract.md)）に沿って更新されていること。
2. `devDependencies` と `peerDependencies`（`@inquirer/prompts`, `commander`, `consola`, `ejs`, `glob`）のメジャーレンジに乖離がないこと。
3. `template-projects/vue/package.json` と `template-projects/vue-ciderjs/package.json` の `"typescript"` が `^5.8.3` のままであること。
4. [`../../../README.md`](../../../README.md) と [`../../../README.ja.md`](../../../README.ja.md) に最新のテンプレート一覧・CLI オプションが反映されていること。

### Step 2: クリーンビルド＆全ゲート検証

`templates:verify` を実行した直後はテンプレート配下に一時生成物（`src/generated/`, `types/appsscript/client.ts`）が残り得るため、**必ず `pnpm run test`（前後クリーンアップ付き）の後にクリーンな `pnpm run build` を行う**こと。

```bash
pnpm run check:ci
pnpm run lint:md
pnpm run check:knowledge
pnpm run check:doc-sync -- --base origin/main --ci
pnpm run templates:verify
pnpm run test
pnpm run build
```

### Step 3: Tarball クリーン性の目視検証（必須）

```bash
pnpm run pack:check
```

`pnpm pack --dry-run` の出力一覧を目視し、以下を確認する:

- **必須同梱物**: `dist/index.{mjs,cjs,d.mts,d.cts}`, `dist/cli.{mjs,cjs,d.mts,d.cts}`, `dist/catalog.json`, `dist/templates/**`, `LICENSE`, `README.md`, `README.ja.md` が含まれていること（CD 公開時は `publish.yaml` が `dgs` スキルを動的取得し、`REQUIRE_DGS_SKILL=true` で 6 テンプレートの `SKILL.md.ejs` 同梱を検証する）。
- **混入禁止物（0 件であること）**:
  - `AGENTS.md`, `.ai/`, `.agents/`, `scripts/`, `tests/`, `template-projects/`, `turbo.json`, `.github/`
  - `dist/*.map`（`.d.mts.map`, `.d.cts.map`, `.mjs.map` 等のソースマップ・宣言マップ）
  - `dist/templates/*/src/generated/` や `dist/templates/*/types/appsscript/client.ts` のような一時生成物
  - 開発者個人の `.env.local` や `.clasp.json` 認証情報

## 2. タグ作成・公開手順（メンテナーによる手動実行）

`v*` タグのプッシュは即座に npm 公開をトリガーするため、AI エージェントは上記 Step 1〜3 の公開前チェックまでを担当し、**タグの作成とプッシュは必ずメンテナーが手動で実行する**。

1. リリース対象コミットが `main` にマージ済みかつ CI（[`../../../.github/workflows/ci.yaml`](../../../.github/workflows/ci.yaml)）がすべて成功していることを確認する。
2. トピックブランチの HEAD へ誤ってタグを打たないよう、最新の `origin/main` を取得したうえで対象コミット（`origin/main` または確認済み `<commit-sha>`）を明示して [`../../../package.json`](../../../package.json) の `version` と一致する `v<version>` タグを作成・プッシュする:

   ```bash
   git fetch origin main
   git tag -a v<version> origin/main -m "Release v<version>"
   git push origin v<version>
   ```

3. GitHub Actions の `Publish to npm` ワークフローの成功と npm パッケージページ上の公開内容（バージョン・`dist`・CLI 起動）を確認する。
