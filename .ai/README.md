# AI Knowledge Base Overview

`@ciderjs/gasbombe` 本体（リポジトリルート）の保守・拡張・リリースを行う AI エージェント向けのオンデマンド知識ベース。
ユーザー生成物向けテンプレート（`template-projects/ai-files/`）とは完全に別レイヤーであり、npm 公開 tarball には含めない。

## 4 層の役割分担

| 層      | 配置先                                                                                                              | 読み込み方式                                              | 責務                                                                        |
| :------ | :------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------- | :-------------------------------------------------------------------------- |
| Layer 1 | [`AGENTS.md`](../AGENTS.md)                                                                                         | 常時ロード（100 行以内）                                  | 絶対不変原則・主要コマンド・構成サマリー・ルーティング起点                  |
| Layer 2 | `.ai/`（本ディレクトリ）                                                                                            | タスク種別に応じたオンデマンドロード（各 200 行以内目安） | 設計構造・不変条件・API 契約・パターン・ADR・テスト・Pitfalls・ワークフロー |
| Layer 3 | `.agents/skills/`                                                                                                   | 該当定型作業時のみロード                                  | 依存更新・Git/PR 運用・npm リリースなどの実行手順書                         |
| Layer 4 | [`README.md`](../README.md) / [`README.ja.md`](../README.ja.md) / [`.docs/USAGE_GUIDE.md`](../.docs/USAGE_GUIDE.md) | Tier 2（必要箇所のみ部分参照）                            | 利用者・メンテナー向け正規ドキュメント                                      |

## SSoT 優先順位（記述が矛盾したとき）

1. **ユーザーの明示決定**（チャット・承認済み計画・PR レビューコメント）
2. **公開済み SemVer 契約**（`package.json` の `exports` / `bin`・公開型定義 [`types/index.ts`](../types/index.ts)）
3. **現行プロダクション実装**（[`src/index.ts`](../src/index.ts)・[`src/cli.ts`](../src/cli.ts)・[`scripts/copyTemplates.ts`](../scripts/copyTemplates.ts)）
4. **正規ドキュメント最新仕様**（`README.md` / `README.ja.md`）
5. **Git 履歴・Issue / PR 議論**
6. **`.ai/` 既存記述**（実装と乖離していれば `.ai/` 側を更新対象とする）

## ディレクトリ構成

```text
.ai/
├── README.md                 # 本ファイル（全体案内・SSoT 優先順位）
├── architecture.md           # モジュール境界・ビルドパイプライン・ワークスペース構造
├── invariants.md             # 破壊厳禁の不変条件（SemVer・梱包・テンプレート・セキュリティ・CI）
├── api-contract.md           # 公開 API・型・CLI オプション契約
├── patterns.md               # 内部設計パターン（EJS / ai-files / catalog / OS 互換）
├── decisions.md              # 主要設計判断（ADR 要約）
├── testing.md                # テスト構成・実行コマンド・検証ルール
├── pitfalls.md               # ドメイン別 Pitfalls 索引＆キーワード逆引き表
├── workflows/
│   ├── context-selection.md  # タスク種別ごとの最小ロード表
│   ├── doc-sync.md           # コード変更時のドキュメント同期ゲート
│   └── knowledge-feedback.md # Human-in-the-Loop 知見還元手順
└── pitfalls/
    ├── review-and-guardrails.md
    ├── packaging-and-types.md
    ├── public-api-semver.md
    ├── templates-and-gas.md
    ├── testing-and-runtime.md
    └── workflow-ci.md
```

## 記録すべきもの / 禁止するもの

- **記録すべきもの**: 実在コード・設定に基づく不変条件、再発防止価値の高いハマりどころ、複数ファイルに跨る設計契約。
- **記録禁止のもの**: 一時的なタスク進捗・作業ログ、認証情報・秘密鍵・実 `.env` 内容、ローカル固有の絶対パス（`file:///` リンクを含む）。

## 機械検証コマンド

```bash
pnpm run check:knowledge  # AGENTS.md / .ai / .agents/skills のパス・相対リンク実在検証
pnpm run check:doc-sync   # 変更ファイルに対するドキュメント同期ゲート
pnpm run pack:check       # pnpm pack --dry-run で tarball へのナレッジ未混入を確認
pnpm run lint:md          # Markdownlint による書式整合確認
```
