declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * Google Apps Script Library `Parser`
     * @author Ivan Kutil
     * @scriptId 1Mc8BthYthXx6CoIz90-JiSzSafVnT6U3t0z_W3hLTAX5ek4w0G_EIrNw
     * @see https://github.com/kutil/Parser
     */
    namespace Parser {
      function data(content: string): ParserInstance;

      type Direction = "from" | "to";

      interface ParserInstance {
        content: string;
        direction: Direction;
        index: number;
        end?: number;
        last?: number;
        log: boolean;
        position: number;
        from(pattern: string, offset?: number): ParserInstance;
        to(pattern: string, offset?: number): ParserInstance;
        offset(index: number): ParserInstance;
        setDirection(way: Direction): ParserInstance;
        setLog(): ParserInstance;
        build(): string;
        iterate(): string[];
      }

      /** @deprecated */
      function cache(
        cacheName: string,
        expirationInSeconds: number,
        propertiesService: GoogleAppsScript.Properties.Properties,
      ): CachePro;

      /** @deprecated */
      interface CachePro {
        id?: string;
        log: boolean;
        name: string;
        expirationInSeconds: number;
        propertiesService: GoogleAppsScript.Properties.Properties;
        reset(): void;
        setLog(): CachePro;
        init(file: GoogleAppsScript.Drive.File): CachePro;
        getData<T>(callback: () => T): GoogleAppsScript.Base.Blob;
      }
    }
  }
}
