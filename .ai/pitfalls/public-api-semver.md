# Pitfalls: Public API & SemVer

`@ciderjs/gasbombe` の公開 API・CLI 契約・テンプレート追加時の破壊的変更に関する落とし穴。

## 新規 `TemplateType` 追加時の 6 箇所同期漏れ

- **NG**: `template-projects/<new>/` だけ作って、CLI・ジェネレーター・`copyTemplates.ts`・テストのいずれかを更新し忘れる。
- **OK**: 新テンプレート追加時は必ず以下をすべて同期更新する:
  1. [`types/index.ts`](../../types/index.ts): `TemplateType` ユニオン型
  2. [`src/cli.ts`](../../src/cli.ts): `-t` ヘルプ、`select` の `choices`、`templateTypes` バリデーション配列
  3. [`src/index.ts`](../../src/index.ts): `SERVER_ONLY_TEMPLATES` / `CIDERJS_TEMPLATES`
  4. [`scripts/copyTemplates.ts`](../../scripts/copyTemplates.ts): `TEMPLATE_AI_MAPPING`
  5. [`tests/templates.spec.ts`](../../tests/templates.spec.ts): `TEMPLATES`・`FRONTEND_TEMPLATES`・`TYPECHECK_COMMANDS`
  6. [`package.json`](../../package.json)（`:shortcut` スクリプト）、[`README.md`](../../README.md)、[`README.ja.md`](../../README.ja.md)
- **理由**: `src/cli.ts` の `templateTypes` に漏れると CLI から選択できず、`SERVER_ONLY_TEMPLATES` / `CIDERJS_TEMPLATES` に漏れると EJS の `isServerOnly` / `isCiderjs` が誤判定され生成物が壊れる。
- **参照**: [`../invariants.md`](../invariants.md), [`../api-contract.md`](../api-contract.md)

## `ejsData` 変数の名称変更・型変更による暗黙破壊

- **NG**: [`src/index.ts`](../../src/index.ts) の `ejsData`（`projectName`, `templateType`, `packageManager`, `biomeVersion`, `isServerOnly`, `isCiderjs`）のプロパティ名や既定型を無断で変更する。
- **OK**: 新しい条件分岐が必要な場合は既存キーを維持したまま新規キーを追加し、`tests/templates.spec.ts` で全テンプレートの EJS レンダリングを通過させる。
- **理由**: `template-projects/common/` や `template-projects/ai-files/` 内の複数 `.ejs` ファイルがこれらの変数名に直接依存しており、コンパイル時ではなく実行時の `ejs.render` で初めて `ReferenceError` になる。
- **参照**: [`../../src/index.ts`](../../src/index.ts), [`../api-contract.md`](../api-contract.md)

## CLI フラグの非対話実行（CI / スクリプト呼び出し）の破壊

- **NG**: `--skipInstall` や `--skipGit`、`-g false` を指定しているのに不要な対話プロンプトが起動する変更を入れる。
- **OK**: 非対話フラグ（`-n`, `-t`, `-c`, `-p`, `--skipInstall`, `--skipGit`, `-g`）の組み合わせ動作を [`tests/index.spec.ts`](../../tests/index.spec.ts) で維持確認する。
- **理由**: ユーザーや自動化スクリプトが `npx @ciderjs/gasbombe -n app -t server-ts -c skip --skipInstall --skipGit` のように非対話で実行するユースケースを壊すため。
- **参照**: [`../../src/cli.ts`](../../src/cli.ts), [`../../tests/index.spec.ts`](../../tests/index.spec.ts)

## `generateProject` の `process.exit` 挙動の不用意な変更

- **NG**: 既存ディレクトリ衝突時（`process.exit(1)`）や `"."` 確認キャンセル時（`process.exit(0)`）の挙動を、テスト契約と利用者の期待を確認せず例外スローへ変える。
- **OK**: 終了契約を変更する場合は SemVer の破壊的変更として事前合意を取り、[`tests/index.spec.ts`](../../tests/index.spec.ts) と [`../api-contract.md`](../api-contract.md) を同時更新する。
- **理由**: 既存単体テストおよび CLI ラッパーが `process.exit` 呼び出しを前提としているため。
- **参照**: [`../../src/index.ts`](../../src/index.ts), [`../../tests/index.spec.ts`](../../tests/index.spec.ts)

## バージョン更新時の `packages/create-gasbombe/package.json` 同期漏れ

- **NG**: ルート [`package.json`](../../package.json) の `version` だけを更新し、[`packages/create-gasbombe/package.json`](../../packages/create-gasbombe/package.json) の `version` を旧バージョンのまま放置する。
- **OK**: バージョンバンプ時は必ずルート [`package.json`](../../package.json) と [`packages/create-gasbombe/package.json`](../../packages/create-gasbombe/package.json) の両方を同じバージョンへ同期更新する（`dependencies["@ciderjs/gasbombe"]` は `"workspace:*"` のまま維持）。
- **理由**: [`.github/workflows/publish.yml`](../../.github/workflows/publish.yml) は公開時に `version` を上書き同期するが、リポジトリ上の `packages/create-gasbombe/package.json` が古いまま残ると、リリース作業やレビュー時にバージョン不整合による混乱・確認漏れを招く。
- **参照**: [`../../package.json`](../../package.json), [`../../packages/create-gasbombe/package.json`](../../packages/create-gasbombe/package.json), [`../../.github/workflows/publish.yml`](../../.github/workflows/publish.yml)
