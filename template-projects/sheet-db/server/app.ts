import type { ServerParams, WebAppParams } from "~/types/appsscript/server";

export * from "./api/ledger-api";

const SITE_TITLE = "<%= projectName %>";

/**
 * スタンドアロン GAS Web アプリのエントリーポイント。
 * `?page=/bulk` や `?page=/settings` のクエリで初期画面を指定できる。
 */
export function doGet(
  e?: Partial<WebAppParams>,
): GoogleAppsScript.HTML.HtmlOutput {
  const initialRoute = e?.parameter?.page || "/";
  const template = HtmlService.createTemplateFromFile("index");
  let userAddress = "";
  try {
    userAddress = Session.getActiveUser().getEmail();
  } catch {
    userAddress = "";
  }

  const params: ServerParams = {
    queryString: e?.queryString ?? "",
    parameter: { ...(e?.parameter ?? {}), page: initialRoute },
    parameters: { ...(e?.parameters ?? {}), page: [initialRoute] },
    contextPath: e?.contextPath ?? "",
    pathInfo: e?.pathInfo ?? "",
    contentLength: e?.contentLength ?? -1,
    siteTitle: SITE_TITLE,
    userAddress,
    initialRoute,
    uiMode: "webapp",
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
