# Automation & Batch Template (CiderJS)

This template provides a TypeScript Google Apps Script foundation for scheduled reporting/notifications, Gmail organization, and form submission triggers, scaffolded by [Gasbombe](https://ciderlabs.link/docs/gasbombe).

## Included Building Blocks

- **Duplicate-Safe Trigger Manager** (`src/lib/trigger.ts`): `registerTrigger` for recurring (`everyMinutes` / `everyHours` / `everyDays` / `everyWeeks`), one-shot (`after` / `at`), and event-based triggers with pre-delete validation, GAS per-user trigger quota protection (`20 / user / script`), duplicate prevention (`replace` option supported), and self-cleaning operational switches (`requestTriggerReset` / `clearTriggerResetFlag`).
- **Batch Runner & Safe Job Wrapper** (`src/lib/batch.ts`): `runBatch` with ScriptLock concurrency protection, GAS 6-minute timeout safety margin (default 4 minutes), automatic one-shot continuation (`continueDailyBatch`), and `runSafeJob` for event triggers.
- **Error Notification Hooks** (`src/lib/notifier.ts`): Pluggable `ErrorNotifier` hook with built-in Stackdriver logging and Slack / Google Chat (`text`) / Discord (`content`) Webhook notification support.
- **Type-Safe `PropertiesService`** (`src/config/properties.ts`): Schema-driven `ScriptProperties` access for webhook URLs, trigger reset flags, and batch resume cursors.
- **CiderJS Toolchain**:
  - [@ciderjs/vitest-plugin-gas-mock](https://github.com/luthpg/vitest-plugin-gas-mock) for GAS API Mocking in Vitest
  - [rolldown](https://github.com/rolldown/rolldown) for bundling TypeScript server code

## Script Properties

Configure the following keys in **Project Settings > Script Properties** as needed:

| Key | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `ERROR_WEBHOOK_URL` | No | `""` | Incoming Webhook URL for error notifications |
| `ERROR_WEBHOOK_FORMAT` | No | `"text"` | Payload field name: `"text"` (Slack / Google Chat) or `"content"` (Discord) |
| `TRIGGER_RESET_FLAG` | No | `false` | Set to `"true"` to make scheduled triggers self-delete on next run |
| `DAILY_BATCH_CURSOR` | No | `0` | Resume index automatically managed when a batch pauses before timeout |

## Safe Trigger Handover (Team Maintenance)

GAS triggers belong to the Google account that created them, so other team members cannot delete them directly. Follow this order when handing over trigger ownership:

1. Run `requestTriggerReset` from the Apps Script editor (sets `TRIGGER_RESET_FLAG=true`).
2. Wait for the previous owner's triggers to fire once and self-delete (confirm in execution logs).
3. Run `clearTriggerResetFlag` to ensure the flag is cleared before registering new triggers.
4. Have the new owner run `setupTriggers`. (**Do not** run `setupTriggers` while `TRIGGER_RESET_FLAG` is still `"true"`, or the new triggers will also self-delete.)
5. If the previous owner manually created a form submission trigger (`onFormSubmit`), recreate it in the Apps Script editor after `clearTriggerResetFlag` (`setupTriggers` only registers `runDailyBatch`; do not create it while `TRIGGER_RESET_FLAG` is `"true"`).
6. If the new owner processes a different dataset (for example, personal Gmail), delete `DAILY_BATCH_CURSOR` before starting. If you want to resume an interrupted batch on the same dataset immediately instead of waiting for the next scheduled run, run `continueDailyBatch` once manually (it exits with 0 items processed if no cursor exists).

> **Note**: If the previous owner's Google account has already been deleted, their triggers are already disabled and will never fire (so self-cleaning does not run). In that case, the new owner can run `setupTriggers` without risking duplicate execution — if `requestTriggerReset` was already executed, be sure to run `clearTriggerResetFlag` first so the new triggers do not self-clean.

## Using Clasp authentication in CI/CD workflow with `@ciderjs/clasp-auth`

1. Install dependencies with `pnpm install` and commit the generated `pnpm-lock.yaml`.
2. Run `pnpm exec clasp login` and `gh auth login`. Ensure `.clasp.json` points to the intended Apps Script project and uses `dist` as its `rootDir`.
3. Run `pnpm run auth repoOwner/repoName` from the project directory to upload `CLASPRC_JSON` and `CLASP_JSON` to GitHub Actions Secrets.
4. Build and push code via `pnpm run build` and `pnpm run push`, then run `setupTriggers` once from the Apps Script editor to register scheduled triggers safely without duplicates.

## Documentation

- [Gasbombe Official Reference](https://ciderlabs.link/docs/gasbombe)
