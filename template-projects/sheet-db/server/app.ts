import type { ServerParams, WebAppParams } from "~/types/appsscript/server";
import { setupSheets, syncDataValidations } from "./db/setup";
import { archiveAuditLogs } from "./log/audit-logger";

export * from "./api/ledger-api";

const SITE_TITLE = "<%= projectName %>";

function createHtmlOutput(
  initialRoute: string,
  uiMode: "sidebar" | "modal" | "webapp",
  rawEvent?: Partial<WebAppParams>,
): GoogleAppsScript.HTML.HtmlOutput {
  const template = HtmlService.createTemplateFromFile("index");
  let userAddress = "";
  try {
    userAddress = Session.getActiveUser().getEmail();
  } catch {
    userAddress = "";
  }

  const params: ServerParams = {
    queryString: rawEvent?.queryString ?? "",
    parameter: { ...(rawEvent?.parameter ?? {}), page: initialRoute },
    parameters: { ...(rawEvent?.parameters ?? {}), page: [initialRoute] },
    contextPath: rawEvent?.contextPath ?? "",
    pathInfo: rawEvent?.pathInfo ?? "",
    contentLength: rawEvent?.contentLength ?? -1,
    siteTitle: SITE_TITLE,
    userAddress,
    initialRoute,
    uiMode,
  };

  template.parameters = JSON.stringify(params);
  return template
    .evaluate()
    .setTitle(SITE_TITLE)
    .addMetaTag(
      "viewport",
      "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, minimal-ui",
    );
}

/**
 * スプレッドシートを開いた際にカスタムメニューを構築する（単純トリガー）。
 */
export function onOpen(): void {
  SpreadsheetApp.getUi()
    .createMenu("📋 資産台帳 (sheet-db)")
    .addItem("入力・履歴サイドバーを開く", "openSidebar")
    .addItem("一括入力・クリップボード取込（広画面）", "openBulkModal")
    .addSeparator()
    .addItem("シート紐付け設定・セル診断", "openSettingsModal")
    .addItem("入力規則をマスタと同期", "menuSyncValidations")
    .addItem("初期シートを構築 / 修復", "menuSetupSheets")
    .addItem("古い監査ログをアーカイブ", "menuArchiveAuditLogs")
    .addToUi();
}

export function openSidebar(): void {
  const html = createHtmlOutput("/", "sidebar");
  SpreadsheetApp.getUi().showSidebar(html);
}

export function openBulkModal(): void {
  const html = createHtmlOutput("/bulk", "modal").setWidth(980).setHeight(680);
  SpreadsheetApp.getUi().showModalDialog(html, "一括入力・引用登録");
}

export function openSettingsModal(): void {
  const html = createHtmlOutput("/settings", "modal")
    .setWidth(760)
    .setHeight(600);
  SpreadsheetApp.getUi().showModalDialog(html, "シート紐付け設定・診断");
}

export function menuSetupSheets(): void {
  setupSheets();
  SpreadsheetApp.getUi().alert("初期シートの構築・修復が完了しました。");
}

export function menuSyncValidations(): void {
  const result = syncDataValidations();
  SpreadsheetApp.getUi().alert(
    `データ入力規則を同期しました (${result.syncedColumns.join(", ") || "対象なし"})。`,
  );
}

export function menuArchiveAuditLogs(): void {
  const result = archiveAuditLogs(2000);
  if (result.archivedCount === 0) {
    SpreadsheetApp.getUi().alert("アーカイブ対象の古い監査ログはありません。");
    return;
  }
  SpreadsheetApp.getUi().alert(
    `${result.archivedCount} 件の監査ログをアーカイブしました。\n${result.archiveUrl ?? ""}`,
  );
}

export function doGet(e: WebAppParams): GoogleAppsScript.HTML.HtmlOutput {
  const page = e?.parameter?.page || "/";
  return createHtmlOutput(page, "webapp", e);
}
