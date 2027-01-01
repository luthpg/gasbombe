# tsconfig と型解決ルール (tsconfig-and-types)

本プロジェクトにおける TypeScript の設定方針と、型解決を正常に行うための重要なルールです。

---

## 🚨 Critical Constraints (エージェント遵守事項)

```text
<% if (templateType === 'html-js') { -%>
- ALWAYS keep `tsconfig.json` configured with `"allowJs": true` and `"types": ["node", "google-apps-script"]` for JS editor hints and GAS globals.
- ALWAYS place source code within directories listed in `tsconfig.json` `"include"` (`src`, `server`, `tests`, `types`).
<% } else { -%>
- ALWAYS keep GAS server code in `tsconfig.gas.json` scope (`lib: ["ES2022"]`, `types: ["google-apps-script"]`, no DOM/Node globals).
- ALWAYS place source code within directories listed in each tsconfig's `"include"` (<%= isServerOnly ? '`src`, `tests`, `types`' : '`src`, `server`, `tests`, `types`' %>).
<% } -%>
- ALWAYS use path aliases (`@/*` -> `./src/*`, `~/*` -> `./*`) instead of deeply nested relative imports.
```

---

## 1. `tsconfig` の構成と型解決方針

<% if (templateType === 'html-js') { -%>
本プロジェクト（JavaScript テンプレート）では、エディタ補完と GAS グローバル型解決のために単一の `tsconfig.json` を使用しています（Project References による分離はありません）。

- **`tsconfig.json`**（対象: `src/`, `server/`, `tests/`, `types/`, `./*.*js`）: `allowJs: true`、`checkJs: false`、`types: ["node", "google-apps-script"]`

> [!WARNING]
> **TypeScript の探索仕様上の注意**
> `compilerOptions.types` を明示指定すると、`node_modules/@types` 配下にある他の型定義の自動ロードが無効化されます。新規に型定義パッケージを追加・参照する際は、`tsconfig.json` の `types` 配列または `include` を確認してください。

<% } else { -%>

本プロジェクトでは、GAS サーバー・<%= isServerOnly ? 'ビルド設定（Node.js）' : 'フロントエンド（DOM）・ビルド設定（Node.js）' %>の型定義が混在しないよう、`tsconfig.json` の Project References で設定を分離しています。

- **`tsconfig.gas.json`**（GAS サーバーコード: <%= isServerOnly ? '`src/`, `tests/`, `types/`' : '`server/`, `tests/server/`, `types/`' %>）: `lib: ["ES2022"]`（DOM 除外）、`types: ["google-apps-script"]`
- **`tsconfig.node.json`**（ビルド・ツール設定: `rolldown.config.ts`, `vite.config.ts`, `vitest.config.ts` 等）: `lib: ["ES2023"]`、`types: ["node"]`
  <% if (!isServerOnly) { -%>
- **`tsconfig.app.json`**（クライアントコード: `src/`, `tests/src/`, `types/`）: `lib: ["ES2022", "DOM", "DOM.Iterable"]`、`types: ["vite/client"]`（`google-apps-script` を含めない）
  <% } -%>

> [!WARNING]
> **TypeScript の探索仕様上の注意**
> `compilerOptions.types` を明示指定すると、`node_modules/@types` 配下にある他の型定義の自動ロードが無効化されます。これにより `tsconfig.gas.json` 側へ DOM / Node の型が混入するのを防いでいます。新規に型定義パッケージを追加・参照する際は、対象の `tsconfig.*.json` の `types` 配列または `include` を確認してください。

<% } -%>

---

## 2. `include` への必須ディレクトリの包含

プロジェクト内のファイルは、必ず `tsconfig` の `include` に指定されたディレクトリ配下に配置してください。

一般的な指定例:

```json
{
  "include": ["src", "tests", "server", "types"]
}
```

### 特に重要な注意点

<% if (isCiderjs && !isServerOnly) { -%>

- **`types` ディレクトリ**:
  `gasnuki` の自動生成ファイル（`types/appsscript/client.ts`）はここに出力されます。これが `include` から外れると、型推論が失われ、ビルドエラーの原因になります。

<% } -%>

- **新規ファイル追加時**:
  スクリプトやヘルパー関数を追加する際は、必ず `src/` または `server/` 配下に作成し、未登録の新規トップレベルディレクトリに直接配置しないようにしてください。

---

## 3. パスエイリアス

プロジェクトでは以下のパスエイリアスが設定されています。相対パスの過度なネスト（`../../../`）を避け、エイリアスを活用してください。

- `@/*` → `./src/*`
- `~/*` → `./*`
