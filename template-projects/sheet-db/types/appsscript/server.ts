export interface WebAppParams<T extends string = string> {
  queryString: string;
  parameter: Record<T, string>;
  parameters: Record<T, string[]>;
  contextPath: string;
  contentLength: number;
  pathInfo?: string;
}

export type ServerParams = WebAppParams & {
  siteTitle: string;
  userAddress: string;
  initialRoute?: string;
  uiMode?: "sidebar" | "modal" | "webapp";
};
