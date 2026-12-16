# Webhook Bot Template (CiderJS)

This template provides a TypeScript Google Apps Script Web App foundation tailored for Webhook bots (Google Chat, LINE Messaging API, Slack, Discord, etc.), scaffolded by [Gasbombe](https://ciderlabs.link/docs/gasbombe).

## Included Building Blocks

- **`doGet` / `doPost` Router & Middlewares** (`src/lib/router.ts`): Route dispatch by `?action=...` or `pathInfo`, composable Hono/Express-style middlewares (`createSharedTokenMiddleware()`), and unified error catching with error notification hooks.
- **Multi-Platform Receiver & Handshakes** (`src/handlers/webhook.ts`): Built-in handling for Google Chat (`MESSAGE` / Workspace Add-on), LINE Messaging API (empty `events` verification + multi-event loop & `webhookEventId` dedup), Slack (`url_verification`, `event_callback` dedup + `bot_id` loop guard, `application/x-www-form-urlencoded` Slash Commands / Interactivity), and Discord Interactions (`type: 1` PING -> PONG, `type: 2` command dedup).
- **Proactive Bot Messenger** (`src/lib/messenger.ts`, `postBotMessage` in `src/app.ts`): Outgoing posting and reply helpers for Google Chat (Webhook / Cards v2 / threads), LINE (`reply` / `push` / `broadcast`), Slack (Incoming Webhook / `response_url` / `chat.postMessage`), and Discord (Webhook / Bot REST API).
- **Type-Safe `PropertiesService`** (`src/config/properties.ts`): Schema-driven `ScriptProperties` store with required checks, defaults, and value parsers.
- **`LockService` Helper** (`src/lib/lock.ts`): `withScriptLock` / `withLock` wrappers that guarantee `releaseLock()` inside `finally`.
- **`CacheService` Helper** (`src/lib/cache.ts`): Prefixed cache wrapper with automatic TTL clamping (`1..21600s`), JSON helpers, and `markProcessedOnce` for webhook retry deduplication.
- **Error Notification Hook** (`src/lib/notifier.ts`): Optional Slack / Google Chat (`text`) or Discord (`content`) alert delivery on unhandled route errors.
- **JSON / Form / Outgoing HTTP Helpers** (`src/lib/http.ts`): `jsonResponse`, `okJson`, `errorJson`, `parseJsonBody`, `parseFormPayload`, and `postJson`.
- **CiderJS Toolchain**:
  - [@ciderjs/vitest-plugin-gas-mock](https://github.com/luthpg/vitest-plugin-gas-mock) for GAS API Mocking in Vitest
  - [rolldown](https://github.com/rolldown/rolldown) for bundling TypeScript server code

## Script Properties

Configure the following keys in **Project Settings > Script Properties** as needed:

| Key | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `WEBHOOK_SECRET` | No | `""` | Shared token checked against `?token=...` or `payload.token` when set (**leave empty only in local/dev; always set in production**) |
| `OUTGOING_WEBHOOK_URL` | No | `""` | Outgoing / Incoming Webhook URL used by `postBotMessage` and platform webhook helpers |
| `OUTGOING_WEBHOOK_FORMAT` | No | `"text"` | Default payload field for `postOutgoingWebhook`: `"text"` (Slack / Google Chat) or `"content"` (Discord) |
| `LINE_CHANNEL_ACCESS_TOKEN` | No | `""` | Channel Access Token for LINE Reply / Push / Broadcast APIs |
| `SLACK_BOT_TOKEN` | No | `""` | Bot User OAuth Token (`xoxb-...`) for Slack `chat.postMessage` |
| `DISCORD_BOT_TOKEN` | No | `""` | Bot Token for Discord Bot REST API channel posting |
| `ERROR_WEBHOOK_URL` | No | `""` | Optional Incoming Webhook URL for unhandled route error alerts |
| `ERROR_WEBHOOK_FORMAT` | No | `"text"` | Error webhook payload field: `"text"` (Slack / Google Chat) or `"content"` (Discord) |
| `LOCK_TIMEOUT_MS` | No | `10000` | ScriptLock acquisition timeout in milliseconds |

> **Tip (`curl` testing & 302 redirect)**: GAS Web Apps return `302 Found` to `script.googleusercontent.com`. When testing `doPost` with `curl`, use `curl -L -H "Content-Type: application/json" -d '{"type":"ping"}' "<WEB_APP_URL>"` and **do not** pass `-X POST` (which turns the redirected GET into a POST and fails with HTTP 405).

## Using Clasp authentication in CI/CD workflow with `@ciderjs/clasp-auth`

1. Install dependencies with `pnpm install` and commit the generated `pnpm-lock.yaml`.
2. Run `pnpm exec clasp login` and `gh auth login`. Ensure `.clasp.json` points to the intended Apps Script project and uses `dist` as its `rootDir`.
3. Run `pnpm run auth repoOwner/repoName` from the project directory to upload `CLASPRC_JSON` and `CLASP_JSON` to GitHub Actions Secrets.
4. For the initial Web App deployment, run `pnpm run build`, `pnpm run push`, and `pnpm run deploy`, then store the Deployment ID as `GAS_DEPLOYMENT_ID` so future updates keep the same Webhook URL via `pnpm run update`.

## Documentation

- [Gasbombe Official Reference](https://ciderlabs.link/docs/gasbombe)
