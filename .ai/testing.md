# Testing & Verification Guide

`@ciderjs/gasbombe` のテスト構成と変更種別ごとの検証手順。

## テスト構成（[`vitest.config.ts`](../vitest.config.ts)）

ルート Vitest は `template-projects/` を `exclude` し、`tests/` 配下の 3 スイートを実行する（カバレッジ計測対象は `src/**/*.ts`）。

| ファイル                                                | 検証内容                                                                                                          | 実行コスト・特徴                                                                                                                                        |
| :------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`tests/index.spec.ts`](../tests/index.spec.ts)         | `generateProject`, `fallbackClaspJson`, `runCommand`, `isWindows`, CLI 引数/対話モックの単体テスト                | 高速（数秒）。モック中心で外部ネットワーク不要                                                                                                          |
| [`tests/commands.spec.ts`](../tests/commands.spec.ts)   | `env` / `deploy` / `update` サブコマンド、`.env` パーサ、`clasp` 解決、`dlxCommand` 判定の単体テスト              | 高速（数秒）。一時ディレクトリ + モック中心で外部ネットワーク不要                                                                                       |
| [`tests/templates.spec.ts`](../tests/templates.spec.ts) | 全 11 テンプレートの設定構文・Biome・ビルド・`tsc`/`vue-tsc`・Vite 起動・Vitest 単体テスト・`.agents/` 生成物検証 | 重量級（timeout 120s）。実テンプレートに対してサブプロセスを実行し、前後で `dist` / `src/generated` / `types/appsscript/client.ts` をクリーンアップする |

## テンプレート横断検証（Turborepo）

全 11 テンプレート（`@gasbombe/*`）自体のビルド・リント・型・単体テストを並列検証する場合は Turborepo スクリプトを使う。

```bash
pnpm run templates:verify    # generate -> check -> test -> build を全テンプレートで実行
pnpm run templates:test      # テンプレート内 Vitest のみ並列実行
pnpm run templates:check     # テンプレート内 Biome チェックのみ並列実行
pnpm run templates:build     # テンプレート内ビルドのみ並列実行
```

## 変更種別ごとの必須検証コマンド

### 1. 本体ロジック・CLI（`src/`, `types/`）変更時

```bash
pnpm run check:ci
pnpm run tsc
pnpm run build
pnpm exec vitest run tests/index.spec.ts
```

### 2. テンプレート・`copyTemplates.ts`・`ai-files/` 変更時

```bash
pnpm run check:ci
pnpm run lint:md
pnpm run build
pnpm run templates:verify
pnpm run test
```

> **注意**: `templates:verify` や `templates:build` の直後に `pnpm run build` を行うと、`vue-ciderjs` などに残った一時生成物（`src/generated/`, `types/appsscript/client.ts`）が `dist/templates/` へコピーされる恐れがある。公開前や tarball 検証前は `tests/templates.spec.ts` を実行するか一時生成物をクリーンしてから `pnpm run build` → `pnpm run pack:check` を実行する。

### 3. パッケージング・公開物確認（必須ゲート）

```bash
pnpm run build
pnpm run pack:check          # pnpm pack --dry-run
```

`pnpm pack --dry-run` の出力に以下が **含まれていないこと** を確認する:

- `AGENTS.md`, `.ai/`, `.agents/`, `scripts/`, `tests/`, `template-projects/`, `turbo.json`
- テンプレート内の一時生成物（`src/generated/`, `types/appsscript/client.ts`）

### 4. ナレッジ・ドキュメント変更時

```bash
pnpm run check:knowledge
pnpm run check:doc-sync
pnpm run lint:md
```

## CI とローカル環境の差異に関する注意

- `tests/templates.spec.ts` の Biome テストは `stderr` に `"error"` が含まれないことをアサートする。ローカルのサンドボックス環境等で `.npmrc` 読み取り警告が `stderr` へ出力されると偽陽性で落ちる場合があるため、その際は環境要因と実エラーを切り分けて確認する（詳細は [`.ai/pitfalls/testing-and-runtime.md`](./pitfalls/testing-and-runtime.md)）。
