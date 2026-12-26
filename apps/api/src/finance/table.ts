import { parse } from 'csv-parse/sync';
import { SaxesParser } from 'saxes';
import { fromBufferPromise } from 'yauzl';

const utf8 = (bytes: Buffer) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const invalid = (): never => {
  throw new Error('Unsupported statement');
};
const limit = 2000;
type Line = { cells: string[]; row: number };
type Sheet = { name: string; lines: Line[] };
type Workbook = { sheets: Sheet[]; epoch1904: boolean };
export type StatementTable = {
  rows: Record<string, string>[];
  numbers: number[];
  sheet: string;
  epoch1904: boolean;
  currency?: string;
};

function xmlParser() {
  const parser = new SaxesParser();
  parser.on('doctype', invalid);
  return parser;
}

// Numeric cells remain source text. The adapter interprets only known date columns as serials.
function sheet(xml: string, strings: string[], shared: boolean) {
  const lines: Line[] = [];
  const parser = xmlParser();
  let value = '',
    type = '',
    column = -1,
    reading = false,
    depth = 0,
    formula = false;
  let row: Line | undefined;
  parser.on('opentag', ({ name, attributes: a }) => {
    if (++depth > 40 || name.includes(':')) invalid();
    if (shared && name === 'si') value = '';
    if (!shared && name === 'row') {
      if (row || lines.length > limit + 100) invalid();
      const position = a.r === undefined ? lines.length + 1 : Number.parseInt(a.r, 10);
      if (!Number.isSafeInteger(position) || position <= (lines.at(-1)?.row ?? 0)) invalid();
      row = { cells: [], row: position };
    }
    if (!shared && name === 'c') {
      const ref = /^([A-Z]{1,2})\d+$/.exec(a.r ?? '');
      if (!row || !ref || column !== -1) return invalid();
      column = [...ref[1]!].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
      if (column < row.cells.length || column >= 96) invalid();
      type = a.t ?? 'n';
      formula = false;
      value = '';
    }
    if (name === 'f') formula = true;
    reading = name === 't' || name === 'v';
  });
  parser.on('text', (text) => {
    if (reading) value += text;
    if (value.length > 4096) invalid();
  });
  parser.on('closetag', ({ name }) => {
    depth--;
    reading = false;
    if (shared && name === 'si') {
      if (strings.length >= 100000) invalid();
      strings.push(value);
    }
    if (!shared && name === 'c') {
      if (!row || column < 0) return invalid();
      if (type === 's') {
        if (!/^\d+$/.test(value)) invalid();
        value = strings[Number.parseInt(value, 10)] ?? invalid();
      }
      while (row.cells.length < column) row.cells.push('');
      // Reject formulas/errors in the selected table. Never evaluate or use cached formula results.
      row.cells.push(formula || !['s', 'inlineStr', 'str', 'n', 'd', 'b'].includes(type) ? '\0' : value);
      column = -1;
    }
    if (!shared && name === 'row') {
      lines.push(row ?? invalid());
      row = undefined;
    }
  });
  parser.write(xml).close();
  return lines;
}

async function workbook(buffer: Buffer): Promise<Workbook> {
  const zip = await fromBufferPromise(buffer, { lazyEntries: true });
  const files = new Map<string, string>();
  let total = 0;
  try {
    if (zip.entryCount > 256) invalid();
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      if (entry.isEncrypted() || /vbaProject|externalLinks/i.test(name)) invalid();
      if (!/^xl\/(worksheets\/sheet\d+|sharedStrings|workbook)\.xml$/.test(name)) continue;
      if (files.has(name) || entry.uncompressedSize > 8_000_000) invalid();
      const chunks: Buffer[] = [];
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        total += chunk.length;
        if (total > 14_000_000) invalid();
        chunks.push(chunk);
      }
      files.set(name, utf8(Buffer.concat(chunks)));
    }
  } finally {
    zip.close();
  }
  let epoch1904 = false;
  const book = files.get('xl/workbook.xml');
  if (book) {
    const parser = xmlParser();
    parser.on('opentag', ({ name, attributes }) => {
      if (name === 'workbookPr') epoch1904 = ['1', 'true'].includes(attributes.date1904 ?? '');
    });
    parser.write(book).close();
  }
  const strings: string[] = [];
  const dictionary = files.get('xl/sharedStrings.xml');
  if (dictionary) sheet(dictionary, strings, true);
  const sheets: Sheet[] = [];
  for (const [name, xml] of files)
    if (name.startsWith('xl/worksheets/')) {
      if (sheets.length >= 16) invalid();
      sheets.push({ name, lines: sheet(xml, strings, false) });
    }
  return { sheets, epoch1904 };
}

function csv(bytes: Buffer, source?: string): Workbook {
  let text: string;
  try {
    text = utf8(bytes);
  } catch {
    if (source !== 'MBANK') return invalid();
    text = new TextDecoder('windows-1250', { fatal: true }).decode(bytes);
  }
  // Statements may start with a bank/account preamble containing a different number of fields.
  const sample = text.split(/\r?\n/, 100);
  const separator =
    [',', ';', '\t'].find((delimiter) =>
      sample.some((line) => header({ cells: line.split(delimiter), row: 0 }, source)),
    ) ?? invalid();
  const parsed = parse(text, {
    delimiter: separator,
    info: true,
    relax_column_count: true,
    skip_empty_lines: true,
    max_record_size: 32768,
    to: limit + 102,
  }) as unknown as { record: string[]; info: { lines: number } }[];
  if (parsed.length >= limit + 102) invalid();
  return {
    sheets: [{ name: 'csv', lines: parsed.map(({ record, info }) => ({ row: info.lines, cells: record })) }],
    epoch1904: false,
  };
}

export const field = (s: string) =>
  s
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]/g, '');
function header(line: Line, source?: string) {
  const keys = new Set(line.cells.map(field));
  const has = (...names: string[]) => names.some((k) => keys.has(k));
  if (
    has('date', 'time', 'czas', 'data', 'completeddate') &&
    has('kind', 'action', 'type', 'typ', 'akcja', 'operacja') &&
    has(
      'newquantity',
      'newshares',
      'quantityafter',
      'liczbaakcjipo',
      'currencyconversionfromamount',
      'fromamount',
      'soldamount',
      'kwotazrodlowa',
    )
  )
    return true;
  if (source === 'XTB' && !has('kind'))
    return (
      has('type', 'typ', 'rodzaj') &&
      has('comment', 'komentarz', 'description', 'opis') &&
      has('amount', 'kwota', 'wartosc') &&
      has('time', 'czas', 'data', 'date')
    );
  if (
    has(
      'date',
      'data',
      'dataoperacji',
      'datazakonczenia',
      'completeddate',
      'completedat',
      'transactiondate',
      'bookingdate',
      'datatransakcji',
      'dataksiegowania',
      'transactiondatetime',
      'transactiontime',
      'czastransakcji',
      'dataukonczenia',
    ) &&
    has('amount', 'kwota', 'kwotapln', 'transactionamount', 'kwotatransakcji', 'debit', 'obciazenie')
  )
    return true;
  if (has('action', 'akcja', 'operacja') && has('total', 'suma', 'razem', 'wartosc') && has('time', 'czas', 'data'))
    return true;
  if (
    has('spotpairs', 'basecoin', 'instid', 'symbol', 'instrumentid', 'pairs', 'pair', 'tradingpair', 'market') &&
    has('side', 'action', 'direction', 'isbuyer')
  )
    return true;
  return (
    has('txid', 'transactionhash', 'transactionidtxid') &&
    has('amount', 'settlementamount', 'depositamount', 'withdrawalamount', 'quantity', 'finalamount') &&
    has('crypto', 'coin', 'currency', 'asset', 'cryptocurrency')
  );
}

function currencyOf(lines: Line[]) {
  const codes = new Set<string>();
  for (const { cells } of lines)
    for (const [i, c] of cells.entries()) {
      const m = /^#?(?:account currency|waluta rachunku|waluta konta|currency|waluta)\s*[:=]?\s*([A-Z]{3})?$/i.exec(
        c.trim(),
      );
      if (m) {
        const code = (m[1] ?? cells[i + 1] ?? '').trim().toUpperCase();
        if (/^[A-Z]{3}$/.test(code)) codes.add(code);
      }
    }
  return codes.size === 1 ? [...codes][0] : undefined;
}

export async function readTable(bytes: Buffer, format: 'csv' | 'xlsx', source?: string): Promise<StatementTable> {
  if (!bytes.length || bytes.length > 750000) invalid();
  const book = format === 'xlsx' ? await workbook(bytes) : csv(bytes, source);
  const found = book.sheets
    .map((s) => ({ ...s, index: s.lines.slice(0, 100).findIndex((l) => header(l, source)) }))
    .filter((s) => s.index >= 0);
  // One authoritative table. Position summaries in broker workbooks must never become executions.
  if (found.length !== 1) invalid();
  const { name, lines, index } = found[0]!;
  const labels = lines[index]!.cells.map((s) => s.trim());
  const rows: Record<string, string>[] = [];
  const numbers: number[] = [];
  const names = labels.filter(Boolean);
  if (
    names.length > 96 ||
    new Set(names).size !== names.length ||
    names.some((n) => n.length > 100 || n.includes('\0'))
  )
    invalid();
  for (const { cells, row } of lines.slice(index + 1)) {
    if (!cells.some((c) => c.trim())) continue;
    if (cells.some((v, i) => v.length > 1024 || v.includes('\0') || (!labels[i] && v.trim()))) invalid();
    if (format === 'csv' && cells.length < labels.length && labels.slice(cells.length).some(Boolean)) invalid();
    rows.push(Object.fromEntries(labels.flatMap((label, i) => (label ? [[label, cells[i]?.trim() ?? '']] : []))));
    numbers.push(row);
  }
  if (!rows.length || rows.length > limit) invalid();
  return { rows, numbers, sheet: name, epoch1904: book.epoch1904, currency: currencyOf(lines.slice(0, index)) };
}

export async function table(bytes: Buffer, format: 'csv' | 'xlsx', source?: string) {
  return (await readTable(bytes, format, source)).rows;
}
