# Pitfalls: Review & Guardrails

外部レビュー対応・ドキュメント記述・コード品質ガードレールに関する落とし穴。

## 外部 AI レビュー（CodeRabbit 等）への盲従禁止

- **NG**: 外部 AI レビューの指摘を検証せずすべて修正実装する（例: GAS Web App の `doPost` で 429/503 レスポンスを返させる提案、実行時間 6 分制限を無視したキュー実装の強制）。
- **OK**: 各指摘を「実在コード・GAS 仕様・スコープ」の観点でトリアージし、誤認や過剰設計は明確な根拠とともに却下案を提示し、ユーザー合意後に修正へ進む。
- **理由**: 外部 AI は Node.js/Express の常識を GAS 環境へ誤適用したり、テンプレートの KISS 原則を超える過剰抽象を提案したりする傾向がある。
- **参照**: [`../invariants.md`](../invariants.md), [`./templates-and-gas.md`](./templates-and-gas.md)

## リポジトリ内 Markdown への `file:///` 絶対パス混入

- **NG**: `AGENTS.md`, `.ai/**/*.md`, `.agents/skills/**/*.md` のリンクに `file:///c:/Users/...` などのローカル絶対パスを書く。
- **OK**: リポジトリ内の Markdown ファイル間リンクは必ず相対パス（例: `../invariants.md`, `./.ai/workflows/context-selection.md`）で記述する。
- **理由**: ローカルマシン固有パスは他環境・GitHub 上で壊れ、`pnpm run check:knowledge` でも参照エラーとして検知される。
- **参照**: [`../../scripts/knowledge/check-knowledge-refs.ts`](../../scripts/knowledge/check-knowledge-refs.ts)

## Markdownlint と EJS 条件分岐の衝突

- **NG**: テンプレート配下の Markdown（`.agents/AGENTS.md` 等）で、EJS の `<% if ... { %>` 分岐ごとに同じ番号リスト（例: `4.`）や同階層の同名見出し（`### テンプレート固有スキル`）を重複させる。
- **OK**: 番号付きリストの連続性と兄弟見出し名の一意性を保ち、`pnpm run lint:md` でゼロエラーを確認する（見出しは `### Webhook 固有スキル` のように具体名で分ける）。
- **理由**: [`.markdownlint-cli2.jsonc`](../../.markdownlint-cli2.jsonc) は `MD024 (siblings_only: true)` と `MD029` を有効にしており、EJS 分岐を無視して静的解析されるため CI の `lint:md` が失敗する。
- **参照**: [`../../.markdownlint-cli2.jsonc`](../../.markdownlint-cli2.jsonc)

## 比較演算子と Biome ルールの逸脱

- **NG**: `==` / `!=` を非 nullish 値に使う、または Biome の import 整列・フォーマットを確認せずにコミットする。
- **OK**: 厳密等価（`===` / `!==`）を徹底し（`x == null` / `x != null` のみ許容）、コミット前に `pnpm run check:ci` を通す。
- **理由**: ルート CI は `biome ci` を厳格ゲートとして実行しており、フォーマット差分やルール違反 1 件で即失敗する。
- **参照**: [`../../biome.json`](../../biome.json)

## ルート AI ナレッジの `template-projects/` 持ち込み

- **NG**: `@ciderjs/gasbombe` 本体向けの `.ai/` や `scripts/knowledge/` を `template-projects/*` 内部にも複製・導入する。
- **OK**: 本体向け AI ナレッジはリポジトリルートのみに限定し、ユーザー生成物向けの軽量ルール/スキルは `template-projects/ai-files/` 側で管理する。
- **理由**: 配布テンプレートを不必要に肥大化させ、ユーザーの GAS プロジェクトに OSS メンテナー用スクリプトが混入するのを防ぐため。
- **参照**: [`../decisions.md`](../decisions.md)
