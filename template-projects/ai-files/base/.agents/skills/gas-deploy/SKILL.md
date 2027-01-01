---
name: gas-deploy
description: GAS デプロイ作成・バージョン更新、デプロイメントライフサイクル管理、および CI/CD 連携手順
---

# GAS デプロイスキル (gas-deploy)

本スキルは、Google Apps Script のデプロイ作成・更新（Web App / API）および GitHub Actions での CI/CD 連携手順書です。

---

## デプロイメントライフサイクル（`dev` / `prod` 2 環境対応）

無印スクリプト（`push` / `deploy` / `update`）は安全のため **`dev` 環境のエイリアス** になっています。本番環境には明示的に `:prod` を指定してください。

| ステップ            | dev 環境（既定）                 | prod 環境              | 設定ファイル                           | 用途                                    |
| :------------------ | :------------------------------- | :--------------------- | :------------------------------------- | :-------------------------------------- |
| コードを GAS へ反映 | `pnpm run push` / `push:dev`     | `pnpm run push:prod`   | `.clasp-dev.json` / `.clasp-prod.json` | `dist/` の内容を GAS プロジェクトへ転送 |
| 初回デプロイ作成    | `pnpm run deploy` / `deploy:dev` | `pnpm run deploy:prod` | `.clasp-dev.json` / `.clasp-prod.json` | 新規デプロイメント（URL・ID）を発行     |
| 継続的な更新        | `pnpm run update` / `update:dev` | `pnpm run update:prod` | `.env.dev` / `.env.prod` + `.clasp-*`  | 既存 URL のまま最新バージョンを適用     |

> **ポイント**: `deploy:*`（`create-deployment`）は新規 ID を発行するため URL が変わります。
> 公開済みの Web App URL を保ちたい場合は `update:*`（`update-deployment`）を使用してください。

---

## 1. 環境初期設定 & ローカルからのデプロイ作成（初回）

`dev` / `prod` の `scriptId`（`.clasp-<env>.json`）・`GAS_DEPLOYMENT_ID`（`.env.<env>`）・任意での GitHub Secrets 登録は、`@ciderjs/gasbombe env` サブコマンドで対話設定できます:

```bash
# dev / prod 環境の scriptId・.env.<env>・GitHub Secrets を対話設定
<%= dlxCommand %> @ciderjs/gasbombe env dev
<%= dlxCommand %> @ciderjs/gasbombe env prod
```

続けて初回デプロイを作成すると、発行された **Deployment ID** が自動的に `.env.dev` / `.env.prod` の `GAS_DEPLOYMENT_ID` へ保存されます（既に `GAS_DEPLOYMENT_ID` が設定済みの場合は誤上書き防止ガードが働きます）:

```bash
# dev 環境
pnpm run push:dev   # GAS へコードを反映（.clasp-dev.json）
pnpm run deploy:dev # 新規デプロイメント発行 & .env.dev へ自動記録

# prod 環境
pnpm run push:prod   # GAS へコードを反映（.clasp-prod.json）
pnpm run deploy:prod # 新規デプロイメント発行 & .env.prod へ自動記録
```

---

## 2. 継続的なデプロイ更新（通常運用）

```bash
pnpm run push:dev   # または pnpm run push:prod
pnpm run update:dev # または pnpm run update:prod（URL 不変）
```

`pnpm run update:dev` / `pnpm run update:prod` は内部的に `<%= dlxCommand %> @ciderjs/gasbombe update <dev|prod>` を実行し、環境変数または `.env.<env>` から `GAS_DEPLOYMENT_ID` を読み込んで形式検証したうえで、ローカルの `@google/clasp` を使って以下を実行します:

```bash
clasp -P .clasp-<env>.json update-deployment <GAS_DEPLOYMENT_ID>
```

---

## 3. GitHub Actions CI/CD のセットアップ

<% if (isCiderjs) { -%>

### 認証情報のアップロード（@ciderjs/clasp-auth 利用）

ローカルで `clasp login` を実行後、`dev` / `prod` それぞれのプロジェクト設定を GitHub Secrets に登録します:

```bash
pnpm run auth:dev my-org/my-repo   # CLASPRC_JSON と CLASP_JSON_DEV（.clasp-dev.json）を登録
pnpm run auth:prod my-org/my-repo  # CLASPRC_JSON と CLASP_JSON_PROD（.clasp-prod.json）を登録
```

既存デプロイの自動更新を行う場合は、各環境の `GAS_DEPLOYMENT_ID` も登録します:

```bash
gh secret set GAS_DEPLOYMENT_ID_DEV --repo my-org/my-repo
gh secret set GAS_DEPLOYMENT_ID_PROD --repo my-org/my-repo
```

### GitHub Actions ワークフローの例 (`.github/workflows/deploy.yml`)

```yaml
name: Deploy GAS
on:
  push:
    branches:
      - main
    tags:
      - "v*"

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: pnpm/action-setup@v4
        with:
          version: 12
      - uses: actions/setup-node@v5
        with:
          node-version: 24
          cache: "pnpm"

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Check and Test
        run: pnpm run check && pnpm test

      - name: Build
        run: pnpm run build

      - name: Setup clasp auth (dev)
        if: github.ref_type == 'branch'
        uses: ciderjs/setup-clasp-auth@v1
        with:
          clasprc_json: ${{ secrets.CLASPRC_JSON }}
          clasp_json: ${{ secrets.CLASP_JSON_DEV }}
          clasp_json_path: .clasp-dev.json

      - name: Setup clasp auth (prod)
        if: github.ref_type == 'tag'
        uses: ciderjs/setup-clasp-auth@v1
        with:
          clasprc_json: ${{ secrets.CLASPRC_JSON }}
          clasp_json: ${{ secrets.CLASP_JSON_PROD }}
          clasp_json_path: .clasp-prod.json

      - name: Push & Update (dev)
        if: github.ref_type == 'branch'
        env:
          GAS_DEPLOYMENT_ID: ${{ secrets.GAS_DEPLOYMENT_ID_DEV }}
        run: pnpm run push:dev && pnpm run update:dev

      - name: Push & Update (prod)
        if: github.ref_type == 'tag'
        env:
          GAS_DEPLOYMENT_ID: ${{ secrets.GAS_DEPLOYMENT_ID_PROD }}
        run: pnpm run push:prod && pnpm run update:prod
```

<% } else { -%>

### 前提: Secrets の準備

ローカルで `clasp login` を実行し、生成された `~/.clasprc.json` と `.clasp-dev.json` / `.clasp-prod.json` を GitHub Secrets に登録します:

```bash
# clasp 認証情報を登録
gh secret set CLASPRC_JSON --repo my-org/my-repo < "$HOME/.clasprc.json"

# プロジェクト設定ファイルを登録
gh secret set CLASP_JSON_DEV --repo my-org/my-repo < ".clasp-dev.json"
gh secret set CLASP_JSON_PROD --repo my-org/my-repo < ".clasp-prod.json"

# デプロイメント ID を登録
gh secret set GAS_DEPLOYMENT_ID_DEV --repo my-org/my-repo
gh secret set GAS_DEPLOYMENT_ID_PROD --repo my-org/my-repo
```

### ワークフローの例（`.github/workflows/deploy.yml`）

```yaml
name: Deploy GAS
on:
  push:
    tags:
      - "v*"

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: pnpm/action-setup@v4
        with:
          version: 12
      - uses: actions/setup-node@v5
        with:
          node-version: 24
          cache: "pnpm"

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Check and Test
        run: pnpm run check && pnpm test

      - name: Build
        run: pnpm run build

      - name: Setup clasp auth
        env:
          CLASPRC_JSON: ${{ secrets.CLASPRC_JSON }}
        run: |
          test -n "$CLASPRC_JSON"
          printf '%s' "$CLASPRC_JSON" > "$HOME/.clasprc.json"
          chmod 600 "$HOME/.clasprc.json"

      - name: Setup .clasp-prod.json
        env:
          CLASP_JSON_PROD: ${{ secrets.CLASP_JSON_PROD }}
        run: printf '%s' "$CLASP_JSON_PROD" > ".clasp-prod.json"

      - name: Push to GAS (prod)
        run: pnpm run push:prod

      - name: Deploy (update existing deployment)
        env:
          GAS_DEPLOYMENT_ID: ${{ secrets.GAS_DEPLOYMENT_ID_PROD }}
        run: pnpm run update:prod
```

<% } -%>
