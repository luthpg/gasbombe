# Pitfalls: Templates & GAS Constraints

配布テンプレート群（`template-projects/*` および `template-projects/ai-files/*`）の保守と Google Apps Script 特有の制約に関する落とし穴。

## Vue テンプレートでの `typescript@7` 誤アップグレード

- **NG**: `pnpm -r update -L` を直接実行し、`template-projects/vue` と `template-projects/vue-ciderjs` の `"typescript"` を `^7.x` へ上げてしまう。
- **OK**: 依存更新は必ず `pnpm run up:templates` または `pnpm run up:all` を使用し、Vue 系テンプレートは `"typescript": "^5.8.3"` を維持しつつサーバー型チェック用 `"@typescript/v7"` を `catalog.typescript` に同期する。
- **理由**: `vue-tsc` がまだ TypeScript 7 系に未対応であり、`vue-tsc -b` が失敗する。
- **参照**: [`../../.agents/skills/update-dependencies/SKILL.md`](../../.agents/skills/update-dependencies/SKILL.md), [`../decisions.md`](../decisions.md)

## `cross-var` / `shell: true` による `core-js@2` 汚染と脆弱性リスク

- **NG**: テンプレートの `package.json` で `cross-var` や `dotenv-cli` を導入する、または `execFileSync(..., { shell: true })` で環境変数をシェル経由に渡す。
- **OK**: サブスクリプト呼び出しは `node --run` を用い、`deploy` / `update` 系スクリプトは `<%= dlxCommand %> @ciderjs/gasbombe deploy|update <dev|prod>` 経由で本体 CLI（[`../../src/commands/update.ts`](../../src/commands/update.ts)・[`../../src/utils/clasp.ts`](../../src/utils/clasp.ts)）の `.env.<env>` パース・形式バリデーション・`shell: false` による `@google/clasp -P .clasp-<env>.json` 直接起動（ローカル `node_modules/@google/clasp` 優先、未導入時は PATH 上の `clasp` 実行ファイル／Windows `.cmd` シムの Node.js エントリポイントを解決して起動）を使用する。
- **理由**: `cross-var@1.1.0` は Babel 6 経由で EOL 済みの `core-js@2.6.12` を引き込み pnpm v10+/v12 でビルドスクリプト警告・エラーを起こすため。また `shell: true` はコマンドインジェクションおよび Node `DEP0190` 警告の原因になる。
- **参照**: [`../invariants.md`](../invariants.md)

## GAS Web App の HTTP ステータス制約（200 固定）の誤認

- **NG**: `webhook` テンプレートの `doPost` で 401/429/503 などの非 2xx ステータスを返そうとする、または GAS 単体で複雑な非同期キューを実装しようとする。
- **OK**: GAS `ContentService` は HTTP ステータスコードを任意指定できない前提で、JSON ボディの `{ ok: false, error }` とミドルウェア認証（`createSharedTokenMiddleware`）で設計する。高トラフィック耐性が必要な場合は前段プロキシ／キュー併用のドキュメント案内にとどめる。
- **理由**: Google Apps Script Web App は仕様上 HTTP 200（またはリダイレクト）を返し、実行時間も 6 分上限があるため。
- **参照**: [`./review-and-guardrails.md`](./review-and-guardrails.md)

## GAS トリガーの同時作成上限（20 件）と所有者スコープ

- **NG**: `automation` テンプレートで `ScriptApp.getProjectTriggers().length === 0` になっただけで共有リセットフラグ（`TRIGGER_RESET_FLAG`）を無条件削除する、またはトリガー上限を確認せず再作成する。
- **OK**: `ScriptApp.getProjectTriggers()` は「実行ユーザー所有のトリガーのみ」を返す仕様と 1 ユーザー・1 スクリプトあたり上限 20 件（警告閾値 18 件）を踏まえ、共有フラグは明示解除（`clearTriggerResetFlag`）を既定とする。
- **理由**: マルチユーザー環境で 1 人目のトリガーが 0 件になった瞬間に共有フラグを消すと、他ユーザーのトリガーが停止されず残存する。
- **参照**: [`../patterns.md`](../patterns.md)

## テンプレート内 `.agents/AGENTS.md` の二重 `.agents/` パス

- **NG**: `template-projects/ai-files/base/.agents/AGENTS.md` の中から `.agents/rules/...` のようにリンクを書く。
- **OK**: ファイル自身が `.agents/` 直下に配置されるため、`rules/...`・`skills/...` の相対パスで統一する。
- **理由**: 相対解決時に `.agents/.agents/rules/...` を指してしまいリンク切れになる。
- **参照**: [`../../tests/templates.spec.ts`](../../tests/templates.spec.ts)

## 正規表現による ReDoS（CodeQL 指摘事例）

- **NG**: パス正規化等で `str.replace(/^\/+|\/+$/g, "")` のような多項式バックトラックを起こし得る正規表現をテンプレートコードへ書く。
- **OK**: 先頭・末尾の文字除去はインデックス走査（`trimSlashes` 等）の線形時間実装を使う。
- **理由**: GitHub CodeQL の `js/polynomial-redos` チェックで即座にアラート・CI 失敗となる。
- **参照**: [`../invariants.md`](../invariants.md)
