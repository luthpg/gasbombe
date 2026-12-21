---
name: sheet-db-add-auth
description: Add role-based authorization (direct email allowlist and Google Groups membership via GroupsApp) to sheet-db server APIs with fail-closed guards and unit tests.
---

# sheet-db-add-auth — 認可（ロール・許可リスト・Google グループ判定）追加手順

`sheet-db` は標準では Google Workspace 組織内限定デプロイ（`access: "DOMAIN"`, `executeAs: "USER_ACCESSING"`）かつ **スプレッドシートの共有権限で閲覧・編集を制御する前提** のため、アプリ独自の個別ロール認可は実装していません。

管理系 API（接続先変更・初期化・再バインド・アーカイブ等）や更新 API を特定のユーザーまたは Google グループに限定したい場合、以下の手順で認可レイヤーを追加してください。

## 1. 認可モデルの設計（ハイブリッド構成推奨）

管理用の許可リスト（`AuthAllowlist` シートを追加、または `Masters` シートの拡張・`ScriptProperties`）に以下の列を持たせ、**個別メールアドレス一致** と **Google グループ所属判定** の両方をサポートします。

| 列キー           | 説明                                                             | 例                                           |
| :--------------- | :--------------------------------------------------------------- | :------------------------------------------- |
| `Col_targetType` | 判定種別（`email` / `group`）                                    | `email`, `group`                             |
| `Col_target`     | 対象メールアドレスまたは Google グループアドレス（小文字正規化） | `admin@example.com`, `it-admins@example.com` |
| `Col_role`       | 付与ロール（`admin` / `editor` / `viewer`）                      | `admin`                                      |
| `Col_isActive`   | 有効フラグ（`true` / `false`）                                   | `true`                                       |

## 2. サーバー側認可ヘルパーの作成 (`server/lib/auth.ts`)

1. **呼び出し元ユーザーの取得（fail-closed）**
   - `Session.getActiveUser().getEmail().trim().toLowerCase()` を取得し、空文字の場合は即座に `new AppError("PERMISSION_DENIED", "ユーザー情報を取得できないため操作を拒否しました。", false)` を送出する。
2. **個別アドレス一致 & Google グループ所属判定**
   - `targetType === "email"`: `entry.target.trim().toLowerCase() === userEmail` で判定する。
   - `targetType === "group"`: `GroupsApp.getGroupByEmail(groupEmail).hasUser(userEmail)` で所属判定を行う。
     - 存在しないグループや閲覧権限不足では `GroupsApp` が例外を投げるため、必ず `try / catch` で捕捉し、ログ出力のうえ **不許可（`false`、fail-closed）** として扱う。
     - 複数グループに所属するケースを考慮し、一致したエントリの中で最も高い権限（`admin > editor > viewer`）を採用する。
3. **短期キャッシュによる高速化 (`CacheService.getScriptCache()`)**
   - `GroupsApp.getGroupByEmail().hasUser()` は毎回呼ぶとレイテンシ・クォータを消費するため、`CacheService.getScriptCache()` にロール判定結果を **短期キャッシュ（例: 300 秒）** する。
   - キャッシュキーには必ず `spreadsheetId` と `userEmail` を含める（例: `sheet_db_role:${spreadsheetId}:${userEmail}`）。
   - 運用ドキュメントへ「グループメンバー変更の反映には最大 TTL 秒の遅延があること」を明記する。

## 3. `appsscript.json` の権限スコープ管理（重要）

- **原則として `server/appsscript.json` に `oauthScopes` を手動で追記しないこと。**
- GAS の自動スコープ検出に任せることで、コード内で `GroupsApp` を呼び出せばデプロイ・実行時の承認画面に必要スコープが自動で含まれる。
- `oauthScopes` を手動定義すると自動検出が無効化され、他機能（`SpreadsheetApp` / `ScriptProperties` 等）のスコープ漏れによる実行時エラー事故が起きやすくなるため、よほど特殊な最小権限要件がない限り全自動管理を維持すること。

## 4. API エンドポイントへの適用 (`server/api/ledger-api.ts`)

- UI 側のボタン非表示は補助に過ぎないため、**必ずサーバー側公開関数の先頭（`withErrorBoundary` 内）で `assertRole(requiredRole)` を強制する**。
- 推奨ロール割り当て:
  - **`admin` 必須**: `configureSpreadsheet`, `createAndBindSpreadsheet`, `setupLedgerSheets`, `rebindSheet`, `syncSheetValidations`, `archiveAuditLogs`
  - **`editor` 以上**: `commitMutation`（必要に応じて `previewMutation`）
  - **`viewer` 以上**: `getInitialData`, `listAssets`, `getRecordHistory`, `diagnoseLedgerSheets`
- UI 側で権限に応じた表示制御を行う場合は、`InitialPayload`（`shared/types.ts`）に `userRole: "admin" | "editor" | "viewer" | "none"` を追加する。

## 5. テストと検証

1. `tests/server/auth.spec.ts` を追加し、`@ciderjs/vitest-plugin-gas-mock` の `mockChain` で以下を検証する:
   - 個別メールアドレス一致で `admin` / `editor` が許可されること
   - `mockChain("GroupsApp.getGroupByEmail", ...)` でグループ所属ユーザーが許可され、未所属ユーザーが `PERMISSION_DENIED` となること
     - **TypeScript 型注釈の注意**: `@types/google-apps-script` の `Group.hasUser` は `hasUser(user: User)` と `hasUser(email: string)` のオーバーロードを持つため、`mockChain` の戻り値では以下のようにユニオン型で受けること（`email: string` 単体だと `TS2345` になる）:

       ```ts
       mockChain("GroupsApp.getGroupByEmail", () => ({
         hasUser: (user: string | GoogleAppsScript.Base.User) =>
           (typeof user === "string" ? user : user.getEmail()) ===
           "tester@example.com",
       }));
       ```

   - `Session.getActiveUser.getEmail` が空文字のとき fail-closed で拒否されること
   - `GroupsApp.getGroupByEmail` が例外を投げたとき fail-closed で拒否されること
   - キャッシュヒット時に `GroupsApp` が再呼び出しされないこと
2. `pnpm run generate && pnpm run check && pnpm run test && pnpm run build` を実行し、すべてのチェックが通ることを確認する。
