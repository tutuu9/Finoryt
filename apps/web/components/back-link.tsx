'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Also works when a bot button opens a nested screen with no browser history. */
export function BackLink({ href, children }: { href: string; children: string }) {
  const router = useRouter();
  useEffect(() => {
    const app = window.Telegram?.WebApp;
    const button = app?.BackButton;
    if (!app?.initData || !button || !app.isVersionAtLeast?.('6.1')) return;
    const back = () => router.replace(href);
    button.onClick(back);
    button.show();
    return () => {
      button.offClick(back);
      button.hide();
    };
  }, [href, router]);
  return (
    <Link href={href} className="inline-flex min-h-11 items-center text-sm text-[var(--accent)]">
      ← {children}
    </Link>
  );
}
