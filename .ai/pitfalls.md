# Pitfalls Index（落とし穴・既知の罠 索引）

すべての Pitfalls を一括読み込みせず、該当ドメインのみをオンデマンドで開くこと。

## ドメイン一覧

| ファイル                                                                   | 対象領域               | 主な収録トピック                                                                                                                                                                         |
| :------------------------------------------------------------------------- | :--------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`pitfalls/review-and-guardrails.md`](./pitfalls/review-and-guardrails.md) | レビュー対応・開発原則 | 外部 AI レビュー（CodeRabbit 等）の GAS 誤認見極め、提案と合意の分離、SSoT/KISS、Biome・厳密等価、`file:///` リンク禁止                                                                  |
| [`pitfalls/packaging-and-types.md`](./pitfalls/packaging-and-types.md)     | ビルド・梱包・型定義   | `tsdown` dual output、`exports` 条件順序、`files` ホワイトリスト、`copyTemplates.ts` への一時生成物混入、`.env.ejs` 警告、`peerDependencies` レンジ同期                                  |
| [`pitfalls/public-api-semver.md`](./pitfalls/public-api-semver.md)         | Public API / SemVer    | `generateProject` / `ProjectOptions` / `TemplateType`・CLI フラグ・`ejsData` の暗黙破壊、新規テンプレート追加時の 6 箇所同期漏れ、バージョン更新時の `create-gasbombe` 同期漏れ          |
| [`pitfalls/templates-and-gas.md`](./pitfalls/templates-and-gas.md)         | テンプレート・GAS 固有 | Vue TS 5.x + `@typescript/v7` 保護、`node --run` / `update-deployment.mjs`（`cross-var` 撤去）、GAS 実行制約（非 2xx 不可・トリガー上限 20・ReDoS 防止）、`.agents/AGENTS.md` 相対リンク |
| [`pitfalls/testing-and-runtime.md`](./pitfalls/testing-and-runtime.md)     | テスト・ランタイム     | `dist/templates` 未生成での失敗、サンドボックス `.npmrc` 警告による偽陽性、`@ciderjs/vitest-plugin-gas-mock` と Vitest v5 の型引数、`rolldown-plugin-remove-export`                      |
| [`pitfalls/workflow-ci.md`](./pitfalls/workflow-ci.md)                     | CI/CD・シェル・環境    | `fetch-depth: 0`、`devEngines.packageManager` と CI `pnpm` バージョン、`actionlint`、Windows PowerShell 5.1 制約                                                                         |

## キーワード逆引き表

| キーワード / エラー / 作業内容                                                            | 参照先                                                                     |
| :---------------------------------------------------------------------------------------- | :------------------------------------------------------------------------- |
| CodeRabbit / CodeQL / 外部レビュー / 過剰設計                                             | [`pitfalls/review-and-guardrails.md`](./pitfalls/review-and-guardrails.md) |
| `file:///` / Markdownlint / MD029 / MD024                                                 | [`pitfalls/review-and-guardrails.md`](./pitfalls/review-and-guardrails.md) |
| `pnpm pack --dry-run` / tarball / `files` / `.npmignore`                                  | [`pitfalls/packaging-and-types.md`](./pitfalls/packaging-and-types.md)     |
| `src/generated` / `client.ts` / `.env.ejs` / `peerDependencies`                           | [`pitfalls/packaging-and-types.md`](./pitfalls/packaging-and-types.md)     |
| `exports` / `tsdown` / `scripts/knowledge` の `dist/` 混入                                | [`pitfalls/packaging-and-types.md`](./pitfalls/packaging-and-types.md)     |
| `TemplateType` 追加 / `ejsData` / `CLI` オプション互換 / `create-gasbombe` バージョン同期 | [`pitfalls/public-api-semver.md`](./pitfalls/public-api-semver.md)         |
| `vue-tsc` / `@typescript/v7` / `typescript@7` / `update -L`                               | [`pitfalls/templates-and-gas.md`](./pitfalls/templates-and-gas.md)         |
| `GAS_DEPLOYMENT_ID` / `update-deployment.mjs` / `doPost` 200 固定 / トリガー 20 上限      | [`pitfalls/templates-and-gas.md`](./pitfalls/templates-and-gas.md)         |
| `mockChain` / `never` / `TS2348` / `.npmrc` `os error 5` / `dist/templates/common`        | [`pitfalls/testing-and-runtime.md`](./pitfalls/testing-and-runtime.md)     |
| `fetch-depth: 0` / `devEngines` / Turborepo / `actionlint` / PowerShell 5.1               | [`pitfalls/workflow-ci.md`](./pitfalls/workflow-ci.md)                     |
