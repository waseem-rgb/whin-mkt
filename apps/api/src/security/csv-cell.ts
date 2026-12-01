// M03 system test (CW8): the ONE rule for every CSV cell the API writes (audit log, contact and
// privacy exports, import problem files). The web app's DataGrid export uses the same rule
// (packages/whin-ui/src/csv.ts — the API cannot import that package, its rootDir is src).
// A cell starting with = + - @, a tab or a carriage return can run as a formula in Excel, Sheets
// or LibreOffice (CSV injection), so it gets a leading apostrophe. The only exception is a plain
// number such as "-1500.50" or "-12,500.00": it cannot run anything and stays a number.

const PLAIN_NUMBER = /^-?\d[\d,]*(?:\.\d+)?$/;

/** The text of a cell, made safe to open in a spreadsheet (not yet quoted). */
export function neutraliseCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /^[=+\-@\t\r]/.test(text) && !PLAIN_NUMBER.test(text) ? `'${text}` : text;
}

/** A safe cell, quoted when it holds a comma, quote or line break (or always, with `always`). */
export function csvCell(value: string | number | null | undefined, always = false): string {
  const safe = neutraliseCell(value);
  return always || /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
