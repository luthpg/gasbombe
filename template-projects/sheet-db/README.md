# <%= projectName %>

スプレッドシートを DB とし、入力補助・書き込み前 Diff 確認・擬似トランザクション・監査ログ機能を備えた **備品・資産管理台帳テンプレート（`sheet-db`）** です。

## 主な機能

- **シート構造破壊耐性 (`SheetRegistry` + 非表示アンカー)**
  - `getSheetById` + `A1` ロールマーカーによる 3 段階シート解決（シート名変更・並べ替え・ファイル複製に対応）
  - 非表示の 1 行目 (`Col_*`) と A 列 (`Row_header`) による列位置の動的解決
  - 設定画面 (`/settings`) から事後のシート差し替え・診断・`IMPORTRANGE` 数式コピーが可能
- **シート保護 + `IMPORTRANGE` 参照分離**
  - `onEdit` 監視を使わず、正本はシート保護 + React UI 経由書き込みに一本化
  - 一覧取得は結合済み `View_Assets` シートから 1 通信で取得
- **入力補助 & 書き込み前 Diff 確認**
  - 単票登録・選択行読み込み編集・既存データ引用 (`cloneable`)
  - 複数レコード同時入力・テーブル形式のクリップボード貼り付け（セル内改行対応 TSV）・`localStorage` ドラフト自動保存
  - 2 層バリデーション（Shared Zod + Server DB 重複/マスタ/楽観ロック）＋書き込み直前 Diff プレビュー
- **擬似トランザクション & 物理制限ガード**
  - `LockService` 排他制御・`txId` 冪等性チェック・事前スナップショットによる補償ロールバック
  - 45,000 文字超過時の自動分割 (`CellChunkCodec`)・行列不足時の自動拡張 (`ensureSheetCapacity`)・1,000 万セル上限監視 (`CellQuotaGuard`)
- **監査ログ兼「変更前後データ」記録 & CSV エクスポート**
  - 変更前後 JSON スナップショット記録と 1 クリック Revert
  - BOM 付き UTF-8 / CSV インジェクション対策付き CSV ダウンロード

## コマンド

```bash
pnpm install
pnpm run dev     # ローカル開発サーバー（モックAPIで全画面動作確認可能）
pnpm run check   # Biome Lint / Format
pnpm run test    # Vitest 単体テスト
pnpm run build   # gasnuki + Vite + Rolldown ビルド
pnpm run push    # clasp push
```

## GAS 外部ライブラリ管理（`dgs` Agent Skill）

このテンプレートには `.agents/skills/dgs/` に **`dgs`** スキルが同梱されています。`server/appsscript.json` への GAS 外部ライブラリ追加と、サーバー側 TypeScript グローバル型定義（`.d.ts`）の配置・同期を自動化できます。

- **同梱型定義**: `OAuth2`、`FirestoreApp`、`Cheerio`、`ImgApp`、`BetterLog`、`Parser`、`SlackApp`、`ChatWorkClient`、`SpreadSheetsSQL`、`Day.js` などの `.d.ts` を同梱。未掲載・プライベート GAS ライブラリの型生成手順にも対応しています。
- **バンドラー優先ガードレール**: 汎用 JS ライブラリ（`dayjs` など）は Rolldown でのバンドル（`pnpm add`）を優先案内し、GAS ネイティブ／プライベートライブラリに GAS ライブラリ機能を使います。
- **前提**: バージョン一覧取得には `@google/clasp` でのログイン（`pnpm exec clasp login`）が必要です。AI エージェントに「`dgs` で OAuth2 ライブラリを追加して」と依頼するか、`node .agents/skills/dgs/scripts/dgs-helper.mjs inspect` を実行してください。
