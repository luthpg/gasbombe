declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * SpreadSheetsSQL for Google Apps Script (`SpreadSheetsSQL`)
     * @scriptId 17p1ghyOkbWOhdE4bdBFhOXL079I-yt5xd0LAi00Zs5N-bUzpQtN7iT1a
     * @see https://github.com/roana0229/spreadsheets-sql
     */
    namespace SpreadSheetsSQL {
      interface SpreadSheetsSQLInstance {
        select(selects: string[]): SpreadSheetsSQLInstance;
        filter(filter: string): SpreadSheetsSQLInstance;
        orderBy(orderBy: string[], asc?: boolean): SpreadSheetsSQLInstance;
        result<T = Record<string, unknown>>(): T[];
        insertRows(data: Record<string, unknown>[]): SpreadSheetsSQLInstance;
        updateRows(
          data: Record<string, unknown>,
          filter?: string,
        ): SpreadSheetsSQLInstance;
        deleteRows(filter?: string): SpreadSheetsSQLInstance;
        resizeToFit(): SpreadSheetsSQLInstance;
      }

      function open(id: string, name: string): SpreadSheetsSQLInstance;
    }
  }
}
