export interface FakeSheetHandle {
  readonly name: string;
  readonly rows: unknown[][];
  readonly sheet: GoogleAppsScript.Spreadsheet.Sheet;
}

export interface FakeSpreadsheetOptions {
  readonly id?: string;
  readonly name?: string;
}

export interface FakeSpreadsheetHandle {
  readonly spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet;
  readonly sheets: Map<string, FakeSheetHandle>;
  readonly getSheetRows: (name: string) => unknown[][];
}

interface ParsedRangeCoords {
  readonly startRow: number;
  readonly startCol: number;
  readonly numRows: number;
  readonly numCols: number;
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (const ch of letters.toUpperCase()) {
    index = index * 26 + (ch.charCodeAt(0) - 64);
  }
  return index;
}

function parseA1Notation(a1Notation: string): ParsedRangeCoords {
  const trimmed = a1Notation.trim();
  const singleOrRange = trimmed.includes("!")
    ? (trimmed.split("!").pop() ?? "")
    : trimmed;
  const match = /^([A-Za-z]+)(\d+)(?::([A-Za-z]+)(\d+))?$/.exec(singleOrRange);
  if (match == null) {
    throw new Error(`Invalid A1 notation: "${a1Notation}".`);
  }

  const startCol = columnLettersToIndex(match[1] as string);
  const startRow = Number(match[2]);
  const endCol = match[3] != null ? columnLettersToIndex(match[3]) : startCol;
  const endRow = match[4] != null ? Number(match[4]) : startRow;

  if (startRow < 1 || endRow < startRow || startCol < 1 || endCol < startCol) {
    throw new Error(`Invalid A1 range bounds: "${a1Notation}".`);
  }

  return {
    startRow,
    startCol,
    numRows: endRow - startRow + 1,
    numCols: endCol - startCol + 1,
  };
}

/**
 * `getValues()` / `setValues()` / A1 記法 / 行削除等をインメモリで再現する軽量 Sheet フェイク。
 */
export function createFakeSheet(
  initialRows: readonly (readonly unknown[])[] = [],
  name = "Sheet1",
): FakeSheetHandle {
  const rows: unknown[][] = initialRows.map((row) => [...row]);

  const readBlock = (
    startRow: number,
    startCol: number,
    numRows: number,
    numCols: number,
  ): unknown[][] => {
    const result: unknown[][] = [];
    for (let r = 0; r < numRows; r++) {
      const sourceRow = rows[startRow - 1 + r] ?? [];
      const sliced: unknown[] = [];
      for (let c = 0; c < numCols; c++) {
        sliced.push(sourceRow[startCol - 1 + c] ?? "");
      }
      result.push(sliced);
    }
    return result;
  };

  const writeBlock = (
    startRow: number,
    startCol: number,
    numRows: number,
    numCols: number,
    newValues: readonly (readonly unknown[])[],
  ): void => {
    if (newValues.length !== numRows) {
      throw new Error(
        `The number of rows in the data (${newValues.length}) does not match the number of rows in the range (${numRows}).`,
      );
    }

    for (let r = 0; r < newValues.length; r++) {
      const sourceRow = newValues[r] as readonly unknown[];
      if (sourceRow.length !== numCols) {
        throw new Error(
          `The number of columns in the data (${sourceRow.length}) does not match the number of columns in the range (${numCols}).`,
        );
      }

      const targetRowIndex = startRow - 1 + r;
      while (rows.length <= targetRowIndex) {
        rows.push([]);
      }
      const targetRow = rows[targetRowIndex] as unknown[];
      for (let c = 0; c < sourceRow.length; c++) {
        targetRow[startCol - 1 + c] = sourceRow[c];
      }
    }
  };

  const getLastColumn = (): number => {
    let maxCols = 0;
    for (const row of rows) {
      if (row.length > maxCols) {
        maxCols = row.length;
      }
    }
    return maxCols;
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
      setValues: (values: unknown[][]) => {
        writeBlock(startRow, startCol, numRows, numCols, values);
        return range;
      },
      getValue: () => readBlock(startRow, startCol, 1, 1)[0]?.[0] ?? "",
      setValue: (value: unknown) => {
        writeBlock(startRow, startCol, 1, 1, [[value]]);
        return range;
      },
      clearContent: () => {
        const emptyRows = Array.from({ length: numRows }, () =>
          Array.from({ length: numCols }, () => ""),
        );
        writeBlock(startRow, startCol, numRows, numCols, emptyRows);
        return range;
      },
    };
    return range;
  };

  const sheet = {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn,
    getRange: (
      rowOrA1: number | string,
      startCol?: number,
      numRows = 1,
      numCols = 1,
    ) => {
      if (typeof rowOrA1 === "string") {
        const coords = parseA1Notation(rowOrA1);
        return createRange(
          coords.startRow,
          coords.startCol,
          coords.numRows,
          coords.numCols,
        );
      }
      return createRange(rowOrA1, startCol ?? 1, numRows, numCols);
    },
    getDataRange: () =>
      createRange(1, 1, Math.max(1, rows.length), Math.max(1, getLastColumn())),
    appendRow: (row: unknown[]) => {
      rows.push([...row]);
      return sheet;
    },
    deleteRow: (rowPosition: number) => {
      if (rowPosition >= 1 && rowPosition <= rows.length) {
        rows.splice(rowPosition - 1, 1);
      }
      return sheet;
    },
    deleteRows: (rowPosition: number, howMany: number) => {
      if (rowPosition >= 1 && howMany > 0) {
        rows.splice(rowPosition - 1, howMany);
      }
      return sheet;
    },
    clear: () => {
      rows.length = 0;
      return sheet;
    },
    clearContents: () => {
      rows.length = 0;
      return sheet;
    },
  } as unknown as GoogleAppsScript.Spreadsheet.Sheet;

  return { name, rows, sheet };
}

/**
 * 複数シートの取得・作成・削除を再現するインメモリ Spreadsheet フェイク。
 */
export function createFakeSpreadsheet(
  initialSheets: Readonly<Record<string, readonly (readonly unknown[])[]>> = {},
  options?: FakeSpreadsheetOptions,
): FakeSpreadsheetHandle {
  const spreadsheetId = options?.id ?? "fake-spreadsheet-id";
  const spreadsheetName = options?.name ?? "Fake Spreadsheet";
  const sheets = new Map<string, FakeSheetHandle>();

  for (const [sheetName, rows] of Object.entries(initialSheets)) {
    sheets.set(sheetName, createFakeSheet(rows, sheetName));
  }

  const spreadsheet = {
    getId: () => spreadsheetId,
    getName: () => spreadsheetName,
    getSheetByName: (name: string) => sheets.get(name)?.sheet ?? null,
    insertSheet: (name?: string) => {
      const resolvedName = name ?? `Sheet${sheets.size + 1}`;
      if (sheets.has(resolvedName)) {
        throw new Error(
          `A sheet with the name "${resolvedName}" already exists.`,
        );
      }
      const handle = createFakeSheet([], resolvedName);
      sheets.set(resolvedName, handle);
      return handle.sheet;
    },
    deleteSheet: (targetSheet: GoogleAppsScript.Spreadsheet.Sheet) => {
      sheets.delete(targetSheet.getName());
    },
    getSheets: () => Array.from(sheets.values(), (entry) => entry.sheet),
    getActiveSheet: () => {
      const first = sheets.values().next().value;
      if (first != null) {
        return first.sheet;
      }
      const created = createFakeSheet([], "Sheet1");
      sheets.set("Sheet1", created);
      return created.sheet;
    },
  } as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet;

  return {
    spreadsheet,
    sheets,
    getSheetRows: (name: string) => sheets.get(name)?.rows ?? [],
  };
}
