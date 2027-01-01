# <%= projectName %>

スプレッドシートを DB とし、入力補助・書き込み前 Diff 確認・擬似トランザクション・監査ログ機能を備えた **スタンドアロン GAS Web アプリ型・備品・資産管理台帳テンプレート（`sheet-db`）** です。

## スタンドアロン GAS 前提のアーキテクチャ

本テンプレートは `gasbombe` の標準生成経路（`clasp create --type standalone`）に合わせ、**コンテナバインドではなくスタンドアロン Google Apps Script + Web アプリ（`doGet`）** を前提に設計されています。

- 接続先スプレッドシート ID は `ScriptProperties`（`SHEET_DB_SPREADSHEET_ID`）で管理し、`SpreadsheetApp.openById()` でアクセスします。
- 排他制御・設定・キャッシュはすべて **Script 単位**（`ScriptLock` / `ScriptProperties` / `ScriptCache`）に統一しています。
- 閲覧・編集の権限分離モデル: Web アプリは `executeAs: "USER_ACCESSING"` のため、編集権限者による UI 書き込みを阻害しないよう DB シート保護は **`warningOnly`（警告のみ）** を採用しています。閲覧専用ユーザーには別スプレッドシートへの `IMPORTRANGE` で参照分離します（`IMPORTRANGE` 先の閲覧者は元ファイル権限なしでも View 範囲全体を閲覧できる点に注意してください）。
- アプリ内認可（ロール制御）の前提: 標準では Google Workspace 組織内限定デプロイ（`access: "DOMAIN"`）およびスプレッドシートの共有権限でアクセス制御を行う前提とし、アプリ独自の個別ロール認可（管理者判定等）は実装していません。接続先変更・初期化・アーカイブ等の管理操作や更新操作を特定ユーザーまたは Google グループに限定したい場合は、同梱の Agent Skill（`.agents/skills/sheet-db-add-auth/SKILL.md`）を参照して認可ガードを追加してください。

## 初回セットアップ手順

1. 依存インストール・ビルド・デプロイ:

   ```bash
   pnpm install
   pnpm run build
   pnpm run push
   pnpm run deploy
   ```

   発行された Deployment ID を `.env.dev`（本番は `.env.prod`）の `GAS_DEPLOYMENT_ID` に設定すると、次回以降は `pnpm run update:dev`（本番は `pnpm run update:prod`）で URL を維持したまま更新できます。
2. デプロイした Web アプリを開き、上部メニューの **「設定・診断」**（または `?page=/settings`）へ移動します。
3. 以下のいずれかでスプレッドシートを接続します:
   - 既存スプレッドシートの ID / URL を入力 → **「接続して初期シート構築」**
   - **「新規台帳スプレッドシートを作成して接続」**（初期 5 シートを自動構築）

## 主な機能

- **シート構造破壊耐性 (`SheetRegistry` + 非表示アンカー)**
  - `getSheetById` + `A1` ロールマーカーによる 3 段階シート解決（シート名変更・並べ替え・ファイル複製に対応）
  - 非表示の 1 行目 (`Col_*`) と A 列 (`Row_header`) による列位置の動的解決（修復時も既存列順を保持）
  - 26 列超・列入れ替えに追従する `View_Assets` 参照結合数式
- **DB シート全セル書式 `"@"`（文字列）強制 & インジェクション防御**
  - `Records` / `Masters` / `AuditLogs` / `ErrorLogs`（および監査アーカイブ先シート）の全セルに対し、初期構築時・全書き込み直前・読み込み直後に書式 `"@"` を強制適用し、`0` 始まり値保護と数式インジェクション防御を両立
- **入力補助 & 書き込み前 Diff 確認**
  - 単票登録・既存資産の編集／論理削除／復元・既存データ引用 (`cloneable`)
  - 複数レコード同時入力・テーブル形式のクリップボード貼り付け（セル内改行・日本語ステータス対応）・`localStorage` ドラフト自動保存（一括入力画面）
  - 2 層バリデーション（Shared Zod + Server DB 重複/マスタ/状態遷移/楽観ロック）＋書き込み直前 Diff プレビュー
- **擬似トランザクション & 物理制限ガード**
  - `ScriptLock` 排他制御・`txId` 冪等性チェック（ロールバック後の再試行対応）・`remainingStartIndex` 継続送信・通信例外リトライ・補償ロールバック
  - 45,000 文字超過時のサロゲートペア安全な自動分割・行列不足時の自動拡張・1,000 万セル上限監視（管理対象 4 シートのみ余白トリム）
- **監査ログ兼「変更前後データ」記録 & CSV エクスポート**
  - 変更前後 JSON スナップショット記録と Revert（`DELETE` 履歴からの論理削除解除に対応）
  - BOM 付き UTF-8 / CSV インジェクション対策（数値負数保護）付き CSV ダウンロード

## 想定規模・制限

- 簡易台帳として **数百〜数千件** 規模のレコード運用を想定しています（一覧・Diff プレビューは全件ベース）。
- 監査ログが肥大化した場合は、「設定・診断」画面から **「古い監査ログをアーカイブ」** を実行してローテーションしてください。

## コマンド

```bash
pnpm install
pnpm run dev     # ローカル開発サーバー（モックAPIで全画面動作確認可能）
pnpm run check   # Biome Lint / Format
pnpm run test    # Vitest 単体テスト
pnpm run build   # gasnuki + Vite + Rolldown ビルド
pnpm run push       # dev 環境へ clasp push（push:dev のエイリアス、本番は push:prod）
pnpm run deploy     # dev 環境の新規 Web アプリデプロイ作成（本番は deploy:prod）
pnpm run update     # dev 環境の既存デプロイ更新 (.env.dev 使用、本番は update:prod)
pnpm run auth:dev   # dev 環境の clasp 認証情報・.clasp-dev.json を GitHub Secrets へ登録（本番は auth:prod）
```

## GAS 外部ライブラリ管理（`dgs` Agent Skill）

このテンプレートは **`dgs`** スキル（`.agents/skills/dgs/`）をオプトイン導入できます（プロジェクト生成時に `--with-dgs` を指定するか、後から `<%= dlxCommand %> skills add ciderjs/dgs --skill dgs --agent codex --copy -y` を実行）。`server/appsscript.json` への GAS 外部ライブラリ追加と、TypeScript グローバル型定義（`server/types/dgs/*.d.ts` および `globals.d.ts`）の配置・同期を自動化できます（`tsconfig.gas.json` スコープ内）。

- **前提**: バージョン一覧取得には `@google/clasp` でのログイン（`pnpm exec clasp login`）が必要です。AI エージェントに「`dgs` で OAuth2 ライブラリを追加して」と依頼するか、`node .agents/skills/dgs/scripts/dgs-helper.mjs inspect` を実行してください。
