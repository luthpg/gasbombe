---
name: sheet-db-add-auth
description: Add 2-role authorization (admin / editor via direct email allowlist and Google Groups membership via GroupsApp) to sheet-db server APIs with fail-closed guards and unit tests.
---

# sheet-db-add-auth — 認可（2 ロール分離・許可リスト・Google グループ判定）追加手順

`sheet-db` は標準では Google Workspace 組織内限定デプロイ（`access: "DOMAIN"`, `executeAs: "USER_ACCESSING"`）かつ **スプレッドシートの共有権限で閲覧・編集を制御する前提** のため、アプリ独自の個別ロール認可は実装していません。

閲覧専用ユーザーは Google スプレッドシート側（`View_Assets` シートの閲覧共有）で対応し、Web アプリ側では **`admin` / `editor` の 2 ロール** に分離して特権ページ・管理 API を保護したい場合、以下の手順で認可レイヤーを追加してください。

## 1. 認可モデルの設計（2 ロール分離 + ハイブリッド判定）

Web アプリ側のロールは **`admin`** と **`editor`** の 2 種類に整理します（`viewer` は置かず、閲覧専用ユーザーは `View_Assets` のスプレッドシート共有で運用します）。

1. **初回ブートストラップ（`ScriptProperties`）**
   - `ScriptProperties` の `ADMIN_EMAILS`（カンマ区切りメールアドレス、例: `admin1@example.com,admin2@example.com`）を最優先の管理者リストとして参照し、初期構築直後や許可リスト未設定時でも管理者がロックアウトされないようにします。
2. **許可リストの保管先（重要）**
   - 許可リストは **`ScriptProperties`**（JSON 配列）または **管理者のみ編集権限を持つ別スプレッドシート** に保管してください。
   - **禁止**: 業務用の同一スプレッドシート内に `AuthAllowlist` 等のシートを置くと、シート編集権限を持つユーザーが自身を `admin` に追加できてしまい認可の前提が崩れます。
3. **エントリ構造（個別メール + Google グループ）**

| フィールド   | 説明                                                             | 例                                           |
| :----------- | :--------------------------------------------------------------- | :------------------------------------------- |
| `targetType` | 判定種別（`email` / `group`）                                    | `email`, `group`                             |
| `target`     | 対象メールアドレスまたは Google グループアドレス（小文字正規化） | `admin@example.com`, `it-admins@example.com` |
| `role`       | 付与ロール（`admin` / `editor`）                                 | `admin`                                      |
| `isActive`   | 有効フラグ（`true` / `false`）                                   | `true`                                       |

## 2. サーバー側認可ヘルパーの作成 (`server/lib/auth.ts`)

1. **呼び出し元ユーザーの取得（fail-closed）**
   - 既存の `server/lib/error-boundary.ts` にある `getActiveUserEmail()` はログ記録用のため空文字時に `"unknown@local"` を返します。**認可判定では絶対に使用しないでください。**
   - 必ず `Session.getActiveUser().getEmail().trim().toLowerCase()` を直接取得し、空文字の場合は即座に `new AppError("PERMISSION_DENIED", "ユーザー情報を取得できないため操作を拒否しました。", false)` を送出します。
2. **ロール判定（`ADMIN_EMAILS` + 個別メール + Google グループ）**
   - `ScriptProperties` の `ADMIN_EMAILS` に一致した場合は即座に `"admin"` を返します。
   - `targetType === "email"`: `entry.target.trim().toLowerCase() === userEmail` で判定します。
   - `targetType === "group"`: `GroupsApp.getGroupByEmail(groupEmail).hasUser(userEmail)` で所属判定を行います。
     - 存在しないグループや閲覧権限不足では `GroupsApp` が例外を投げるため、必ず `try / catch` で捕捉し、ログ出力のうえ **不許可（`false`、fail-closed）** として扱います。
     - 複数エントリに一致する場合は最も高い権限（`admin > editor`）を採用し、いずれにも一致しない場合は `"none"`（拒否）とします。
3. **短期キャッシュによる高速化 (`CacheService.getScriptCache()`)**
   - `GroupsApp.getGroupByEmail().hasUser()` は毎回呼ぶとレイテンシ・クォータを消費するため、`CacheService.getScriptCache()` にロール判定結果を **短期キャッシュ（例: 300 秒）** します。
   - キャッシュキーには必ず `spreadsheetId`（未設定時は `"unbound"`）と `userEmail` を含めます（例: `sheet_db_role:${spreadsheetId}:${userEmail}`）。
   - 運用ドキュメントへ「グループメンバー変更の反映には最大 TTL 秒の遅延があること」を明記してください。

## 3. `appsscript.json` の権限スコープ管理（重要）

- **原則として `server/appsscript.json` に `oauthScopes` を手動で追記しないこと。**
- GAS の自動スコープ検出に任せることで、コード内で `GroupsApp` を呼び出せばデプロイ・実行時の承認画面に必要スコープが自動で含まれます。
- `oauthScopes` を手動定義すると自動検出が無効化され、他機能（`SpreadsheetApp` / `ScriptProperties` 等）のスコープ漏れによる実行時エラー事故が起きやすくなるため、特殊な最小権限要件がない限り全自動管理を維持してください。

## 4. API エンドポイントへの適用 (`server/api/ledger-api.ts`) と UI 分離

UI 側のタブ・ボタン非表示は補助に過ぎないため、**必ず `server/api/ledger-api.ts` の全 14 公開関数の先頭（`withErrorBoundary` 内）で `assertRole(requiredRole)` を強制**してください。

- **`admin` 必須（管理・診断系 API 7 本）**:
  - `getSystemHealth`
  - `configureSpreadsheet`
  - `createAndBindSpreadsheet`
  - `rebindSheet`
  - `runSetupSheets`
  - `runSyncValidations`
  - `runArchiveAuditLogs`
- **`editor` 以上（通常業務 API 7 本）**:
  - `getInitialData`
  - `listAssets`
  - `getRecordById`
  - `previewMutation`
  - `commitMutation`
  - `getRecordHistory`
  - `exportRecordsForCsv`
- **UI 側の特権ページ分離 (`src/pages/settings.tsx` ほか)**:
  - `InitialPayload`（`shared/types.ts`）に `userRole: "admin" | "editor" | "none"` を追加します。
  - `userRole !== "admin"` の場合はナビゲーションの「設定・診断」タブを非表示にし、`/settings` へ直接遷移した場合も権限不足メッセージを表示します。

## 5. テストと検証

1. `tests/server/auth.spec.ts` を追加し、`@ciderjs/vitest-plugin-gas-mock` の `mockChain` で以下を検証します:
   - `ScriptProperties` の `ADMIN_EMAILS` に含まれるユーザーが `admin` として許可されること
   - 個別メールアドレス一致で `admin` / `editor` が許可され、未登録ユーザーが `PERMISSION_DENIED` となること
   - `mockChain("GroupsApp.getGroupByEmail", ...)` でグループ所属ユーザーが許可され、未所属ユーザーが `PERMISSION_DENIED` となること

     ```ts
     mockChain("GroupsApp.getGroupByEmail", () => ({
       hasUser: (email: string) => email === "tester@example.com",
     }));
     ```

   - `Session.getActiveUser.getEmail` が空文字のとき fail-closed で拒否されること
   - `GroupsApp.getGroupByEmail` が例外を投げたとき fail-closed で拒否されること
   - キャッシュヒット時に `GroupsApp` が再呼び出しされないこと
2. `pnpm run generate && pnpm run check && pnpm run test && pnpm run build` を実行し、すべてのチェックが通ることを確認します。
