import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';

export const LOCALES = ['pl', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** Locale: saved cookie → browser language → Polish. */
export default getRequestConfig(async () => {
  const saved = (await cookies()).get('locale')?.value;
  const accept = (await headers()).get('accept-language') ?? '';
  const locale: Locale = saved === 'en' || saved === 'pl' ? saved : accept.toLowerCase().startsWith('en') ? 'en' : 'pl';
  return { locale, messages: (await import(`../messages/${locale}.json`)).default };
});
