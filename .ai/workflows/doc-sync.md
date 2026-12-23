# Doc-Sync Gate Workflow（ドキュメント同期手順）

コード・ビルド設定・CI の変更とドキュメント（`README.md` / `README.ja.md` / `.ai/`）の乖離を機械検証で防ぐための 4 ステップ手順。

## 4 ステップ実行フロー

1. **変更差分の機械チェック**:

   ```bash
   pnpm run check:doc-sync
   ```

   PR ブランチ上でベースブランチと比較する場合は `--base` を明示する:

   ```bash
   pnpm run check:doc-sync -- --base origin/main
   ```

2. **同期対象の判断**:
   - `REQUIRED` に該当した場合、仕様・契約・運用に影響があれば対象ドキュメントを同一 PR 内で更新する。
   - 外部契約や設計方針に変化がない純粋な内部リファクタ・軽微な修正の場合は、CI を無理にダミー更新で通すのではなく、ドキュメント更新不要の理由を確認した上で最小限の反映（または意図の記録）を行う。
3. **参照整合と Markdown 書式検証**:

   ```bash
   pnpm run check:knowledge
   pnpm run lint:md
   ```

4. **最終ビルド・パッケージ整合確認**:
   - 公開ファイル一覧やビルド設定に触れた場合は `pnpm run build` と `pnpm run pack:check` を必ず併走する。

## 横断同期マトリクス（[`scripts/knowledge/check-doc-sync.ts`](../../scripts/knowledge/check-doc-sync.ts) と一致）

| 変更対象パターン                                                         | 重要度                  | 同期確認対象ドキュメント                                                | 同期すべき主な内容                                                          |
| :----------------------------------------------------------------------- | :---------------------- | :---------------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| `src/index.ts`, `src/cli.ts`, `types/index.ts`, `package.json`           | `REQUIRED`              | `README.md`, `README.ja.md`, `.ai/api-contract.md`, `.ai/invariants.md` | 公開関数・型・CLI フラグ・`exports` / `peerDependencies` / `scripts` の変更 |
| `scripts/copyTemplates.ts`, `template-projects/ai-files/**`              | `RECOMMENDED`           | `.ai/architecture.md`, `.ai/patterns.md`                                | テンプレート変換手順・`TEMPLATE_AI_MAPPING`・EJS 変数の変更                 |
| `tsconfig.json`, `tsdown.config.ts`, `turbo.json`, `pnpm-workspace.yaml` | `REQUIRED`              | `.ai/invariants.md`, `.ai/pitfalls/packaging-and-types.md`              | ビルド出力・型チェック範囲・`catalog:`・Turborepo タスク制約の変更          |
| `tests/**`, `vitest.config.ts`                                           | `CHECK_IF_SPEC_CHANGED` | `.ai/testing.md`                                                        | テストスイート構成・実行手順・前提条件の変化                                |
| `.github/workflows/*.yml`, `.github/workflows/*.yaml`                    | `REQUIRED`              | `.ai/pitfalls/workflow-ci.md`                                           | CI ゲート追加・`fetch-depth`・Node / pnpm バージョン・公開フローの変更      |

## CI での振る舞い

- [`.github/workflows/ci.yaml`](../../.github/workflows/ci.yaml) は `check:doc-sync` を `--ci` モードで実行する。
- `REQUIRED` ルールで同期対象が 1 件も変更されていない場合のみ終了コード `1` で失敗する。
- `RECOMMENDED` と `CHECK_IF_SPEC_CHANGED` は警告表示のみで CI をブロックしない。
