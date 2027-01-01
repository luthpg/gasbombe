# Architecture (`@ciderjs/gasbombe`)

`@ciderjs/gasbombe` は Google Apps Script（GAS）プロジェクトをスキャフォールドする Node.js CLI 兼 Programmatic API パッケージであり、同時に配布対象 11 テンプレート（`@gasbombe/*`）を pnpm workspace + Turborepo で開発・検証するモノレポ構成をとる。

## ランタイムとモジュール境界

- **対応ランタイム**: Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`（`package.json` `engines.node`）。ブラウザ・Edge ランタイム非対応（`node:fs/promises`, `node:child_process`, `node:path`, `node:url` を使用）。
- **パッケージ種別**: `"type": "module"`。`tsdown`（[`tsdown.config.ts`](../tsdown.config.ts)）により ESM と CJS の dual output を生成する。
- **依存関係方針**:
  - CLI 実行時必須 5 パッケージ（`@inquirer/prompts`, `commander`, `consola`, `ejs`, `glob`）は `dependencies` に宣言し、`tsdown.config.ts` の `deps.neverBundle` で外部化している。
  - `scripts/knowledge/` の検証スクリプトは Node.js 標準モジュールのみを使用し、新規依存を追加しない。

## ソース構成と責務

| パス                                                      | 責務                                                                                                                                                                              |
| :-------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`src/index.ts`](../src/index.ts)                         | ライブラリ公開エントリポイント。`generateProject`, `ProjectExistsError`, `OperationCancelledError` と型再エクスポートを提供（内部ユーティリティは `src/utils/runtime.ts` へ分離） |
| [`src/cli.ts`](../src/cli.ts)                             | CLI エントリポイント（`bin.gasbombe` → `dist/cli.cjs`）。`commander` で引数解析し、未指定項目を `@inquirer/prompts` で対話取得して `generateProject` を呼ぶ                       |
| [`types/index.ts`](../types/index.ts)                     | `PackageManager`, `TemplateType`, `ClaspOption`, `ProjectOptions` の型定義 SSoT                                                                                                   |
| [`scripts/copyTemplates.ts`](../scripts/copyTemplates.ts) | `template-projects/` と `pnpm-workspace.yaml` の `catalog` から `dist/templates/**/*.ejs` と `dist/catalog.json` を生成するビルド後段スクリプト                                   |
| [`scripts/knowledge/`](../scripts/knowledge)              | ルート AI ナレッジの参照整合（`check-knowledge-refs.ts`）とドキュメント同期（`check-doc-sync.ts`）を検証                                                                          |
| `template-projects/`                                      | 11 個の配布テンプレート実体（`@gasbombe/*`）＋ `common/` ＋ `ai-files/`（生成プロジェクト向け `.agents/` 断片）                                                                   |

## ビルド・生成パイプライン

`pnpm run build` は以下の 3 段階を直列実行する。

1. **`pnpm run tsc`**: [`tsconfig.json`](../tsconfig.json) に基づき `src/`, `types/`, `scripts/`, `tests/` を型チェック（`template-projects/` と `dist/` は除外）。
2. **`tsdown`**: [`tsdown.config.ts`](../tsdown.config.ts) に従い `src/index.ts` と `src/cli.ts` のみをバンドル。
   - 出力: `dist/index.{mjs,cjs,d.mts,d.cts}`, `dist/cli.{mjs,cjs,d.mts,d.cts}`（`.map` ファイルは公開 tarball へ混入させない）
   - `scripts/knowledge/*.ts` は `entry` 外のため `dist/` へ混入しない。
3. **`pnpm run generate`（`tsx scripts/copyTemplates`）**:
   - `pnpm-workspace.yaml` の `catalog` を `dist/catalog.json` へ書き出す。
   - `template-projects/` 配下を `dist/templates/` へコピーしつつ `.ejs` 拡張子を付与し、`package.json` の `name` を `<%= projectName %>`、`catalog:` 依存を実バージョンへ展開、`common_` 接頭辞を剥がす。
   - `TEMPLATE_AI_MAPPING` に従い `template-projects/ai-files/{base,server,spa,ciderjs,webhook,automation,sheet-db}` を各 `dist/templates/<name>/` へマージする。
   - `ciderjs/dgs` スキルはビルド時に同梱せず、CiderJS 系 6 テンプレート生成時に `--with-dgs` または対話プロンプト（既定 `No`）でオンデマンド導入する（失敗時はソフトスキップし、`hasDgsSkill` 変数で `.agents/AGENTS.md` の記述を切り替える）。

## 生成時フロー（`generateProject`）

1. `dist/catalog.json` を読み込み、`SERVER_ONLY_TEMPLATES` / `CIDERJS_TEMPLATES` から `isServerOnly` / `isCiderjs` を算出。
2. 出力先ディレクトリ検証（`"."` 時は非隠しファイルがあれば上書き確認、拒否時は `OperationCancelledError`、新規名時は既存なら `ProjectExistsError` を送出）。
3. `dist/templates/common` → `dist/templates/<templateType>` の順で全 `.ejs` を `ejs.render` して書き出す（後勝ちオーバーライド）。
4. `clasp` 設定（`create` / `list` / `input` / `skip`）、依存インストール（`install`）、Git 初期化（`git`）を実行する。

## ワークスペースと Turborepo

- [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) で `template-projects/*` と `.` をワークスペース化し、共通パッケージバージョンを `catalog:` で一元管理する。
- [`turbo.json`](../turbo.json) で `template-projects/*`（`@gasbombe/*`）の `generate`, `check`, `test`, `build`, `dev` 等をルートから並列実行できる（`pnpm run templates:verify` 等）。
