import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import Script from 'next/script';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { Preferences } from '@/components/preferences';
import { THEME_COOKIE, themePreference } from '@/lib/preferences';
import './globals.css';

export const metadata: Metadata = { title: 'Finoryt — PIT-38' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [locale, messages, cookieStore] = await Promise.all([getLocale(), getMessages(), cookies()]);
  const theme = themePreference(cookieStore.get(THEME_COOKIE)?.value);
  return (
    <html lang={locale} data-theme={theme}>
      <body className="min-h-screen antialiased">
        {/* Official Telegram Mini App SDK; harmless in a normal browser. */}
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        <NextIntlClientProvider locale={locale} messages={messages}>
          <main className="mx-auto max-w-xl p-4">
            <Preferences initialTheme={theme} />
            {children}
          </main>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
