import { ApiError } from '@/lib/api';

export const base = '/api/v1/finance';
export const input =
  'block mt-1 min-w-0 w-full rounded-md border border-[var(--muted)]/50 bg-transparent p-2 text-base disabled:opacity-50';
export const button =
  'min-h-11 shrink-0 rounded-md bg-[var(--accent)] px-4 font-medium text-[var(--accent-fg)] disabled:opacity-50';
export const link = 'min-h-11 text-[var(--accent)] font-medium disabled:opacity-50';
export const heading = 'mt-6 mb-2 font-semibold text-base';
export const line = 'flex flex-wrap justify-between gap-x-3 gap-y-1 py-2 border-b border-[var(--muted)]/20';
export const note = 'text-xs leading-relaxed text-[var(--muted)]';
/** Stays in view on a long page, next to the form that caused it. */
export const notice =
  'sticky top-2 z-20 my-2 rounded-md border border-[var(--muted)]/30 bg-[var(--bg)] px-3 py-2 shadow-sm';
export const summary = 'min-h-11 cursor-pointer py-3 font-medium text-[var(--accent)]';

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
