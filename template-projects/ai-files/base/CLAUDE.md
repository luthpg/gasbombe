# Claude Code Guide for <%= projectName %>

Google Apps Script (GAS) 向け開発プロジェクト（Gasbombe 生成）です。
Claude Code は、以下の英語制約ブロックおよび日本語のワークフローガイドを遵守してください。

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

## 主なワークフロー

- **リント & フォーマット検証**: `pnpm run check` (Biome)
- **テスト実行**: `pnpm test` (Vitest + GAS Mock)
- **単一テスト実行**: `pnpm test tests/your-test.test.ts`
- **ビルド**: `pnpm run build`
- **GAS 反映**: `pnpm run push` / `pnpm run push:dev` / `pnpm run push:prod`（無印は `:dev` エイリアス）
- **デプロイ**: `pnpm run deploy` / `pnpm run deploy:dev` / `pnpm run deploy:prod`（既存更新は `update` / `update:dev` / `update:prod`）

---

## 設計規約と詳細ルール

- 総合ガイド: [.agents/AGENTS.md](.agents/AGENTS.md)
- GASサンドボックス制約: [.agents/rules/gas-constraints.md](.agents/rules/gas-constraints.md)
- コーディング規約: [.agents/rules/coding-style.md](.agents/rules/coding-style.md)
  <% if (templateType !== 'server-js') { -%>
- tsconfig & 型設定: [.agents/rules/tsconfig-and-types.md](.agents/rules/tsconfig-and-types.md)
  <% } -%>
- アンチパターン集: [.agents/rules/antipatterns.md](.agents/rules/antipatterns.md)
- 定型タスク手順: `.agents/skills/`
