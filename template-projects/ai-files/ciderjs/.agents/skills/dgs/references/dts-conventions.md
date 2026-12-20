# GAS Library `.d.ts` Authoring & Generation Conventions

Follow these rules whenever creating or updating a GAS library type definition file under `types/dgs/`.

## 1. Strictly Ambient Files (No Top-Level `import` / `export`)

In TypeScript, **any** top-level `import` or `export` (including `import type`) converts a `.d.ts` file into an ES module and **disables** global ambient namespace registration.

- **DO**: Write `declare namespace GoogleAppsScript { namespace Libraries { namespace <CanonicalName> { ... } } }` at top level.
- **DO NOT**: Write `export interface ...` or `import ...` at top level.
- **DO NOT**: Put `declare const <userSymbol>` inside the library definition file—that belongs exclusively in `globals.d.ts` (generated from `appsscript.json`).
- **Triple-slash reference**: Usually unnecessary when `tsconfig.json` includes `@types/google-apps-script`. If needed, use `/// <reference types="google-apps-script" />` (never `@types/google-apps-script`).

## 2. GAS Library Runtime Semantics

When a GAS library is installed with `userSymbol: "Foo"`, the Apps Script runtime exposes a global object `Foo` whose properties are the library's public top-level functions and top-level `var` constants.

- **Exclude private `_` identifiers**: In GAS, any function or variable ending with `_` (e.g., `fetchToken_`, `Service_`, `STORAGE_PREFIX_`) is private and inaccessible from consuming scripts. **Never** expose `_`-suffixed functions or variables in `.d.ts`.
- **Factory functions + `interface` return types**: GAS libraries rarely support `new Lib.ClassName()` across library boundaries. Model instances returned by factory functions (e.g., `OAuth2.createService()`, `Parser.data()`, `FirestoreApp.getFirestore()`) as `interface`s.
- **Metadata JSDoc**: Include `@scriptId` and upstream `@see` URL in the namespace JSDoc comment so `dgs-helper.mjs sync-globals` can match the file to `appsscript.json` by `libraryId` as well as namespace name.

```ts
declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * @scriptId 1B7FSrk5Zi6L1rSxxTDgDEUsPzlukDsi4KGuTMorsTQHhGBzBkMun4iDF
     * @see https://github.com/googleworkspace/apps-script-oauth2
     */
    namespace OAuth2 {
      function createService(serviceName: string): OAuth2Service;
      interface OAuth2Service {
        hasAccess(): boolean;
      }
    }
  }
}
```

## 3. GAS Editor / JSDoc → `@types/google-apps-script` Type Mapping

GAS library JSDoc uses the **runtime global service prefix** (e.g., `SpreadsheetApp.Sheet`, `DriveApp.File`), whereas `@types/google-apps-script` strips `App`/`Service` or changes casing. Always convert JSDoc types using this table:

| GAS Editor / JSDoc Notation              | `@types/google-apps-script` Type                                  |
| :--------------------------------------- | :---------------------------------------------------------------- |
| `SpreadsheetApp.Spreadsheet`             | `GoogleAppsScript.Spreadsheet.Spreadsheet`                        |
| `SpreadsheetApp.Sheet`                   | `GoogleAppsScript.Spreadsheet.Sheet`                              |
| `SpreadsheetApp.Range`                   | `GoogleAppsScript.Spreadsheet.Range`                              |
| `DriveApp.File`                          | `GoogleAppsScript.Drive.File`                                     |
| `DriveApp.Folder`                        | `GoogleAppsScript.Drive.Folder`                                   |
| `DocumentApp.Document`                   | `GoogleAppsScript.Document.Document`                              |
| `FormApp.Form`                           | `GoogleAppsScript.Forms.Form`                                     |
| `SlidesApp.Presentation`                 | `GoogleAppsScript.Slides.Presentation`                            |
| `PropertiesService.Properties`           | `GoogleAppsScript.Properties.Properties`                          |
| `CacheService.Cache`                     | `GoogleAppsScript.Cache.Cache`                                    |
| `LockService.Lock`                       | `GoogleAppsScript.Lock.Lock`                                      |
| `UrlFetchApp.HTTPResponse`               | `GoogleAppsScript.URL_Fetch.HTTPResponse`                         |
| `UrlFetchApp.URLFetchRequestOptions`     | `GoogleAppsScript.URL_Fetch.URLFetchRequestOptions`               |
| `HtmlService.HtmlOutput`                 | `GoogleAppsScript.HTML.HtmlOutput`                                |
| `ContentService.TextOutput`              | `GoogleAppsScript.Content.TextOutput`                             |
| `GmailApp.GmailMessage` / `GmailThread`  | `GoogleAppsScript.Gmail.GmailMessage` / `GmailThread`             |
| `CalendarApp.Calendar` / `CalendarEvent` | `GoogleAppsScript.Calendar.Calendar` / `CalendarEvent`            |
| `Blob` / `BlobSource`                    | `GoogleAppsScript.Base.Blob` / `GoogleAppsScript.Base.BlobSource` |
| `Utilities.DigestAlgorithm`              | `GoogleAppsScript.Utilities.DigestAlgorithm`                      |
| `Jdbc.JdbcConnection`                    | `GoogleAppsScript.JDBC.JdbcConnection`                            |
| `Exception` (Closure JSDoc)              | `Error \| unknown`                                                |

## 4. `globals.d.ts` Binding Format

`globals.d.ts` is generated automatically by `scripts/dgs-helper.mjs sync-globals`:

```ts
// Auto-generated by dgs from appsscript.json — do not edit manually.
declare const OAuth2: typeof GoogleAppsScript.Libraries.OAuth2;
```

- Calling functions under the namespace (`OAuth2.createService('drive')`) works globally with full autocompletion and inferred return types.
- If a consumer needs an explicit type annotation, they can use `GoogleAppsScript.Libraries.OAuth2.OAuth2Service` or `ReturnType<typeof OAuth2.createService>`.
