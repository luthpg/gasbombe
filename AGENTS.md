# Project Rules & System Instructions

本ファイルは `@ciderjs/gasbombe` 本体（リポジトリルート）開発の常時ロード規約である。
`template-projects/` 配下（ユーザー生成物向けテンプレート）へ本ナレッジ基盤を持ち込んではならない。

## 0. Core Guardrails（絶対不変原則）

- **`main` 直接コミット・プッシュ禁止**: 必ず最新 `origin/main` からトピックブランチを切り、PR 経由でマージする。
- **提案と合意の分離（先走り実装禁止）**: 調査・相談・方針変更（replan）・公開 API の破壊的変更・外部 AI レビュー指摘対応時は、分析と方針案の提示で停止し、ユーザーの明示承認後に着手する。
- **Public API & SemVer 保護**: `package.json` の `exports` / `bin`・公開関数シグネチャ・公開型・CLI オプションの破壊的変更は、明示合意と移行方針なしに行わない。
- **テスト失敗時の実装独断改変禁止**: まずテスト側と仕様契約を確認し、実装変更が必要な場合は事象・原因・修正案を報告して合意を得る。
- **Tarball クリーン性（公開物汚染禁止）**: `AGENTS.md`, `.ai/`, `.agents/`, `scripts/`, `tests/`, `template-projects/` を npm 公開物へ混入させない。`package.json` の `"files"` ホワイトリストを SSoT とする。
- **Single Source of Truth & KISS**: 冗長な互換ラッパーや二重実装を避け、公開境界を `src/index.ts`・`src/cli.ts`・`package.json` `exports` に一本化する。
- **コード規約**: Biome ルールに従い、比較は厳密等価（`===` / `!==`）を用いる（ただし `x == null` / `x != null` の nullish 比較は許容）。
- **機密ファイル閲覧・編集禁止**: 実運用・認証情報を含む `.env` / `.env.*` / `.npmrc` は閲覧・編集しない（テンプレート雛形のプレースホルダーを除く）。
- **コミット前ゲート**: `check:ci`・`lint:md`・`tsc`・`build`・`test`・`pack:check` に加え、`check:knowledge` と `check:doc-sync` を通過させる。

## 1. Environment & Verification Commands

- **Package Manager / Runtime**: `pnpm` / Node `>=22`（CI は Node 24）。
- **主要コマンド**:
  - `pnpm run tsc` — ルート TypeScript 型チェック（`tsc --noEmit`）
  - `pnpm run check:ci` / `pnpm run check` — Biome リント＆フォーマット検証・修正
  - `pnpm run lint:md` — Markdownlint 検証
  - `pnpm run build` — `tsc` → `unbuild` → `tsx scripts/copyTemplates`（`dist/` + `dist/templates/` 生成）
  - `pnpm run test` — ルート Vitest（`tests/index.spec.ts` + `tests/templates.spec.ts`）
  - `pnpm run templates:verify` — Turborepo で全 `@gasbombe/*` の `generate` / `check` / `test` / `build` を実行
  - `pnpm run pack:check` — `pnpm pack --dry-run` による公開 tarball 内容確認
  - `pnpm run check:knowledge` — ナレッジ内パス・相対リンク実在検証
  - `pnpm run check:doc-sync` — 変更コードに対するドキュメント同期チェック

## 2. Package Structure

```text
.
├── AGENTS.md                 # 常時ロード起点（本ファイル・100行以内）
├── .ai/                      # オンデマンド知識ベース（本体開発向け）
├── .agents/skills/           # ルート定型作業スキル
├── src/                      # 公開ライブラリ本体 (index.ts) & CLI (cli.ts)
├── types/                    # 公開型定義 (index.ts)
├── scripts/                  # テンプレートコピー・ナレッジ機械検証スクリプト
├── tests/                    # ルート単体・テンプレート統合テスト
└── template-projects/        # 配布テンプレート群 (@gasbombe/*) と ai-files/
```

## 3. Context Selection & Skills（オンデマンド読み込み）

- **タスク着手時**: 必ず [`.ai/workflows/context-selection.md`](./.ai/workflows/context-selection.md) で該当タスク種別の最小限の `.ai/` ファイルのみを参照し、応答冒頭で「**【タスク種別】〇〇（参照: `.ai/...`）**」を宣言する。
- **ドキュメント同期**: 実装・設定変更後は [`.ai/workflows/doc-sync.md`](./.ai/workflows/doc-sync.md) に従い同期確認する。
- **知見還元（Human-in-the-Loop）**: 普遍的知見を得たら独断で書かず、[`.ai/workflows/knowledge-feedback.md`](./.ai/workflows/knowledge-feedback.md) に従い草案提示・合意後に `.ai/pitfalls/` へ追記する。
- **専門スキル**:
  - 依存関係一括更新（Vue TS 5.x 保護含む）: [`.agents/skills/update-dependencies/SKILL.md`](./.agents/skills/update-dependencies/SKILL.md)
  - ブランチ・PR・レビュー対応運用: [`.agents/skills/pr-and-git-workflow/SKILL.md`](./.agents/skills/pr-and-git-workflow/SKILL.md)
  - npm パッケージ公開・リリース前確認: [`.agents/skills/npm-release-workflow/SKILL.md`](./.agents/skills/npm-release-workflow/SKILL.md)

## 4. `AGENTS.md` 編集指針（トークン効率・SSoT 維持）

1. **行数上限（100 行以内）**: 常時ロードされるため肥大化を防ぐ。
2. **記載範囲の限定**: 全タスク共通の絶対禁止事項・主要コマンド・構成サマリー・ルーティング起点のみを置く。
3. **二重記載禁止**: API 契約・梱包規約・障害事例は `.ai/` または `.agents/skills/` へ分離し 1 行リンクのみ置く。
4. **編集後検証**: 編集後は必ず `pnpm run check:knowledge` と `pnpm run lint:md` を実行する。
