// M01-02 (copied from WHIN-Finance's imports/spreadsheet.ts): reading and writing the files of an import: CSV (UTF-8, with or without a byte order
// mark, comma, semicolon or tab separated) and Excel .xlsx (the first sheet). Every cell is read as
// text, so the import types check amounts and dates themselves, the same way for both formats.
import { inflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { ApiError } from '../../errors/api-error.js';

export type FileFormat = 'csv' | 'xlsx';

/** A file's column headings (its first row) and the rows below them, as text. */
export type Sheet = { headings: string[]; rows: { row: number; cells: string[] }[] };

export const MAX_FILE_MB = 10;
export const MAX_ROWS = 50_000;

/**
 * Self-check of #131 (M2): what an .xlsx file may hold, checked from the zip's own directory
 * before ExcelJS sees it (no entry larger than this is ever decompressed), then while reading.
 * A 105 KB file with one cell in column XFD on each row, or a 395 KB file that unzips to 400 MB,
 * used to take the API's memory up to its limit.
 */
export const WORKBOOK_LIMITS = {
  /** Files inside the workbook. */
  entries: 500,
  /** All its files, unzipped. */
  unzippedBytes: 50 * 1024 * 1024,
  /** Columns read (the last used one; a cell beyond it refuses the file). */
  columns: 256,
} as const;

/** How many rows and columns one caller reads at most (the defaults: ORG-06 imports). */
export type SheetLimits = { maxRows: number; maxColumns: number };

const IMPORT_LIMITS: SheetLimits = {
  // Headings, blank and trailing rows included; readSheet checks the data rows exactly.
  maxRows: MAX_ROWS + 1_000,
  maxColumns: WORKBOOK_LIMITS.columns,
};

const ZIP_START = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/** CSV or Excel, from the file's first bytes rather than its name. */
export function formatOf(data: Buffer, fileName: string): FileFormat {
  if (data.subarray(0, 4).equals(ZIP_START)) {
    if (!/\.xlsx$/i.test(fileName)) throw new ApiError(400, 'import_file_type');
    return 'xlsx';
  }
  if (!/\.(csv|txt)$/i.test(fileName) || data.includes(0)) {
    throw new ApiError(400, 'import_file_type');
  }
  return 'csv';
}

export async function readSheet(data: Buffer, format: FileFormat): Promise<Sheet> {
  const all = format === 'csv' ? readCsv(data) : await readXlsx(data, IMPORT_LIMITS);
  // Rows with nothing in them (often at the end of a sheet) are left out.
  const rows = all.filter((row) => row.cells.some((cell) => cell.trim() !== ''));
  const [header, ...body] = rows;
  if (!header || body.length === 0) throw new ApiError(400, 'import_no_header');
  if (body.length > MAX_ROWS) {
    throw new ApiError(400, 'import_too_many_rows');
  }
  return { headings: uniqueHeadings(header.cells), rows: body };
}

/**
 * B1 (Module 3, bank statements): every row of a CSV or the first sheet of an .xlsx file as text,
 * blank rows included, for files whose headings sit below a few lines of other text.
 */
export async function readRows(
  data: Buffer,
  format: FileFormat,
  limits: SheetLimits = IMPORT_LIMITS,
): Promise<{ row: number; cells: string[] }[]> {
  return format === 'csv' ? readCsv(data) : readXlsx(data, limits);
}

/** Empty or repeated headings get a name, so every column can be chosen. */
export function uniqueHeadings(cells: string[]): string[] {
  const seen = new Map<string, number>();
  return cells.map((cell, index) => {
    const base = cell.trim() || `Column ${index + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

/** RFC 4180 CSV: quoted fields may hold separators, quotes ("") and line breaks. */
export function readCsv(data: Buffer): { row: number; cells: string[] }[] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw new ApiError(400, 'import_file_unreadable');
  }
  if (text.startsWith('﻿')) text = text.slice(1);
  const separator = separatorOf(text);
  const rows: { row: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowStart = 1;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') quoted = false;
      else {
        if (char === '\n') line++;
        cell += char;
      }
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) {
      cells.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      cells.push(cell);
      rows.push({ row: rowStart, cells });
      cells = [];
      cell = '';
      line++;
      rowStart = line;
    } else cell += char;
  }
  if (cell !== '' || cells.length > 0) {
    cells.push(cell);
    rows.push({ row: rowStart, cells });
  }
  return rows;
}

/** Comma unless the first line has more semicolons or tabs (as some European Excel versions save). */
function separatorOf(text: string): string {
  const firstLine = text.slice(0, text.search(/\r|\n|$/));
  const count = (char: string) => firstLine.split(char).length - 1;
  const [best] = [',', ';', '\t'].sort((a, b) => count(b) - count(a));
  return count(best!) > 0 ? best! : ',';
}

async function readXlsx(
  data: Buffer,
  limits: SheetLimits,
): Promise<{ row: number; cells: string[] }[]> {
  checkWorkbookZip(data);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new ApiError(400, 'import_file_unreadable');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new ApiError(400, 'import_no_header');
  const rows: { row: number; cells: string[] }[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, number) => {
    if (rows.length >= limits.maxRows) {
      throw new ApiError(400, 'import_too_many_rows');
    }
    // Only the cells that exist: a row's one cell in column XFD is not 16,384 cells.
    const cells: string[] = [];
    row.eachCell({ includeEmpty: false }, (cell, column) => {
      if (column > limits.maxColumns) {
        throw new ApiError(400, 'import_too_many_columns');
      }
      while (cells.length < column - 1) cells.push('');
      cells.push(cellText(cell.value));
    });
    rows.push({ row: number, cells });
  });
  return rows;
}

const EOCD = 0x06054b50;
const CENTRAL_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;

const tooLarge = () =>
  new ApiError(400, 'import_workbook_too_large');
const unreadableWorkbook = () => new ApiError(400, 'import_file_unreadable');

/**
 * Reads the zip's central directory (never trusting it alone) and refuses, before anything is
 * unzipped for ExcelJS: too many files, too much once unzipped, a zip64 or encrypted entry, a
 * macro project (.xlsm saved as .xlsx) and links to other workbooks. Each entry is then
 * inflated once with its stated size as the ceiling, so an entry that lies about its size stops
 * there instead of filling the memory.
 */
export function checkWorkbookZip(data: Buffer): void {
  const end = endOfDirectory(data);
  const entries = data.readUInt16LE(end + 10);
  const directorySize = data.readUInt32LE(end + 12);
  const directoryStart = data.readUInt32LE(end + 16);
  if (entries === 0xffff || directoryStart === 0xffffffff) throw tooLarge();
  if (entries > WORKBOOK_LIMITS.entries) throw tooLarge();
  if (directoryStart + directorySize > end) throw unreadableWorkbook();
  let at = directoryStart;
  let total = 0;
  for (let index = 0; index < entries; index++) {
    if (at + 46 > end || data.readUInt32LE(at) !== CENTRAL_ENTRY) throw unreadableWorkbook();
    const flags = data.readUInt16LE(at + 8);
    const method = data.readUInt16LE(at + 10);
    const compressed = data.readUInt32LE(at + 20);
    const size = data.readUInt32LE(at + 24);
    const nameLength = data.readUInt16LE(at + 28);
    const extraLength = data.readUInt16LE(at + 30);
    const commentLength = data.readUInt16LE(at + 32);
    const localStart = data.readUInt32LE(at + 42);
    const name = data.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    if (size === 0xffffffff || compressed === 0xffffffff) throw tooLarge();
    total += size;
    if (total > WORKBOOK_LIMITS.unzippedBytes) throw tooLarge();
    // Bit 0: encrypted. An Excel file is never a zip with encrypted entries.
    if (flags & 1) throw unreadableWorkbook();
    if (/vbaProject/i.test(name) || /^xl\/externalLinks\//i.test(name)) {
      throw new ApiError(400, 'import_workbook_macros');
    }
    checkEntrySize(data, localStart, method, compressed, size);
    at += 46 + nameLength + extraLength + commentLength;
  }
}

/** Where the zip's "end of central directory" record starts (it may be followed by a comment). */
function endOfDirectory(data: Buffer): number {
  const lowest = Math.max(0, data.length - 22 - 0xffff);
  for (let at = data.length - 22; at >= lowest; at--) {
    if (data.readUInt32LE(at) === EOCD) return at;
  }
  throw unreadableWorkbook();
}

/** Inflates one entry with its stated size as the ceiling: refused when it is larger. */
function checkEntrySize(
  data: Buffer,
  localStart: number,
  method: number,
  compressed: number,
  size: number,
): void {
  if (localStart + 30 > data.length || data.readUInt32LE(localStart) !== LOCAL_ENTRY) {
    throw unreadableWorkbook();
  }
  const start =
    localStart + 30 + data.readUInt16LE(localStart + 26) + data.readUInt16LE(localStart + 28);
  if (start + compressed > data.length) throw unreadableWorkbook();
  if (method === 0) {
    if (compressed !== size) throw unreadableWorkbook();
    return;
  }
  if (method !== 8) throw unreadableWorkbook();
  let inflated: Buffer;
  try {
    inflated = inflateRawSync(data.subarray(start, start + compressed), {
      maxOutputLength: Math.max(size, 1),
    });
  } catch (error) {
    if (error instanceof RangeError) throw tooLarge();
    throw unreadableWorkbook();
  }
  if (inflated.length !== size) throw unreadableWorkbook();
}

/** A cell as text: dates as YYYY-MM-DD, numbers as typed (never in scientific notation). */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'number') return plainNumber(value);
  if (typeof value === 'string' || typeof value === 'boolean') return String(value);
  if ('richText' in value) return value.richText.map((part) => part.text).join('');
  if ('text' in value && typeof value.text === 'string') return value.text;
  if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
  if ('error' in value) return '';
  return '';
}

function plainNumber(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString('en', { useGrouping: false });
  // At most 15 significant digits are stored by Excel; this drops floating-point noise.
  return Number(value.toPrecision(15)).toLocaleString('en', {
    useGrouping: false,
    maximumFractionDigits: 10,
  });
}

/** A CSV file Excel opens correctly in any language (UTF-8 with a byte order mark). */
export function writeCsv(rows: readonly (readonly string[])[]): Buffer {
  const escape = (cell: string) => {
    // A cell starting with = + - @ would run as a formula in Excel: keep it as text.
    const safe = /^[=+\-@\t\r]/.test(cell) && !/^-?[\d.,]+$/.test(cell) ? `'${cell}` : cell;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const text = rows.map((row) => row.map(escape).join(',')).join('\r\n');
  return Buffer.concat([Buffer.from('﻿'), Buffer.from(`${text}\r\n`, 'utf8')]);
}

/** An Excel file with one sheet: bold headings, every cell kept as text. */
export async function writeXlsx(
  sheetName: string,
  rows: readonly (readonly string[])[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  for (const row of rows) sheet.addRow([...row]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((column) => {
    column.numFmt = '@';
    column.width = 22;
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
