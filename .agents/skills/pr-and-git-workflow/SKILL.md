---
name: pr-and-git-workflow
description: "@ciderjs/gasbombe リポジトリにおけるブランチ運用、Conventional Commits、PR 作成、および外部 AI・人間レビュー対応の標準ワークフロー。"
---

# PR & Git Workflow (`@ciderjs/gasbombe`)

本リポジトリ（`@ciderjs/gasbombe`）での安全なブランチ作成、コミット前ゲート、PR 作成、レビュー指摘トリアージの手順書。

## 1. ブランチ運用ルール

- **`main` への直接コミット・プッシュ禁止**: 作業前に必ず最新 `origin/main` からトピックブランチを作成する。
- **推奨プレフィックス**:
  - `feat/<topic>` — 新機能・新テンプレート・CLI 拡張
  - `fix/<topic>` — バグ修正・セキュリティ修正
  - `chore/<topic>` — 依存更新・CI 整備・ナレッジ整備
  - `docs/<topic>` — README・ドキュメントのみの更新
  - `refactor/<topic>` — 外部仕様を変えないリファクタリング

## 2. コミットメッセージ規約（Conventional Commits）

`<type>(<optional-scope>): <summary>` 形式で記述する。

- 代表的な `type`: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `ci`
- 例:
  - `feat(templates): add webhook and automation templates`
  - `fix(webhook): replace polynomial regex in router path trimming`
  - `chore(ai): bootstrap root AI knowledge base and doc-sync gates`

## 3. コミット前チェックリスト（必須ゲート）

コミット・プッシュ前に以下をすべて通過させる:

```bash
pnpm run check:ci
pnpm run lint:md
pnpm run check:knowledge
pnpm run check:doc-sync -- --base origin/main --ci
pnpm run tsc
pnpm run build
pnpm run pack:check
```

- テンプレート（`template-projects/`）を変更した場合は追加で以下を実行する:

```bash
pnpm run templates:verify
pnpm run test
```

## 4. Windows PowerShell 5.1 での安全な Git 操作

- PowerShell 5.1 では `&&` / `||` が使えないため、各コマンドを個別に実行するか `;` で区切り `$LASTEXITCODE` を確認する。
- 複数行のコミットメッセージや PR 本文を渡す場合は、コマンド置換やクォート崩れを避けるため UTF-8 一時ファイル（`git commit -F <file>` 等）または MCP / GitHub CLI の専用引数を使用する。

## 5. PR レビュー指摘（CodeRabbit / CodeQL / 人間）への対応手順

1. **トリアージ先行（独断修正禁止）**:
   - すべての指摘を実在コード・GAS 仕様・[`../../../.ai/invariants.md`](../../../.ai/invariants.md) に照らして検証する。
   - 外部 AI レビューには GAS 固有制約の誤認や過剰設計が含まれ得るため、「修正必須 / 要議論 / 却下」に分類してユーザーと合意する。
2. **修正と検証**:
   - 合意した指摘のみを一括で修正し、セクション 3 の必須ゲートをすべて再実行する。
3. **プッシュと報告**:
   - コミットハッシュ、修正内容、検証結果、却下した指摘とその根拠を簡潔に報告する。
   - 普遍的な再発防止知見が得られた場合は [`../../../.ai/workflows/knowledge-feedback.md`](../../../.ai/workflows/knowledge-feedback.md) に従い還元草案を提示する。
