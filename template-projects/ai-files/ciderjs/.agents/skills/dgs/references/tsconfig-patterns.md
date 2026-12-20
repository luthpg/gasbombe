# `tsconfig.json` & Project Layout Patterns for GAS Library Types

## Why No Triple-Slash Directives Are Needed

TypeScript automatically loads all `.d.ts` files matched by `tsconfig.json`'s `include` array—**even when `compilerOptions.types` is explicitly restricted** (e.g., `"types": ["google-apps-script"]`).

`compilerOptions.types` only restricts automatic loading from `node_modules/@types`; it does **not** ignore local `.d.ts` files included in the project.

## Pattern 1: Standard `clasp` + TypeScript Project

```text
project/
├── .clasp.json          # { "scriptId": "...", "rootDir": "./src" }
├── .claspignore         # ensure **/*.d.ts is ignored
├── tsconfig.json        # "include": ["src/**/*", "types/**/*"]
├── types/
│   └── dgs/
│       ├── oauth2.d.ts
│       └── globals.d.ts
└── src/
    ├── appsscript.json
    └── main.ts          # OAuth2.createService(...) works globally
```

- Placing `types/dgs/` outside `src/` (and adding `"types/**/*.d.ts"` to `tsconfig.json` `include`) guarantees `.d.ts` files are never touched by `clasp push`.
- If `tsconfig.json` has no `include` field (defaulting to all `.ts`/`.d.ts` in the project), `types/dgs/` is picked up automatically.

## Pattern 2: Frontend + GAS Server Monorepo (e.g. `@ciderjs/gasbombe`, Vite + clasp)

```text
project/
├── .clasp.json          # { "rootDir": "./dist" } or { "rootDir": "./server" }
├── tsconfig.app.json    # Browser frontend (React/Vue) — DO NOT include types/dgs here
├── tsconfig.gas.json    # Server-side GAS — include server/types/dgs/**/*.d.ts here
├── src/                 # Frontend code (browser runtime: GAS libraries do NOT exist here)
└── server/
    ├── appsscript.json
    ├── types/
    │   └── dgs/
    │       ├── oauth2.d.ts
    │       └── globals.d.ts
    └── index.ts
```

- Always scope `types/dgs/` to the **server-side** `tsconfig` so frontend code cannot accidentally reference GAS-only globals like `OAuth2`.

## `.claspignore` Safety Check

If `types/dgs/` is placed inside `.clasp.json`'s `rootDir`, ensure `.claspignore` includes:

```text
**/*.d.ts
```
