# Context Selection Workflow（オンデマンド読み込み手順）

コンテキスト肥大化を防ぐため、**2 段階ロード原則**（まず本表で最小限の `.ai/` だけを選び、必要なときのみ詳細 Pitfalls や Tier 2 正規ドキュメントを部分参照する）に従う。

## 運用ルール

1. タスク着手時に下記マトリクスから該当する行を 1〜2 個だけ選ぶ。
2. 選択したファイルのみを読み込み、ユーザーへの最初の応答（または作業開始ログ）の冒頭で以下を宣言する:
   - `**【タスク種別】〇〇（参照: .ai/...）**`
3. `.ai/` 配下の全ファイルを一括で読み込まない。
4. 実装中に未知のエラー・制約に遭遇した場合のみ、[`../pitfalls.md`](../pitfalls.md) のキーワード逆引きから追加の Pitfalls を 1 ファイルだけ開く。

## タスク種別 → 最小ロード表

| タスク種別                                                 | 最初に読む `.ai/` / `.agents/`（最小セット）                                                                                                                                           | 必要時のみ追加参照（Tier 2）                                                                                 |
| :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- |
| 新機能・Public API / CLI オプション / 新規テンプレート追加 | [`../api-contract.md`](../api-contract.md), [`../architecture.md`](../architecture.md), [`../invariants.md`](../invariants.md)                                                         | [`../pitfalls/public-api-semver.md`](../pitfalls/public-api-semver.md), [`../../README.md`](../../README.md) |
| 本体内部リファクタリング・`copyTemplates.ts` 変更          | [`../architecture.md`](../architecture.md), [`../patterns.md`](../patterns.md), [`../invariants.md`](../invariants.md)                                                                 | [`../decisions.md`](../decisions.md)                                                                         |
| テンプレート (`template-projects/`)・`ai-files/` 改修      | [`../patterns.md`](../patterns.md), [`../pitfalls/templates-and-gas.md`](../pitfalls/templates-and-gas.md)                                                                             | [`../testing.md`](../testing.md)                                                                             |
| ビルド・梱包・型定義・`exports`・`package.json` 変更       | [`../invariants.md`](../invariants.md), [`../pitfalls/packaging-and-types.md`](../pitfalls/packaging-and-types.md)                                                                     | [`../decisions.md`](../decisions.md)                                                                         |
| テスト追加・修正・Turborepo 検証                           | [`../testing.md`](../testing.md), [`../pitfalls/testing-and-runtime.md`](../pitfalls/testing-and-runtime.md)                                                                           | [`../architecture.md`](../architecture.md)                                                                   |
| CI/CD・ワークフロー・シェル環境トラブル                    | [`../invariants.md`](../invariants.md), [`../pitfalls/workflow-ci.md`](../pitfalls/workflow-ci.md)                                                                                     | [`../../.github/workflows/ci.yaml`](../../.github/workflows/ci.yaml)                                         |
| 外部レビュー対応（CodeRabbit / CodeQL / 人間レビュー）     | [`../invariants.md`](../invariants.md), [`../pitfalls/review-and-guardrails.md`](../pitfalls/review-and-guardrails.md)                                                                 | [`../../.agents/skills/pr-and-git-workflow/SKILL.md`](../../.agents/skills/pr-and-git-workflow/SKILL.md)     |
| 依存関係アップデート（`catalog:`・`@gasbombe/*`）          | [`../../.agents/skills/update-dependencies/SKILL.md`](../../.agents/skills/update-dependencies/SKILL.md), [`../pitfalls/templates-and-gas.md`](../pitfalls/templates-and-gas.md)       | [`../pitfalls/packaging-and-types.md`](../pitfalls/packaging-and-types.md)                                   |
| Git / ブランチ / PR 作成                                   | [`../../.agents/skills/pr-and-git-workflow/SKILL.md`](../../.agents/skills/pr-and-git-workflow/SKILL.md), [`../pitfalls/workflow-ci.md`](../pitfalls/workflow-ci.md)                   | [`./doc-sync.md`](./doc-sync.md)                                                                             |
| npm リリース・公開前検証                                   | [`../../.agents/skills/npm-release-workflow/SKILL.md`](../../.agents/skills/npm-release-workflow/SKILL.md), [`../pitfalls/packaging-and-types.md`](../pitfalls/packaging-and-types.md) | [`../../.github/workflows/publish.yaml`](../../.github/workflows/publish.yaml)                               |
| ドキュメント・ナレッジ・設定整備                           | [`./doc-sync.md`](./doc-sync.md), [`../pitfalls/review-and-guardrails.md`](../pitfalls/review-and-guardrails.md)                                                                       | [`./knowledge-feedback.md`](./knowledge-feedback.md)                                                         |
