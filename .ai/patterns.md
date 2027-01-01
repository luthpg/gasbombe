# Internal Design Patterns

`@ciderjs/gasbombe` 本体のソースおよびビルドスクリプトで採用している標準パターン。

## 1. テンプレート分類フラグの Set 一元管理

[`src/index.ts`](../src/index.ts) では、テンプレート種別ごとの性質を `if` 文字列分岐ではなく `ReadonlySet<TemplateType>` に集約している。

- `SERVER_ONLY_TEMPLATES`: `server-ts`, `server-js`, `server-ciderjs`, `webhook`, `automation`
- `CIDERJS_TEMPLATES`: `server-ciderjs`, `webhook`, `automation`, `react-ciderjs`, `sheet-db`, `vue-ciderjs`

新しいテンプレートを追加するときは、EJS 側でテンプレート名をハードコードする前に `isServerOnly` / `isCiderjs` で表現できないか検討する。固有分岐が必要な場合のみ `templateType === "..."` を用いる。

## 2. `common` + 固有テンプレートの 2 段階オーバーレイと `common_` 接頭辞

- [`scripts/copyTemplates.ts`](../scripts/copyTemplates.ts) は `template-projects/common/common_*` をコピーする際に `common_` 接頭辞を剥がし、末尾が `.ejs` でない場合のみ `.ejs` を付与する（例: `common_biome.json.ejs` → `dist/templates/common/biome.json.ejs`）。
  - 理由: `template-projects/common/` に置いた設定ファイルがリポジトリ自身のツール（Biome / Git）に誤認識されるのを防ぐため。
- 実行時、`generateProject()` は `dist/templates/common` → `dist/templates/<templateType>` の順に書き出すため、個別テンプレート側で同名ファイルを置けば自然に上書きできる。

## 3. `ai-files` モジュールの合成マッピング（`TEMPLATE_AI_MAPPING`）

ユーザー生成物向け `.agents/` 資産は `template-projects/ai-files/` にモジュール分割されており、[`scripts/copyTemplates.ts`](../scripts/copyTemplates.ts) の `TEMPLATE_AI_MAPPING` で合成する。

| 対象テンプレート               | マージするモジュール                                                                              |
| :----------------------------- | :------------------------------------------------------------------------------------------------ |
| `common`                       | `base`（全テンプレート共通の `.agents/AGENTS.md`, 共通 rules/skills, 各エージェント入口ファイル） |
| `server-js`                    | `server`                                                                                          |
| `server-ts`                    | `server`, `tsconfig`                                                                              |
| `server-ciderjs`               | `server`, `tsconfig`, `ciderjs`                                                                   |
| `webhook`                      | `server`, `tsconfig`, `webhook`                                                                   |
| `automation`                   | `server`, `tsconfig`, `automation`                                                                |
| `react`, `vue`, `html-js`      | `spa`, `tsconfig`                                                                                 |
| `react-ciderjs`, `vue-ciderjs` | `spa`, `tsconfig`, `ciderjs`, `ciderjs-spa`                                                       |
| `sheet-db`                     | `spa`, `tsconfig`, `ciderjs`, `ciderjs-spa`, `sheet-db`                                           |

- `copyAiFilesRecursively` はすでに `.ejs` で終わるファイルには二重付与しない。
- `ciderjs/dgs` スキルはビルド時同梱せず、CiderJS 系 6 テンプレート生成時に `--with-dgs` / 対話プロンプト（既定 `No`）でオンデマンド導入する（失敗時はソフトスキップし、`base/.agents/AGENTS.md` の `hasDgsSkill` 分岐で案内有無を切り替える）。
- `template-projects/ai-files/` 内の Markdown には EJS タグ（`<% if (...) { %>`）が含まれるため、[`tests/templates.spec.ts`](../tests/templates.spec.ts) のように EJS レンダリング後の出力も検証する。

## 4. `catalog:` バージョン展開パターン

- 開発時は [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) の `catalog:` で全テンプレート共通パッケージを一元管理する。
- ビルド時（`scripts/copyTemplates.ts` の `processPackageJson`）に各テンプレートの `package.json` 内の `"catalog:"` を実バージョンへ解決し、同時に `"name"` を `"<%= projectName %>"` へ書き戻す。
- `catalog` に未登録のパッケージへ `"catalog:"` を指定した場合は警告を出してそのまま残るため、ビルド出力の警告を見逃さない。

## 5. `clasp` セットアップのフォールバック設計

[`src/index.ts`](../src/index.ts) の `handleClaspSetup` は、`clasp status`・`create`・`list` のいずれかが失敗してもプロジェクト生成全体をクラッシュさせず、`fallbackClaspJson()` で既存 `.clasp-dev.json` の設定を保持したままプレースホルダーを書き出して完了させる。外部ツール（認証状態やネットワーク）に依存する処理はフォールバック＋明確な次アクション案内を返すのが基本パターン。

## 6. クロスプラットフォームコマンド実行

- 本体の [`runCommand`](../src/index.ts) は Windows のみ `shell: true` を付与する（`npm`/`pnpm`/`npx` が `.cmd` ラッパーのため）。
- 検証スクリプト（`scripts/knowledge/*.ts`）では引数にユーザー入力や空白パスが入り得るため、シェルを介さず `execFileSync("git", [...args])` を使用する。
- テンプレート内スクリプトでサブスクリプトを呼ぶ場合は `node --run` を使用し、`deploy:*` / `update:*` は生成時パッケージマネージャに応じた `<%= dlxCommand %> @ciderjs/gasbombe deploy|update <dev|prod>` 経由で、本体 CLI の `src/utils/clasp.ts` からローカル `@google/clasp` をシェルを介さず直接起動する。
