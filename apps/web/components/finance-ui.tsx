import { ApiError } from '@/lib/api';
import { input as field } from './ui';

export const base = '/api/v1/finance';
export { button, danger, disclosure as summary, heading, line, link, note, secondary } from './ui';
export const input = field + ' mt-1';
/** Stays in view on a long page, next to the form that caused it. */
export const notice =
  'sticky top-2 z-20 my-3 rounded-lg border border-line bg-card px-4 py-3 shadow-lg shadow-fg/5 md:top-20';

export const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : '');
/** Decimal text with a dot, whichever separator the user typed. */
export const decimalText = (data: FormData, name: string) =>
  String(data.get(name) ?? '0')
    .trim()
    .replace(',', '.');
export const upperText = (data: FormData, name: string) =>
  String(data.get(name) ?? '')
    .trim()
    .toUpperCase();

/** File content for the import endpoints. */
export async function fileBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.slice(i, i + 8192));
  return btoa(raw);
}

export function DecimalField(props: { name: string; label: string; value?: string; signed?: boolean }) {
  return (
    <label className="min-w-0">
      {props.label}
      <input
        name={props.name}
        defaultValue={props.value ?? ''}
        inputMode={props.signed ? 'text' : 'decimal'}
        className={input}
        required
        maxLength={40}
        pattern={(props.signed ? '-?' : '') + '[0-9]+([.,][0-9]+)?'}
      />
    </label>
  );
}

export function CurrencyField({ label, value = 'PLN' }: { label: string; value?: string }) {
  return (
    <label className="min-w-0">
      {label}
      <input
        name="currency"
        defaultValue={value}
        className={input + ' uppercase'}
        required
        autoCapitalize="characters"
        pattern="[A-Za-z]{3,5}"
      />
    </label>
  );
}
