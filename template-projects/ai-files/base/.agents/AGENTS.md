# <%= projectName %> - AI Agent 開発ガイド

このプロジェクトは、Google Apps Script (GAS) 向けの開発環境（[Gasbombe](https://ciderlabs.link/docs/gasbombe) により生成）です。
AI Coding Agent（Gemini, Codex, Claude Code, Cursor, Copilot 等）は、本ドキュメントおよび `.agents/rules/` に記載された制約とワークフローを必ず遵守してください。

---

## 🚨 Critical Constraints (エージェント遵守事項)

```text
- NEVER use Node.js runtime modules (fs, path, http, crypto, child_process, etc.) in server code.
- NEVER use browser DOM globals (window, document, localStorage) in server code.
- NEVER use standard fetch() for GAS backend calls on client side (use gasnuki / google.script.run).
- NEVER access Spreadsheet cells in loops (ALWAYS use getValues() / setValues() for batching).
- ALWAYS use strict equality (=== and !==), excluding nullish checks (== null and != null).
- ALWAYS use `import type` for type-only imports (verbatimModuleSyntax: true).
<% if (templateType !== 'server-js') { -%>
- ALWAYS place code inside directories included in tsconfig (<%= isServerOnly ? 'src, tests, types' : 'src, server, tests, types' %>).
<% } -%>
```

---

## 1. プロジェクト基本コマンド

| コマンド                             | 説明                                                                                                                                     |
| :----------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check` / `pnpm run check`   | Biomeによるリント & フォーマット修正<%= isCiderjs ? '（`@ciderjs/gasalarm` 内包・コミット前に必ず実行）' : '（コミット前に必ず実行）' %> |
| `npm test` / `pnpm test`             | Vitestによる単体テスト実行<%= isCiderjs ? '（`@ciderjs/vitest-plugin-gas-mock` 内包）' : '' %>                                           |
| `npm run build` / `pnpm run build`   | プロジェクトの完全ビルド（型チェック、バンドル処理）                                                                                     |
| `npm run push` / `pnpm run push`     | `dev` 環境への GAS スクリプト反映（`push:dev` のエイリアス、本番は `push:prod`）                                                         |
| `npm run deploy` / `pnpm run deploy` | `dev` 環境の新規 GAS デプロイ作成（`deploy:dev` のエイリアス、本番は `deploy:prod`）                                                     |
| `npm run update` / `pnpm run update` | `dev` 環境の既存デプロイ更新（`.env.dev` と `.clasp-dev.json` を使用、本番は `update:prod`）                                             |

<% if (isCiderjs) { -%>
| `pnpm run auth <owner/repo>` | `dev` 環境用の認証情報・`.clasp-dev.json` を GitHub Secrets に登録（`auth:dev` 相当、本番は `auth:prod`） |
<% } -%>

---

## 2. コア制約とアーキテクチャ原則

### (1) GAS サンドボックス制約

- サーバーサイドのコードは Node.js ではなく Google Apps Script (V8) 上で実行されます。
- `fs`, `path`, `http`, `crypto`, `child_process` 等の **Node.js 組み込みモジュールは絶対に使用できません**。
- `window`, `document` 等のブラウザ API はサーバーコード内では使用できません。
- **外部 npm ライブラリについて**: `dayjs`, `zod` など、Node.js / ブラウザ固有 API に依存しない「純粋な JavaScript ロジックのみのライブラリ」は、Rolldown / Vite によるビルド時にバンドルすることで GAS 上でも使用可能です。
- **対象ファイル（スタンドアロン GAS 標準）**: Gasbombe が生成するプロジェクトは原則 **スタンドアロン GAS（`clasp create --type standalone`）** を前提としています。スプレッドシート等の外部リソースには `ScriptProperties` に保存した ID を用いて `SpreadsheetApp.openById(id)` でアクセスし、`DocumentProperties` / `DocumentLock` / `DocumentCache` / `getActiveSpreadsheet()` には依存しない設計を優先してください。
- 詳細は [rules/gas-constraints.md](rules/gas-constraints.md) を参照してください。

### (2) コーディング規約 (Biome & TypeScript)

- リント・フォーマットは Biome<%= isCiderjs ? '（GAS 向け静的検査プラグイン `@ciderjs/gasalarm` 組み込み済み）' : '' %>のルールに従います。
- 常に厳格等価演算子（`===` / `!==`）を使用してください（nullish 比較 `== null` / `!= null` のみ例外）。
- TypeScript 5.8+ の `verbatimModuleSyntax: true` を採用しているため、型のみのインポートには必ず `import type { ... }` を使用してください。
- 詳細は [rules/coding-style.md](rules/coding-style.md) を参照してください。

<% if (templateType !== 'server-js') { -%>

### (3) tsconfig と型解決ルール

<% if (templateType === 'html-js') { -%>

- 単一の `tsconfig.json`（`"allowJs": true`・`"types": ["node", "google-apps-script"]`）でエディタ補完と GAS グローバル型解決を行っています。
- 新規ファイルを作成する際は、必ず `include` に含まれるディレクトリ（`src`, `server`, `tests`, `types`）に配置してください。
  <% } else { -%>
- `tsconfig.gas.json`（GAS サーバー向け）では `"lib": ["ES2022"]`（DOM 除外）・`"types": ["google-apps-script"]` を指定し、<%= isServerOnly ? 'ビルド設定（`tsconfig.node.json`）' : 'フロントエンド（`tsconfig.app.json`）やビルド設定（`tsconfig.node.json`）' %>と分離しています。
- 新規ファイルを作成する際は、必ず各 `tsconfig` の `include` に含まれるディレクトリ（<%= isServerOnly ? '`src`, `tests`, `types`' : '`src`, `server`, `tests`, `types`' %>）に配置してください。
  <% } -%>
- 詳細は [rules/tsconfig-and-types.md](rules/tsconfig-and-types.md) を参照してください。
  <% } -%>
  <% if (templateType === 'webhook') { -%>

### (4) Webhook Bot 固有アーキテクチャ規約

- `doGet` / `doPost` 分岐、型安全な `PropertiesService`、`LockService` 排他制御、JSON 返却ヘルパー、および GAS Web App の制約（リクエストヘッダー取得不可・HTTP ステータスコード固定）については、[rules/webhook-architecture.md](rules/webhook-architecture.md) を必ず参照してください。
  <% } else if (templateType === 'automation') { -%>

### (4) 自動化・定期バッチ固有アーキテクチャ規約

- 重複防止つきトリガー登録、セルフクリーニング設計、実行時間ガード付きバッチ処理、およびエラー通知フックについては、[rules/automation-architecture.md](rules/automation-architecture.md) を必ず参照してください。
  <% } else if (templateType === 'sheet-db') { -%>

### (4) Sheet-DB 固有アーキテクチャ規約

- スタンドアロン GAS Web アプリ前提の `ScriptProperties`（`SHEET_DB_SPREADSHEET_ID`）+ `SpreadsheetApp.openById` 接続、`SheetRegistry`（`sheetId` + A1 マーカー）によるシート解決、非表示 1 行目 (`Col_*`) と A 列 (`Row_header`) による動的マッピング、DB シート全セル書式 `"@"`（文字列）強制、Dry-Run Diff → 擬似トランザクション、45,000 文字分割・1,000 万セルクォータ保護については、[rules/sheet-db-architecture.md](rules/sheet-db-architecture.md) を必ず参照してください。
  <% } -%>

---

## 3. 定型タスク（Agent Skills）

定型作業を実行する際は、`.agents/skills/` 内の手順書を参照・実行してください。

1. **単体テストの作成・実行**: [skills/gas-test/SKILL.md](skills/gas-test/SKILL.md)
   <%= isCiderjs ? ' - `@ciderjs/vitest-plugin-gas-mock` を使用した型安全な GAS API モック作成。' : ' - Vitest による GAS API モック作成と単体テスト実行。' %>
2. **ビルド & Push**: [skills/gas-build-and-push/SKILL.md](skills/gas-build-and-push/SKILL.md)
   - `check` → `test` → `build` → `clasp push` の検証・トラブルシュート。
3. **デプロイ & CI/CD**: [skills/gas-deploy/SKILL.md](skills/gas-deploy/SKILL.md)
   <%= isCiderjs ? ' - `@ciderjs/clasp-auth` による 2 環境（`dev` / `prod`）GitHub Actions 連携。' : ' - GitHub Actions での `CLASPRC_JSON` / `.clasp-dev.json` / `.clasp-prod.json` シークレットを使った CI/CD 連携。' %>
   <% if (isCiderjs) { -%>
   <% if (locals.hasDgsSkill) { -%>
4. **GAS 外部ライブラリ & 型定義管理 (`dgs`)**: [skills/dgs/SKILL.md](skills/dgs/SKILL.md)
   - `appsscript.json` への GAS 外部ライブラリ追加と、サーバー側 TypeScript グローバル型定義（`.d.ts`）の配置・同期（`@google/clasp` ログイン前提）。汎用 JS ライブラリは Rolldown バンドル（`npm` / `pnpm`）を優先。
     <% } else { -%>
5. **GAS 外部ライブラリ & 型定義管理 (`dgs`)**: 未導入（必要な場合は `<%= locals.dlxCommand || 'npx --yes' %> skills add ciderjs/dgs --skill dgs --agent codex --copy -y` で追加できます）
   <% } -%>
   <% } -%>
   <% if (templateType === 'webhook') { -%>

### Webhook 固有スキル

- **Webhook ハンドラの追加**: [skills/gas-add-webhook-handler/SKILL.md](skills/gas-add-webhook-handler/SKILL.md)
  - ルート追加、プロパティスキーマ拡張、排他制御、テスト作成。
    <% } else if (templateType === 'automation') { -%>

### 自動化固有スキル

- **自動化ジョブの追加**: [skills/gas-add-automation-job/SKILL.md](skills/gas-add-automation-job/SKILL.md)
  - バッチ/イベントジョブ実装、重複防止トリガー登録、エラー通知テスト作成。
    <% } else if (templateType === 'sheet-db') { -%>

### Sheet-DB 固有スキル

- **台帳カラムの追加**: [skills/sheet-db-add-column/SKILL.md](skills/sheet-db-add-column/SKILL.md)
- **マスタ種別・項目の追加**: [skills/sheet-db-add-master/SKILL.md](skills/sheet-db-add-master/SKILL.md)
- **バリデーションルールの追加**: [skills/sheet-db-add-rule/SKILL.md](skills/sheet-db-add-rule/SKILL.md)
- **ロール認可（メール許可リスト / Google グループ判定）の追加**: [skills/sheet-db-add-auth/SKILL.md](skills/sheet-db-add-auth/SKILL.md)
  <% } -%>

---

## 4. やってはいけないアンチパターン

AI Agent が最も起こしやすいミス（スプレッドシートのループ内セルアクセス、手動モックの自作、`export default` の多用等）については、[rules/antipatterns.md](rules/antipatterns.md) を必ず確認してください。
