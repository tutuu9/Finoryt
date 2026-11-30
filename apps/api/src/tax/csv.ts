/**
 * RFC 4180 CSV with protection against formula injection (docs/security/threat-model.md): a cell starting
 * with = + - @ TAB or CR is prefixed with an apostrophe so spreadsheets treat it as text. Decimal strings
 * are written unchanged (no float conversion); negative numbers are not escaped.
 */
const FORMULA = /^[=+\-@\t\r]/;
const NUMERIC = /^-?\d+(\.\d+)?$/;

export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (FORMULA.test(text) && !NUMERIC.test(text)) text = `'${text}`;
  return /[",\r\n']/.test(text) || text !== text.trim() ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  // UTF-8 BOM so spreadsheet apps detect the encoding (Polish characters).
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
