import type { ServerParams } from "~/types/appsscript/server";

let parameters: ServerParams = {} as ServerParams;

try {
  const parametersJson = "<?!= JSON.stringify(parameters) ?>";
  parameters = JSON.parse(
    parametersJson.slice(1, parametersJson.length - 1).replace(/\\"/g, '"'),
  );
} catch {
  parameters = {
    queryString: "",
    parameter: {},
    parameters: {},
    contextPath: "",
    pathInfo: "",
    contentLength: -1,
    siteTitle: "sheet-db 資産管理台帳",
    userAddress: "demo-user@example.com",
    initialRoute: "/",
    uiMode: "webapp",
  };
}

export { parameters };
