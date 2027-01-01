# Public API & CLI Contract

`@ciderjs/gasbombe` の外部公開インターフェース契約。変更時は [`README.md`](../README.md)・[`README.ja.md`](../README.ja.md) および [`tests/index.spec.ts`](../tests/index.spec.ts) と必ず同期する。

## 1. パッケージエントリポイント（`package.json`）

- **Programmatic API (`"."`)**:
  - ESM: `./dist/index.mjs`（型: `./dist/index.d.mts`）
  - CJS: `./dist/index.cjs`（型: `./dist/index.d.cts`）
  - フォールバック型: `dist/index.d.ts`
- **CLI Subpath (`"./cli"`)**:
  - ESM: `./dist/cli.mjs`（型: `./dist/cli.d.mts`）
  - CJS: `./dist/cli.cjs`（型: `./dist/cli.d.cts`）— `create-gasbombe` ラッパーからの呼び出し用
- **CLI Binary (`bin.gasbombe`)**: `dist/cli.cjs`（`npx @ciderjs/gasbombe` / `pnpm dlx @ciderjs/gasbombe`）
- **最小 Node.js バージョン**: `>=22`

## 2. 公開型定義（[`types/index.ts`](../types/index.ts) / [`src/index.ts`](../src/index.ts) から再エクスポート）

```ts
export type PackageManager = "npm" | "pnpm" | "yarn";
export type TemplateType =
  | "server-ts"
  | "server-js"
  | "server-ciderjs"
  | "webhook"
  | "automation"
  | "react"
  | "react-ciderjs"
  | "sheet-db"
  | "vue"
  | "vue-ciderjs"
  | "html-js";
export type ClaspOption = "create" | "list" | "input" | "skip";

export interface ProjectOptions {
  projectName: string;
  packageManager: PackageManager;
  templateType: TemplateType;
  clasp: ClaspOption;
  claspProjectId?: string | undefined;
  install: boolean;
  git?: boolean;
}
```

## 3. 公開関数・定数（[`src/index.ts`](../src/index.ts)）

| シンボル               | シグネチャ                                                                                 | 契約・副作用                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| :--------------------- | :----------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generateProject`      | `(options: ProjectOptions) => Promise<void>`                                               | `dist/templates/common` + `dist/templates/<templateType>` を EJS 展開し、`.clasp-dev.json` 設定（2 環境用 `.clasp-dev.json` / `.clasp-prod.json` と `.env.dev` / `.env.prod` を配置。テンプレート展開時は既存の `.clasp*.json` / `.env*` を上書きせず保持し、`clasp` 指定時は `.clasp-dev.json` の `scriptId` のみ更新）・依存インストール・Git 初期化（既定 `git = true` 時は `.git` 未存在の場合のみ `git init` / `git add -A` / 初回 `git commit` を実行）を行う。既存ディレクトリ衝突時は `process.exit(1)`、`"."` で 1 ファイル以上存在する場合は警告と確認を表示しキャンセル時は `process.exit(0)` |
| `DEFAULT_CLASP_CONFIG` | `{ $schema, scriptId, rootDir: "dist" }`                                                   | `.clasp-dev.json` フォールバック用の既定 JSON テンプレート                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `fallbackClaspJson`    | `(outputDir: string, existingClaspJson: Record<string, unknown> \| null) => Promise<void>` | `clasp` 連携失敗時に既存 `.clasp-dev.json` を尊重しつつ `DEFAULT_CLASP_CONFIG` で補完書き出し                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `runCommand`           | `(command: string, args: string[], cwd: string, capture?: boolean) => Promise<string>`     | 子プロセスを実行。Windows では `shell: true`、終了コード非 0 で `Error` を reject                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `isWindows`            | `() => boolean`                                                                            | `process.platform === "win32"` を返す                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## 4. EJS テンプレート変数契約（`generateProject` 内部 → テンプレート）

テンプレート（`template-projects/**` および `template-projects/ai-files/**`）が依存する変数。名称変更・削除は破壊的変更となる。

| 変数             | 型               | 算出元                                                                                                                          |
| :--------------- | :--------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| `projectName`    | `string`         | `path.basename(outputDir)` を npm パッケージ名互換へ正規化した値（例: `apps/my-bot` → `my-bot`、`.` → カレントフォルダ名）      |
| `templateType`   | `TemplateType`   | `options.templateType`                                                                                                          |
| `packageManager` | `PackageManager` | `options.packageManager`                                                                                                        |
| `dlxCommand`     | `string`         | `packageManager` に応じた単発実行コマンド（`pnpm` → `pnpm dlx`、`yarn` → `yarn dlx`（v1 は `npx --yes`）、`npm` → `npx --yes`） |
| `biomeVersion`   | `string`         | `dist/catalog.json["@biomejs/biome"]` から `^` を除去（フォールバック `"2.0.0"`）                                               |
| `isServerOnly`   | `boolean`        | `server-ts`, `server-js`, `server-ciderjs`, `webhook`, `automation`                                                             |
| `isCiderjs`      | `boolean`        | `server-ciderjs`, `webhook`, `automation`, `react-ciderjs`, `sheet-db`, `vue-ciderjs`                                           |

## 5. CLI オプション契約（[`src/cli.ts`](../src/cli.ts)）

| オプション                        | 引数 / 既定値 | 挙動                                                                                                           |
| :-------------------------------- | :------------ | :------------------------------------------------------------------------------------------------------------- |
| `-v, --version`                   | —             | `package.json` の `version` を表示                                                                             |
| `-n, --name [projectName]`        | `""`          | `"."`、単一フォルダ名、または下位相対パス（例: `apps/my-app`）。`..`・絶対パスは不可。未指定時は対話入力       |
| `-p, --pkg [packageManager]`      | `""`          | `npm \| pnpm \| yarn`。`--skipInstall` かつ `clasp` が `create`/`list` 以外なら対話省略し `"npm"` 扱い         |
| `-t, --template [templateType]`   | `""`          | 11 種の `TemplateType`。不正値は `Error("Invalid project template")`                                           |
| `-c, --clasp [claspSetupCommand]` | `""`          | `create \| list \| input \| skip`。`input` 時は追加で Script ID を対話入力                                     |
| `--skipInstall`                   | `false`       | `generateProject` の `install` を `false` にする                                                               |
| `-g, --git [boolean]`             | `undefined`   | `true`/`"true"` で初期化、`false`/`"false"` でスキップ、未指定かつ `--skipGit` なしなら対話確認（既定 `true`） |
| `--skipGit`                       | `false`       | Git 初期化をスキップ（`--git` より優先）                                                                       |

- ユーザーがプロンプトを `Ctrl+C`（`SIGINT`）で中断した場合は `process.exit(0)` で正常終了する。
- **サブコマンド**:
  - `gasbombe env [env]`（`dev | prod`）: `.clasp-<env>.json` の `scriptId`、`.env.<env>` の `GAS_DEPLOYMENT_ID`、任意での `gh secret set` 登録を設定（`--script-id`, `--deployment-id`, `--github-secrets` / `--no-github-secrets`, `--include-clasprc`, `--repo`, `--force`, `--yes`）
  - `gasbombe deploy [env]`（既定 `dev`）: 既存 `GAS_DEPLOYMENT_ID` の上書き保護ガード付きで `clasp create-deployment` を実行し、取得した ID を `.env.<env>` へ安全に書き戻す（`-d/--description`, `--force`, `--github-secrets`, `--repo`, `--yes`）
  - `gasbombe update [env]`（既定 `dev`）: 環境変数または `.env.<env>` の `GAS_DEPLOYMENT_ID` を検証し、`clasp -P .clasp-<env>.json update-deployment <id>` を実行（`-d/--description`）

## 6. 非推奨・破壊的変更ポリシー

- 破壊的変更（公開関数シグネチャ変更・`TemplateType` 改名・CLI オプション削除・Node.js 最小バージョン引き上げ）は事前合意の上、SemVer に沿ったバージョン更新と `README.md` / `README.ja.md` の更新を同時に行う。
- `0.x` 期間中でも、既存ユーザーがスクリプトから呼んでいる CLI フラグや `generateProject` オプションの無断変更は避ける。
