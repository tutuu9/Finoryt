'use client';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { ThemePreference } from '@/lib/preferences';
import { AuthScreen, useSession } from './auth-gate';
import { Preferences } from './preferences';

/** 20x20 icons drawn with one stroke width. */
const SECTIONS = [
  { key: 'tax', path: '/', icon: 'M5 2.75h7l3.25 3.25v11.25H5zM8 9.5h4.5M8 13h4.5' },
  { key: 'finance', path: '/finance', icon: 'M3 16.75h14M5 13.5V9.75M10 13.5V4M15 13.5V7' },
  { key: 'operations', path: '/operations', icon: 'M3.5 6.75h12M12.5 3.75l3 3-3 3M16.5 13.25h-12M7.5 10.25l-3 3 3 3' },
  { key: 'accounts', path: '/accounts', icon: 'M2.75 8 10 3.25 17.25 8zM5 8v6.5M10 8v6.5M15 8v6.5M2.75 16.75h14.5' },
] as const;

function Navigation() {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const requested = useSearchParams().get('year');
  // Finances have no tax year: remember the last one, so that coming back does not switch it.
  const [last, setLast] = useState(requested);
  useEffect(() => {
    if (requested) setLast(requested);
  }, [requested]);
  const year = requested ?? last;

  return (
    <nav
      aria-label={t('label')}
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-bg pb-[max(env(safe-area-inset-bottom),var(--tg-safe-area-inset-bottom,0px))] md:static md:flex md:gap-1 md:border-0 md:pb-0"
    >
      {SECTIONS.map((section) => {
        const { key, path, icon } = section;
        const active = path === '/' ? pathname === '/' || pathname === '/review' : pathname.startsWith(path);
        return (
          <Link
            key={key}
            href={year && key !== 'finance' ? `${path}?year=${encodeURIComponent(year)}` : path}
            aria-current={active ? 'page' : undefined}
            className={`flex min-h-14 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors md:min-h-11 md:flex-row md:gap-2 md:rounded-lg md:px-3 md:text-sm ${
              active ? 'text-accent md:bg-accent/10' : 'text-muted hover:text-fg'
            }`}
          >
            <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d={icon} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {t(key)}
          </Link>
        );
      })}
    </nav>
  );
}

/** Header, navigation and the sign-in check around every page. */
export function AppShell({ initialTheme, children }: { initialTheme: ThemePreference; children: ReactNode }) {
  const t = useTranslations('app');
  const session = useSession();
  const signedIn = session.state === 'in';
  return (
    <>
      <a
        href="#content"
        className="sr-only z-50 rounded-lg bg-accent px-4 py-3 text-accent-fg focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        {t('skip')}
      </a>
      <header className="z-30 border-b border-line bg-bg md:sticky md:top-0">
        <div className="mx-auto flex max-w-5xl items-center gap-6 px-4 py-2 md:px-6">
          <Link href="/" className="inline-flex min-h-11 items-center gap-2 text-lg font-semibold tracking-tight">
            <svg viewBox="0 0 32 32" className="size-6 text-accent" aria-hidden>
              <rect width="32" height="32" rx="7" fill="currentColor" />
              <path
                d="M11 24V8.5h11M11 16.5h8"
                fill="none"
                stroke="var(--accent-fg)"
                strokeWidth="3.4"
                strokeLinecap="square"
              />
            </svg>
            Finoryt
          </Link>
          {signedIn && <Navigation />}
          <Preferences initialTheme={initialTheme} signedIn={signedIn} />
        </div>
      </header>
      <main id="content" className="mx-auto max-w-5xl px-4 pt-5 pb-28 md:px-6 md:pt-8 md:pb-16">
        {signedIn ? children : <AuthScreen {...session} />}
      </main>
    </>
  );
}
