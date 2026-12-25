import { z } from 'zod';
import { mapMexc, mapBybitEu, mapOkxEu } from '@finoryt/integrations';
import { Dec, canonicalJson, sha256Hex, warsawLocalDate } from '@finoryt/shared';
import {
  FIAT_CURRENCIES,
  netByAsset,
  statementBalance,
  type SourceKind,
  type StatementRow,
  type VerifiedStatement,
} from '@finoryt/ledger';
import { signedAmount } from './input.js';
import { normalize, RowError, type Account, type Entry } from './statement.js';
import { field, readTable, type StatementTable } from './table.js';

type Row = Record<string, string>;
export type ImportOptions = { currency?: string; offset?: string };
const fail = (): never => {
  throw new Error('Unsupported or ambiguous source row');
};
const upper = (s: string) => s.toUpperCase();
const read = (row: Row) => {
  const fields = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    if (fields.has(field(k)) && fields.get(field(k)) !== v) fail();
    fields.set(field(k), v);
  }
  return (...keys: string[]) => keys.map((k) => fields.get(field(k))).find(Boolean) ?? '';
};
type Read = ReturnType<typeof read>;

// Excel serial dates are metadata. Convert to integral milliseconds before crossing the Date boundary.
function when(input: string, table: StatementTable, offset: string, dayOnly = false) {
  let s = input.trim();
  if (table.sheet !== 'csv' && /^\d{1,5}(\.\d+)?$/.test(s)) {
    const serial = new Dec(s);
    if (!table.epoch1904 && serial.floor().eq(60)) fail();
    const origin = table.epoch1904 ? '1904-01-01' : serial.lt(60) ? '1899-12-31' : '1899-12-30';
    const elapsed = Number.parseInt(serial.times('86400000').toFixed(0), 10);
    s = new Date(Date.parse(origin) + elapsed).toISOString().slice(0, 23);
    if (serial.isInteger() && dayOnly) s = s.slice(0, 10);
  }
  if (/^\d{13}$/.test(s)) return new Date(Number.parseInt(s, 10)).toISOString();
  s = s.replace(/^(\d\d)[./-](\d\d)[./-](\d{4})/, '$3-$2-$1').replace(/^(\d{4})\/(\d\d)\/(\d\d)/, '$1-$2-$3');
  if (s.length === 10) return z.iso.date().parse(s);
  s = s
    .replace(' ', 'T')
    .replace(/\s*UTC$/i, 'Z')
    .replace(/(\d\d:\d\d):(\d\d),/, '$1:$2.');
  if (!/(?:Z|[+-]\d\d:\d\d)$/i.test(s)) s += offset;
  return new Date(z.iso.datetime({ offset: true }).parse(s)).toISOString();
}

function value(raw: string) {
  let text = raw
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/^\+/, '')
    .replace(/−/g, '-');
  if (/^-?\d{1,3}( \d{3})+([,.]\d+)?$/.test(text)) text = text.replaceAll(' ', '');
  if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(text)) text = text.replaceAll(',', '');
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(text)) text = text.replaceAll('.', '');
  if (!/^-?\d+([.,]\d+)?([Ee][+-]?\d{1,2})?$/.test(text)) return fail();
  return new Dec(text.replace(',', '.'));
}
function unit(raw: string) {
  const m = /^([+\-−]?\d[\d., \u00a0\u202f]*?(?:[eE][+-]?\d+)?)\s*([a-zA-Z][a-zA-Z0-9]{1,19})?$/.exec(raw);
  if (!m) return fail();
  return { n: value(m[1]!), code: upper(m[2] ?? '') };
}
function signed(n: Dec, out: boolean) {
  return (out ? n.abs().negated() : n.abs()).toFixed();
}
function currency(explicit: string, suffix: string, options: ImportOptions) {
  const code = upper(explicit || suffix || options.currency || '');
  if (!FIAT_CURRENCIES.has(code) || (suffix && suffix !== code)) fail();
  return code;
}
function status(get: Read) {
  const state = field(get('State', 'Status', 'Transaction status', 'Stan', 'Status transakcji'));
  if (
    !state ||
    /^(completed|complete|success|successful|approved|booked|settled|zakonczono|zakonczona|zrealizowana|transakcjazrealizowana|transactioncompleted|zrealizowano|wykonano|wykonana|rozliczona|zaksiegowana|credited)$/.test(
      state,
    )
  )
    return true;
  if (
    /^(pending|failed|cancelled|canceled|declined|reverted|reversed|rejected|oczekujaca|oczekujace|odrzucona|anulowana|cofnieta)$/.test(
      state,
    )
  )
    return false;
  return fail();
}
function bank(source: SourceKind, get: Read, table: StatementTable, options: ImportOptions): Row | null {
  if (!status(get)) return null;
  const booking = get(
    'Completed Date',
    'Completed At',
    'Data zakończenia',
    'Data ukończenia',
    'Transaction Date',
    'Transaction Date Time',
    'Booking date',
    'Data transakcji',
    'Transaction time',
    'Czas transakcji',
    'Data operacji',
    'Data',
    'Date',
    'Data księgowania',
  );
  const date = when(booking, table, options.offset ?? '+00:00', true);
  const operation = get(
    'Type',
    'Typ',
    'Rodzaj',
    'Transaction type',
    'Typ transakcji',
    'Rodzaj transakcji',
    'Opis operacji',
  );
  if (/exchange|wymianawalut|przewalutowanie|currencyconversion/.test(field(operation))) {
    const converted = exchange(
      get,
      date,
      get('ID', 'Transaction ID'),
      get('Description', 'Opis', 'Tytuł') || operation,
      false,
    );
    if (converted) return converted;
  }
  const debit = get('debit', 'obciążenie'),
    credit = get('credit', 'uznanie');
  const explicit = get('amount', 'kwota', 'Transaction amount', 'Kwota transakcji', 'Kwota PLN');
  if (!explicit && Boolean(debit) === Boolean(credit)) fail();
  const money = unit(explicit || debit || credit);
  const code = currency(
    get('Currency', 'Waluta', 'Transaction Currency', 'Waluta transakcji') || (get('Kwota PLN') ? 'PLN' : ''),
    money.code,
    options,
  );
  const fee = unit(get('Fee', 'Opłata', 'Prowizja', 'Transaction fee') || '0');
  const type = operation;
  const direction = field(type);
  const n = explicit ? money.n : debit ? money.n.abs().negated() : money.n.abs();
  const description = [
    get('Description', 'Opis', 'Opis operacji', 'Opis transakcji', 'Title', 'Tytuł', 'Merchant name') || type,
  ];
  if (source === 'MBANK') description.push(get('Tytuł'), get('Nadawca/Odbiorca', 'Kontrahent'));
  const transfer = /transfer|przelew|topup|doladowanie|wyplatanarachunek/.test(direction);
  return {
    date,
    id: get('ID', 'Transaction ID', 'Identyfikator transakcji', 'Numer transakcji'),
    currency: code,
    description: [...new Set(description.filter(Boolean))].join(' · '),
    amount: n.toFixed(),
    kind: /exchange|wymianawalut|przewalutowanie|currencyconversion/.test(direction)
      ? 'EXCHANGE'
      : transfer
        ? 'BANK_TRANSFER'
        : n.lt(0)
          ? 'EXPENSE'
          : 'INCOME',
    fee: fee.n.abs().toFixed(),
    feeCurrency: fee.code || get('Fee Currency', 'Waluta opłaty') || code,
  };
}

// Parse explicit debits/credits only. Never reconstruct settlement from the displayed rate.
function exchange(get: Read, date: string, id: string, description: string, t212: boolean): Row | null {
  const from = get('Currency conversion from amount', 'From amount', 'Sold amount', 'Kwota źródłowa');
  const to = get('Currency conversion to amount', 'To amount', 'Received amount', 'Kwota docelowa');
  if (!from && !to) return null;
  const debit = unit(from),
    credit = unit(to);
  const ccy = currency(
    get('Currency (Currency conversion from amount)', 'From currency', 'Sold currency', 'Waluta źródłowa'),
    debit.code,
    {},
  );
  const receivedCurrency = currency(
    get('Currency (Currency conversion to amount)', 'To currency', 'Received currency', 'Waluta docelowa'),
    credit.code,
    {},
  );
  const charge = get('Currency conversion fee', 'Fee', 'Opłata', 'Prowizja');
  const total = t212 ? get('Total', 'Razem', 'Suma') : '';
  const fee = unit(charge || total || '0');
  if (total && charge && !unit(total).n.abs().eq(fee.n.abs())) fail();
  const code =
    get('Currency (Currency conversion fee)', 'Fee Currency', 'Waluta opłaty') || (t212 ? get('Currency (Total)') : '');
  if (!fee.n.isZero() && !code && !fee.code) fail();
  const feeCurrency = currency(code, fee.code, { currency: ccy });
  if (![ccy, receivedCurrency].includes(feeCurrency) || !credit.n.gt(0)) fail();
  return {
    date,
    id,
    description,
    kind: 'FX',
    amount: signed(debit.n, true),
    currency: ccy,
    received: credit.n.toFixed(),
    receivedCurrency,
    fee: fee.n.abs().toFixed(),
    feeCurrency,
  };
}

const corporateActions = new Map([
  ['stocksplit', 'SPLIT'],
  ['split', 'SPLIT'],
  ['podzialakcji', 'SPLIT'],
  ['reversestocksplit', 'REVERSE_SPLIT'],
  ['reversesplit', 'REVERSE_SPLIT'],
  ['scalenieakcji', 'REVERSE_SPLIT'],
  ['tickerchange', 'RENAME'],
  ['symbolchange', 'RENAME'],
  ['rename', 'RENAME'],
  ['zmianasymbolu', 'RENAME'],
  ['merger', 'MERGER'],
  ['fuzja', 'MERGER'],
  ['spinoff', 'SPINOFF'],
  ['wydzielenie', 'SPINOFF'],
  ['stockdividend', 'STOCK_DIVIDEND'],
  ['dywidendawakcjach', 'STOCK_DIVIDEND'],
]);
function broker(source: SourceKind, get: Read, table: StatementTable, options: ImportOptions): Row | null {
  if (!status(get)) return null;
  const t212 = source === 'TRADING_212';
  const date = when(get('Time', 'Czas', 'Data', 'Date'), table, options.offset ?? '+00:00');
  const action = field(get('Action', 'Akcja', 'Operacja', 'Type', 'Typ', 'Rodzaj'));
  const description = get('Comment', 'Komentarz', 'Description', 'Opis', 'Notes', 'Notatki', 'Name', 'Nazwa');
  const id = get('ID', 'Transaction ID', 'Numer operacji', 'Identifikator', 'Identyfikator');
  const cash = t212 ? get('Total', 'Razem', 'Suma', 'Wartość') : get('Amount', 'Kwota', 'Wartość');
  const kind = corporateActions.get(action);
  if (kind) {
    if (cash && !unit(cash).n.isZero()) fail();
    const fee = get('Fee', 'Currency conversion fee', 'Opłata', 'Prowizja');
    if (fee && !unit(fee).n.isZero()) fail();
    const instrument = upper(get('Instrument type', 'Typ instrumentu')) || 'SECURITY';
    const symbol = upper(get('Old ticker', 'Old symbol', 'Ticker', 'Symbol', 'Instrument', 'Stary symbol'));
    const newSymbol = upper(get('New ticker', 'New symbol', 'Nowy symbol'));
    const quantity = get('Old quantity', 'Quantity before', 'Old shares', 'Liczba akcji przed');
    const next = get('New quantity', 'Quantity after', 'New shares', 'Liczba akcji po', 'No. of shares', 'Quantity');
    return {
      date,
      id,
      description,
      kind,
      instrument,
      symbol,
      newSymbol,
      quantity: quantity ? value(quantity).toFixed() : '',
      newQuantity: value(next).toFixed(),
    };
  }
  const fx = [
    'currencyconversion',
    'currencyexchange',
    'fxconversion',
    'przewalutowanie',
    'wymianawalut',
    'exchange',
  ].includes(action);
  if (fx) {
    const converted = exchange(get, date, id, description, t212);
    if (converted) return converted;
    if (t212) fail();
  }
  const money = unit(cash);
  const code = currency(
    get('Currency (Total)', 'Waluta (Razem)', 'Waluta (Suma)', 'Waluta (Wartość)', 'Waluta', 'Currency'),
    money.code,
    options,
  );
  if (fx)
    return {
      date,
      id,
      description,
      kind: 'EXCHANGE',
      currency: code,
      amount: money.n.toFixed(),
      fee: unit(get('Fee', 'Opłata') || '0')
        .n.abs()
        .toFixed(),
    };
  const row: Row = { date, currency: code, description, id, amount: money.n.toFixed() };
  const buy = t212
    ? /buy$|^kupno|^zakup/.test(action)
    : /^(stockpurchase|zakupakcji|kupnoakcji|stockbuy)$/.test(action);
  const sell = t212 ? /sell$|^sprzedaz/.test(action) : /^(stocksale|sprzedazakcji|stocksell)$/.test(action);
  if (buy || sell) {
    // Cash operations and the T212 Total column are already settled amounts, including charges.
    const quantity =
      get('No. of shares', 'Liczba akcji', 'Liczba udziałów', 'Quantity', 'Volume', 'Wolumen') ||
      (!t212 ? description.match(/\b(?:BUY|SELL|KUPNO|SPRZEDAŻ)\s+([\d.,]+)(?:\/[\d.,]+)?\s*@/i)?.[1] : '');
    const symbol = upper(get('Ticker', 'Symbol', 'Instrument', 'ISIN'));
    const instrument = upper(get('Instrument type', 'Typ instrumentu'));
    if (!t212 && money.n.isNegative() !== buy) fail();
    return {
      ...row,
      kind: buy ? 'BUY' : 'SELL',
      amount: signed(money.n, buy),
      symbol,
      quantity: value(quantity ?? '')
        .abs()
        .toFixed(),
      instrument: instrument === 'ETF' ? 'ETF' : instrument === 'STOCK' ? 'STOCK' : 'SECURITY',
    };
  }
  if (/^(deposit|wplata|transferin|freefundsdeposit|brokertransferin)$/.test(action))
    return { ...row, kind: 'TRANSFER', amount: signed(money.n, false) };
  if (/^(withdrawal|withdraw|wyplata|transferout|brokertransferout)$/.test(action))
    return { ...row, kind: 'TRANSFER', amount: signed(money.n, true) };
  if (
    /dividend|dywidend|interest|odsetki|cashback|withholdingtax|podatek|commission|prowizja|fee|oplata|transfer|przelew|currencyconversion|przewalutowanie/.test(
      action,
    )
  ) {
    if (action.includes('currencyconversion') || action.includes('przewalutowanie')) return fail();
    const out = /tax|podatek|commission|prowizja|fee|oplata/.test(action) || money.n.lt(0);
    return {
      ...row,
      kind: /transfer|przelew/.test(action) ? 'TRANSFER' : out ? 'EXPENSE' : 'INCOME',
      amount: signed(money.n, out),
    };
  }
  return fail();
}

function pair(raw: string) {
  const code = upper(raw).replace(/\s/g, '');
  const parts = code.split(/[-/_]/);
  if (parts.length === 2 && parts.every(Boolean)) return parts as [string, string];
  for (const quote of ['USDT', 'USDC', 'EURC', 'FDUSD', 'USD', 'EUR', 'BTC', 'ETH', 'PLN', 'GBP', 'MX']) {
    if (code.endsWith(quote) && code.length > quote.length) return [code.slice(0, -quote.length), quote] as const;
  }
  return fail();
}

function execution(
  source: SourceKind,
  get: Read,
  table: StatementTable,
  options: ImportOptions,
  occurrences: Map<string, number>,
): Row {
  const okx = source === 'OKX_EU',
    bybit = source === 'BYBIT_EU';
  const [base, quote] = pair(get('Spot Pairs', 'Pairs', 'Trading pair', 'Pair', 'Symbol', 'Instrument ID', 'Market'));
  const side = field(get('Side', 'Direction', 'Action', 'Type'));
  if (!['buy', 'sell'].includes(side)) fail();
  const tradeType = field(get('Trade Type', 'Instrument Type'));
  if (tradeType && !['spot', 'spottrading'].includes(tradeType)) fail();
  const utc = get(
    'Timestamp (UTC)',
    'Timestamp (UTC+0)',
    'Time (UTC)',
    'Filled Time (UTC)',
    'Date (UTC)',
    'Time (UTC+0)',
  );
  const time = when(
    utc || get('Time', 'Date', 'Trade Time', 'Filled Time'),
    table,
    utc ? '+00:00' : (options.offset ?? '+00:00'),
  );
  if (time.length === 10) fail();
  const ts = String(Date.parse(time));
  const size = unit(get('Filled Quantity', 'Executed Amount', 'Amount', 'Filled Size', 'Quantity', 'Executed', 'Size'));
  const price = unit(get('Filled Price', 'Average Filled Price', 'Price', 'Avg. Filled Price', 'Trade Price'));
  if (
    (size.code && size.code !== base) ||
    (price.code && price.code !== quote) ||
    (get('Trading Unit') && upper(get('Trading Unit')) !== base)
  )
    fail();
  if (okx && get('Balance Unit') && upper(get('Balance Unit')) !== base) fail();
  const total = get('Filled Value', 'Total', 'Trade Value', 'Volume (Quote)', 'Total Amount');
  if (!total && !okx) fail();
  const gross = total ? unit(total) : { n: size.n.abs().times(price.n), code: quote };
  if (gross.code && gross.code !== quote) fail();
  if (okx && !gross.n.abs().eq(size.n.abs().times(price.n))) fail();
  const fee = unit(get('Fees', 'Fee', 'Trading Fee', 'Transaction Fee'));
  const feeAsset = upper(get('Fee Unit', 'Fee Currency', 'Fee Coin', 'Fee Token', 'Fee Asset') || fee.code);
  if ((fee.code && fee.code !== feeAsset) || (!fee.n.isZero() && !feeAsset)) fail();
  const id = okx ? get('Bill ID') : get('Transaction ID', 'Trade ID', 'ID');
  const qty = size.n.abs().toFixed(),
    px = price.n.toFixed(),
    amount = gross.n.abs().toFixed();
  const hash = sha256Hex(
    canonicalJson([
      source,
      base,
      quote,
      side,
      ts,
      qty,
      px,
      amount,
      fee.n.toFixed(),
      feeAsset,
      get('Order ID', 'Order No.'),
    ]),
  );
  const count = (occurrences.get(hash) ?? 0) + 1;
  occurrences.set(hash, count);
  const key = id || 'file-' + hash + '-' + count;
  if (okx)
    return {
      instId: base + '-' + quote,
      billId: key,
      subType: side === 'buy' ? '1' : '2',
      side,
      fillPx: px,
      fillSz: qty,
      fee: fee.n.toFixed(),
      feeCcy: feeAsset,
      ts,
    };
  if (bybit)
    return {
      BaseCoin: base,
      QuoteCoin: quote,
      Side: side,
      TradeTime: ts,
      TradeID: key,
      FilledQty: qty,
      ExecPrice: px,
      ExecValue: amount,
      TradingFee: fee.n.toFixed(),
      FeeToken: feeAsset,
    };
  return {
    id: key,
    symbol: base + quote,
    baseAsset: base,
    quoteAsset: quote,
    isBuyer: String(side === 'buy'),
    time: ts,
    qty,
    quoteQty: amount,
    price: px,
    commission: fee.n.toFixed(),
    commissionAsset: feeAsset,
  };
}

function transfer(
  account: Account,
  get: Read,
  table: StatementTable,
  options: ImportOptions,
  row: number,
): Entry | null {
  const side = field(get('Type', 'Direction', 'Transaction type'));
  const out =
    Boolean(get('Settlement Amount', 'Withdrawal Amount', 'Withdrawal address')) ||
    ['withdraw', 'withdrawal'].includes(side);
  if (!out && !get('Deposit Amount', 'Deposit Address') && side !== 'deposit') return fail();
  const statusText = field(get('Status', 'State'));
  if (
    ![
      'creditedsuccessfully',
      'withdrawalsuccessful',
      'success',
      'successful',
      'completed',
      'credited',
      'complete',
    ].includes(statusText)
  ) {
    if (statusText && !status(get)) return null;
    return fail();
  }
  const timeUTC = get('Time (UTC)', 'Timestamp (UTC)', 'Completed Time (UTC)');
  const ts = String(
    Date.parse(
      when(timeUTC || get('Time', 'Completed Time', 'Date'), table, timeUTC ? '+00:00' : (options.offset ?? '+00:00')),
    ),
  );
  const txid = get('TxID', 'Transaction hash', 'Transaction ID (TXID)');
  if (!/^[a-zA-Z0-9._-]{1,160}$/.test(txid)) fail();
  const coin = upper(get('Crypto', 'Coin', 'Currency', 'Asset', 'Cryptocurrency'));
  const principal = unit(
    get('Settlement Amount', 'Deposit Amount', 'Final Amount', 'Withdrawal Amount', 'Amount', 'Quantity'),
  );
  const fee = unit(get('Trading Fee', 'Fee', 'Withdrawal Fee', 'Network fee') || (out ? '' : '0'));
  if (
    (fee.code && fee.code !== coin) ||
    (principal.code && principal.code !== coin) ||
    !principal.n.gt(0) ||
    fee.n.lt(0) ||
    (!out && !fee.n.isZero())
  )
    fail();
  const amount = principal.n.toFixed();
  if (get('Request Amount') && !unit(get('Request Amount')).n.eq(principal.n.plus(fee.n))) fail();
  const id = get(out ? 'Withdrawal ID' : 'Deposit ID', 'ID') || txid;
  if (!/^[a-zA-Z0-9._-]{1,160}$/.test(id)) fail();
  const mapped =
    account.source === 'MEXC'
      ? mapMexc(
          account.id,
          out
            ? {
                withdrawals: [
                  { coin, id, txId: txid, amount, transactionFee: fee.n.toFixed(), status: '7', applyTime: ts },
                ],
              }
            : { deposits: [{ coin, amount, txId: txid, status: '5', insertTime: ts }] },
        )
      : account.source === 'BYBIT_EU'
        ? mapBybitEu(account.id, {
            [out ? 'depositandwithdrawal-6' : 'depositandwithdrawal-1']: [
              { Txid: txid, Coin: coin, Symbol: coin, FinalAmount: amount, Fee: fee.n.toFixed(), CompletedTime: ts },
            ],
          })
        : mapOkxEu(
            account.id,
            out
              ? {
                  withdrawals: [{ ccy: coin, wdId: id, txId: txid, amt: amount, fee: fee.n.toFixed(), state: '2', ts }],
                }
              : { deposits: [{ ccy: coin, depId: id, txId: txid, amt: amount, state: '2', ts }] },
          );
  if (
    mapped.issues.length ||
    mapped.events.length !== 1 ||
    mapped.events[0]!.legs.some((l) => !/^\d{1,20}(\.\d{1,18})?$/.test(l.quantity))
  )
    return fail();
  return { ...mapped.rawRecords[0]!, events: mapped.events, financeKind: null, row };
}

function template(source: SourceKind, row: Row) {
  if (source === 'MEXC') return 'quoteQty' in row && 'isBuyer' in row;
  if (source === 'OKX_EU') return 'instId' in row && 'fillSz' in row;
  if (source === 'BYBIT_EU') return 'BaseCoin' in row;
  if ('date' in row && 'kind' in row && 'newQuantity' in row) return true;
  return (
    'date' in row &&
    'currency' in row &&
    'amount' in row &&
    ('kind' in row || !Object.keys(row).some((k) => ['status', 'type', 'state'].includes(field(k))))
  );
}

/** Balance printed next to an operation. An unreadable value counts as missing; it never blocks the import. */
function printedBalance(get: Read, currency: string) {
  const raw = get('Balance', 'Saldo', 'Saldo po operacji', 'Saldo po transakcji', 'Balance after', 'Account balance');
  if (!raw || !FIAT_CURRENCIES.has(currency)) return null;
  try {
    const { n, code } = unit(raw);
    return !code || code === currency ? signedAmount.parse(n.toFixed()) : null;
  } catch {
    return null;
  }
}
function runningBalances(rows: { entry: Entry; original: Row }[]): VerifiedStatement[] {
  const assets = new Map<string, StatementRow[]>();
  for (const { entry, original } of rows) {
    const get = read(original);
    const { legs, occurredAt } = entry.events[0]!;
    // The first leg is the amount in the statement currency. A fee or a received currency has no printed balance.
    const currency = legs[0]!.asset;
    for (const [asset, net] of netByAsset(legs)) {
      const list = assets.get(asset) ?? [];
      list.push({
        row: entry.row,
        at: occurredAt,
        date: warsawLocalDate(occurredAt),
        net: net.toFixed(),
        balance: asset === currency ? printedBalance(get, currency) : null,
        series: get('Product', 'Produkt', 'Rachunek'),
      });
      assets.set(asset, list);
    }
  }
  return [...assets].flatMap(([asset, list]) => statementBalance(asset, list) ?? []);
}

export async function decodeStatement(
  account: Account,
  bytes: Buffer,
  format: 'csv' | 'xlsx',
  options: ImportOptions = {},
) {
  const table = await readTable(bytes, format, account.source);
  const source = account.source;
  const canonical = template(source, table.rows[0]!);
  const defaults = { ...options, currency: table.currency ?? options.currency };
  const occurrences = new Map<string, number>();
  const accepted: { row: number; original: Row; data: Row }[] = [];
  const skipped: number[] = [];
  const transfers: Entry[] = [];
  for (const [i, original] of table.rows.entries()) {
    const row = table.numbers[i]!;
    try {
      const get = read(original);
      if (
        !canonical &&
        ['OKX_EU', 'BYBIT_EU', 'MEXC'].includes(source) &&
        get('TxID', 'Transaction hash', 'Transaction ID (TXID)')
      ) {
        const moved = transfer(account, get, table, defaults, row);
        if (moved)
          transfers.push({
            ...moved,
            payload: { ...moved.payload, _export: { sheet: table.sheet, fields: original } },
          });
        else skipped.push(row);
        continue;
      }
      const data = canonical
        ? original
        : ['REVOLUT', 'ZEN', 'MBANK'].includes(source)
          ? bank(source, get, table, defaults)
          : ['TRADING_212', 'XTB'].includes(source)
            ? broker(source, get, table, defaults)
            : execution(source, get, table, defaults, occurrences);
      if (!data) skipped.push(row);
      else accepted.push({ row, original, data });
    } catch {
      throw new RowError(row);
    }
  }
  let entries: Entry[];
  try {
    entries = normalize(
      account,
      accepted.map((a) => a.data),
    );
  } catch (e) {
    if (e instanceof RowError) throw new RowError(accepted[e.row - 2]!.row);
    throw e;
  }
  // V1 used booking days for Revolut and shorter descriptions for mBank.
  // Keep the old occurrence counter when looking up exact previous raw rows.
  const legacyCounts = new Map<string, number>();
  for (const entry of entries) {
    const record = accepted[entry.row - 2]!;
    entry.row = record.row;
    if (!canonical && ['MBANK', 'REVOLUT', 'ZEN'].includes(source)) {
      try {
        const prior = normalize(account, [record.original])[0]!;
        const counter = (legacyCounts.get(prior.idempotencyKey) ?? 0) + 1;
        legacyCounts.set(prior.idempotencyKey, counter);
        entry.legacyKey = prior.externalId ? prior.idempotencyKey : prior.idempotencyKey.replace(/:1$/, ':' + counter);
      } catch (e) {
        if (!(e instanceof RowError)) throw e;
      }
    }
    if (!canonical && entry.events.length)
      entry.payload = { ...entry.payload, _export: { sheet: table.sheet, fields: record.original } };
  }
  const balances = ['OKX_EU', 'BYBIT_EU', 'MEXC'].includes(source)
    ? []
    : runningBalances(entries.map((entry, i) => ({ entry, original: accepted[i]!.original })));
  entries.push(...transfers);
  return { entries, balances, profile: canonical ? 'template' : source, skipped, sheet: table.sheet };
}
