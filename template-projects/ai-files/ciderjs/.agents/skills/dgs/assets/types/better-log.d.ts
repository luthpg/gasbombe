declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * Google Apps Script BetterLog Library (`BetterLog`)
     * @scriptId 1DSyxam1ceq72bMHsE6aOVeOl94X78WCwiYPytKi7chlg4x5GqiNXSw0l
     * @see https://github.com/peterherrmann/BetterLog
     */
    namespace BetterLog {
      type LogLevel =
        | "OFF"
        | "SEVERE"
        | "WARNING"
        | "INFO"
        | "CONFIG"
        | "FINE"
        | "FINER"
        | "FINEST"
        | "ALL";

      interface BetterLogger {
        useSpreadsheet(optKey?: string, optSheetName?: string): BetterLogger;
        severe(message: unknown, ...optValues: unknown[]): BetterLogger;
        warning(message: unknown, ...optValues: unknown[]): BetterLogger;
        info(message: unknown, ...optValues: unknown[]): BetterLogger;
        config(message: unknown, ...optValues: unknown[]): BetterLogger;
        fine(message: unknown, ...optValues: unknown[]): BetterLogger;
        finer(message: unknown, ...optValues: unknown[]): BetterLogger;
        finest(message: unknown, ...optValues: unknown[]): BetterLogger;
        log(message: unknown, ...optValues: unknown[]): BetterLogger;
        setLevel(logLevel: LogLevel): BetterLogger;
        getLevel(): LogLevel;
      }

      function useSpreadsheet(
        optKey?: string,
        optSheetName?: string,
      ): BetterLogger;
      function severe(message: unknown, ...optValues: unknown[]): BetterLogger;
      function warning(message: unknown, ...optValues: unknown[]): BetterLogger;
      function info(message: unknown, ...optValues: unknown[]): BetterLogger;
      function config(message: unknown, ...optValues: unknown[]): BetterLogger;
      function fine(message: unknown, ...optValues: unknown[]): BetterLogger;
      function finer(message: unknown, ...optValues: unknown[]): BetterLogger;
      function finest(message: unknown, ...optValues: unknown[]): BetterLogger;
      function log(message: unknown, ...optValues: unknown[]): BetterLogger;
      function setLevel(logLevel: LogLevel): BetterLogger;
      function getLevel(): LogLevel;
    }
  }
}
