export interface FakeSheetHandle {
  readonly sheetId: number;
  name: string;
  readonly rows: unknown[][];
  maxRows: number;
  maxCols: number;
  readonly numberFormats: Map<string, string>;
  readonly formulas: Map<string, string>;
  readonly sheet: GoogleAppsScript.Spreadsheet.Sheet;
}

export interface FakeSpreadsheetHandle {
  readonly id: string;
  readonly name: string;
  readonly spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet;
  readonly sheets: Map<number, FakeSheetHandle>;
  addSheet: (
    name: string,
    initialRows?: readonly (readonly unknown[])[],
    sheetId?: number,
    maxRows?: number,
    maxCols?: number,
  ) => FakeSheetHandle;
}

function unescapeApostrophe(val: unknown): unknown {
  // Google Sheets 実機互換：setValues/setValue で先頭 `'` はテキストエスケープとして消費される
  if (typeof val === "string" && val.startsWith("'")) {
    return val.slice(1);
  }
  return val;
}

export function createFakeSheet(
  name: string,
  initialRows: readonly (readonly unknown[])[] = [],
  sheetId = 1,
  initialMaxRows = Math.max(initialRows.length, 20),
  initialMaxCols = Math.max(
    initialRows.reduce((m, r) => Math.max(m, r.length), 0),
    10,
  ),
): FakeSheetHandle {
  const rows: unknown[][] = initialRows.map((r) => [...r]);
  const numberFormats = new Map<string, string>();
  const formulas = new Map<string, string>();

  const handle: FakeSheetHandle = {
    sheetId,
    name,
    rows,
    maxRows: initialMaxRows,
    maxCols: initialMaxCols,
    numberFormats,
    formulas,
    sheet: {} as GoogleAppsScript.Spreadsheet.Sheet,
  };

  const getLastColumn = () => {
    let max = 0;
    for (const r of rows) {
      if (r.length > max) max = r.length;
    }
    return max;
  };

  const readBlock = (
    startRow: number,
    startCol: number,
    numRows: number,
    numCols: number,
  ): unknown[][] => {
    const out: unknown[][] = [];
    for (let r = 0; r < numRows; r++) {
      const src = rows[startRow - 1 + r] ?? [];
      const line: unknown[] = [];
      for (let c = 0; c < numCols; c++) {
        line.push(src[startCol - 1 + c] ?? "");
      }
      out.push(line);
    }
    return out;
  };

  const writeBlock = (
    startRow: number,
    startCol: number,
    numRows: number,
    numCols: number,
    values: readonly (readonly unknown[])[],
    consumeApostrophe = true,
  ): void => {
    if (startRow + numRows - 1 > handle.maxRows) {
      throw new Error("Row exceeds maxRows");
    }
    if (startCol + numCols - 1 > handle.maxCols) {
      throw new Error("Column exceeds maxCols");
    }
    for (let r = 0; r < numRows; r++) {
      const src = values[r] ?? [];
      const rowIdx = startRow - 1 + r;
      while (rows.length <= rowIdx) rows.push([]);
      const dst = rows[rowIdx] as unknown[];
      for (let c = 0; c < numCols; c++) {
        const raw = src[c];
        dst[startCol - 1 + c] = consumeApostrophe
          ? unescapeApostrophe(raw)
          : raw;
      }
    }
  };

  const createRange = (
    startRow: number,
    startCol: number,
    numRows = 1,
    numCols = 1,
  ) => {
    const range = {
      getRow: () => startRow,
      getColumn: () => startCol,
      getNumRows: () => numRows,
      getNumColumns: () => numCols,
      getValues: () => readBlock(startRow, startCol, numRows, numCols),
      setValues: (vals: unknown[][]) => {
        writeBlock(startRow, startCol, numRows, numCols, vals, true);
        return range;
      },
      getValue: () => readBlock(startRow, startCol, 1, 1)[0]?.[0] ?? "",
      setValue: (val: unknown) => {
        writeBlock(startRow, startCol, 1, 1, [[val]], true);
        return range;
      },
      setFormula: (formula: string) => {
        formulas.set(`${startRow}:${startCol}`, formula);
        writeBlock(startRow, startCol, 1, 1, [[formula]], false);
        return range;
      },
      setFormulas: (formulaMatrix: string[][]) => {
        writeBlock(startRow, startCol, numRows, numCols, formulaMatrix, false);
        for (let r = 0; r < numRows; r++) {
          const row = formulaMatrix[r] ?? [];
          for (let c = 0; c < numCols; c++) {
            const key = `${startRow + r}:${startCol + c}`;
            const formula = row[c] ?? "";
            if (formula !== "") {
              formulas.set(key, formula);
            } else {
              formulas.delete(key);
            }
          }
        }
        return range;
      },
      setNumberFormat: (fmt: string) => {
        numberFormats.set(`${startRow}:${startCol}:${numRows}:${numCols}`, fmt);
        return range;
      },
      setFontWeight: () => range,
      setBackground: () => range,
      setDataValidation: () => range,
    };
    return range;
  };

  const sheet = {
    getSheetId: () => handle.sheetId,
    getName: () => handle.name,
    setName: (next: string) => {
      handle.name = next;
      return sheet;
    },
    getLastRow: () => rows.length,
    getLastColumn,
    getMaxRows: () => handle.maxRows,
    getMaxColumns: () => handle.maxCols,
    insertRowsAfter: (_afterPos: number, howMany: number) => {
      handle.maxRows += howMany;
      return sheet;
    },
    insertColumnsAfter: (_afterPos: number, howMany: number) => {
      handle.maxCols += howMany;
      return sheet;
    },
    deleteRows: (rowPosition: number, howMany: number) => {
      if (rowPosition >= 1 && howMany > 0) {
        rows.splice(rowPosition - 1, howMany);
        handle.maxRows = Math.max(rows.length, handle.maxRows - howMany);
      }
      return sheet;
    },
    deleteColumns: (_colPosition: number, howMany: number) => {
      handle.maxCols = Math.max(1, handle.maxCols - howMany);
      return sheet;
    },
    appendRow: (row: unknown[]) => {
      rows.push([...row]);
      if (rows.length > handle.maxRows) {
        handle.maxRows = rows.length;
      }
      return sheet;
    },
    getRange: (row: number, col: number, numRows = 1, numCols = 1) =>
      createRange(row, col, numRows, numCols),
    getDataRange: () =>
      createRange(1, 1, Math.max(1, rows.length), Math.max(1, getLastColumn())),
    hideRows: () => sheet,
    hideColumns: () => sheet,
    setFrozenRows: () => sheet,
    setColumnWidth: () => sheet,
    getProtections: () => [],
    protect: () => {
      const p = {
        setDescription: () => p,
        setWarningOnly: () => p,
      };
      return p;
    },
    getActiveRange: () => createRange(3, 1, 1, 1),
  };

  (handle as { sheet: GoogleAppsScript.Spreadsheet.Sheet }).sheet =
    sheet as unknown as GoogleAppsScript.Spreadsheet.Sheet;
  return handle;
}

export function createFakeSpreadsheet(
  id = "fake-ss-id",
  name = "Test Ledger",
): FakeSpreadsheetHandle {
  const sheets = new Map<number, FakeSheetHandle>();
  let nextSheetId = 100;

  const addSheet = (
    sheetName: string,
    initialRows: readonly (readonly unknown[])[] = [],
    sheetId?: number,
    maxRows?: number,
    maxCols?: number,
  ) => {
    const resolvedId = sheetId ?? nextSheetId++;
    if (resolvedId >= nextSheetId) {
      nextSheetId = resolvedId + 1;
    }
    const handle = createFakeSheet(
      sheetName,
      initialRows,
      resolvedId,
      maxRows,
      maxCols,
    );
    sheets.set(resolvedId, handle);
    return handle;
  };

  const spreadsheet = {
    getId: () => id,
    getName: () => name,
    getUrl: () => `https://docs.google.com/spreadsheets/d/${id}`,
    getSheets: () => Array.from(sheets.values()).map((h) => h.sheet),
    getSheetById: (sid: number) => sheets.get(sid)?.sheet ?? null,
    getSheetByName: (sname: string) =>
      Array.from(sheets.values()).find((h) => h.name === sname)?.sheet ?? null,
    insertSheet: (sname: string) => addSheet(sname).sheet,
    getActiveSheet: () => Array.from(sheets.values())[0]?.sheet ?? null,
  };

  return {
    id,
    name,
    spreadsheet:
      spreadsheet as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet,
    sheets,
    addSheet,
  };
}
