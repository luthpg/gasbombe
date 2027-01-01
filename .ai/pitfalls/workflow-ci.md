# Pitfalls: Workflow, CI & Shell Environment

GitHub Actions、Turborepo、`pnpm`、および Windows PowerShell 5.1 環境に関する落とし穴。

## CI の `actions/checkout` 浅いクローンによる `check:doc-sync` 失敗

- **NG**: [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) の `actions/checkout@v5` をデフォルト（`fetch-depth: 1`）のままにして `git diff origin/<base>...HEAD` を実行する。
- **OK**: `actions/checkout@v5` に `with: fetch-depth: 0` を必ず設定し、PR 時は `origin/${BASE_REF}`、`push` 時は `github.event.before`（全ゼロ時は `HEAD~1`）を比較ベースに渡す。`--ci` モードでベース ref が解決できない場合は失敗させて比較範囲欠落を検知する。
- **理由**: 浅いクローンではマージベースが存在せず `git diff base...HEAD` が失敗し、PR の差分検知が機能しなくなる。
- **参照**: [`../../.github/workflows/ci.yml`](../../.github/workflows/ci.yml), [`../../scripts/knowledge/check-doc-sync.ts`](../../scripts/knowledge/check-doc-sync.ts)

## Turborepo `devEngines.packageManager` と CI の `pnpm` バージョン両立

- **NG**: ルート `package.json` から `devEngines.packageManager` を削除する、または `"version": ">=11"` のように複数メジャーに跨るレンジを書く。
- **OK**: `"devEngines": { "packageManager": { "name": "pnpm", "version": "^12.0.0", "onFail": "ignore" } }` のように単一メジャー範囲 + `onFail: "ignore"` を維持する。
- **理由**: Turborepo v2.11 は単一メジャー範囲の `packageManager` 定義を必須とする一方、CI の `pnpm/action-setup` は `11.24.0` を使用しているため、`onFail: "ignore"` がないと CI や別メジャー環境の `pnpm` 実行がブロックされる。
- **参照**: [`../../package.json`](../../package.json), [`../decisions.md`](../decisions.md)

## `actionlint` によるワークフロー式・シェル検証

- **NG**: `.github/workflows/*.{yml,yaml}` の `run:` ブロックへ `${{ github.base_ref }}` などのコンテキスト式を直接展開する（コマンドインジェクション警告 `untrusted` 対象）または未検証のままプッシュする。
- **OK**: ワークフロー変数は `env:` 経由で受け渡し、変更後は GitHub Actions の `reviewdog/action-actionlint` でエラー 0 件を確認する。
- **理由**: CI には `fail_level: any` で `actionlint` が組み込まれており、軽微なシェル記法・式警告でも即座に CI 失敗となる。
- **参照**: [`../../.github/workflows/ci.yml`](../../.github/workflows/ci.yml)

## Windows PowerShell 5.1 でのコマンド連結と POSIX 構文

- **NG**: Windows PowerShell 5.1 環境で `&&` / `||` 連結や `head -n` / `rm -rf` などの POSIX コマンドを使う。
- **OK**: `;` による区切り＋ `$LASTEXITCODE` 確認、またはコマンドを分割して実行し、ファイル操作は PowerShell コマンドレットまたは Node.js スクリプトで行う。
- **理由**: Windows PowerShell 5.1 は `&&` / `||` をサポートしておらず、パースエラーになる。
- **参照**: [`../../.agents/skills/pr-and-git-workflow/SKILL.md`](../../.agents/skills/pr-and-git-workflow/SKILL.md)

## 公開ワークフロー（`publish.yml`）のトリガー・品質ゲート・最小権限

- **NG**: 確認前に `v*` タグをリモートへプッシュする、`publish.yml` に不要な書き込み権限を追加する、`workflow_dispatch` の `dry_run` を既定 `false` に戻す、または `pnpm run ci` を通さずに公開を進める。
- **OK**: リリース時は必ず [`.agents/skills/npm-release-workflow/SKILL.md`](../../.agents/skills/npm-release-workflow/SKILL.md) の公開前チェック（`build`, `test`, `pack:check`, `package.json` version 確認）を完了してからタグ付けする。[`publish.yml`](../../.github/workflows/publish.yml) では `workflow_dispatch` の `dry_run` 既定値を `true` に維持し、公開前に `pnpm install --frozen-lockfile` と `pnpm run ci` を実行する。公開には OIDC Trusted Publisher（`contents: read`, `id-token: write`）・`npm publish --provenance --access public --ignore-scripts` を用い、`@ciderjs/gasbombe` と `create-gasbombe` の片方だけ失敗した場合に安全に再実行できるよう、各公開ステップで `npm view` による既公開バージョン判定スキップを維持する。外部アクションは `gh actions-lock`（[`.github/workflows/actions.lock`](../../.github/workflows/actions.lock)）で SHA ピン留めし、[`ci.yml`](../../.github/workflows/ci.yml) では Node.js 22 / 24 / 26 マトリクスで検証する。
- **理由**: [`.github/workflows/publish.yml`](../../.github/workflows/publish.yml) は `v*` タグのプッシュで即座に `npm publish --access public` を実行するため、品質ゲート（`pnpm run ci`）と手動実行時の `dry_run: true` ガードが事故防止に不可欠である。
- **参照**: [`../../.github/workflows/publish.yml`](../../.github/workflows/publish.yml), [`../../.github/workflows/ci.yml`](../../.github/workflows/ci.yml)
