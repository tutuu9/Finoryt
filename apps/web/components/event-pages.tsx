'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api, type EventSummary } from '@/lib/api';

const pageSize = 50;
type Page = { items: EventSummary[]; total: number };

export function useEventPage(path: string, page: number, setPage: (page: number) => void) {
  const [result, setResult] = useState<{ url: string; data?: Page }>();
  const [revision, setRevision] = useState(0);
  const url = `${path}&page=${page}&pageSize=${pageSize}`;

  useEffect(() => {
    const request = new AbortController();
    void api<Page>(url, { signal: request.signal }).then(
      (data) => {
        if (request.signal.aborted) return;
        // A decision may have removed the last item on this page.
        const last = Math.max(1, Math.ceil(data.total / pageSize));
        if (page > last) setPage(last);
        else setResult({ url, data });
      },
      () => {
        if (!request.signal.aborted) setResult({ url });
      },
    );
    return () => request.abort();
  }, [url, revision, page, setPage]);

  const current = result?.url === url ? result : undefined;
  const data = current?.data;
  return {
    data,
    failed: !!current && !data,
    refresh: () => setRevision((value) => value + 1),
    pages: Math.max(1, Math.ceil((data?.total ?? 0) / pageSize)),
  };
}

export function EventNavigation({
  page,
  pages,
  setPage,
}: {
  page: number;
  pages: number;
  setPage(page: number): void;
}) {
  const t = useTranslations('operations');
  if (pages <= 1) return null;
  const button = 'min-h-11 text-[var(--accent)] disabled:opacity-40';
  return (
    <nav className="flex items-center justify-between text-sm">
      <button className={button} disabled={page <= 1} onClick={() => setPage(page - 1)}>
        ← {t('prev')}
      </button>
      <span>
        {page} / {pages}
      </span>
      <button className={button} disabled={page >= pages} onClick={() => setPage(page + 1)}>
        {t('next')} →
      </button>
    </nav>
  );
}

export function EventLoadError({ retry }: { retry(): void }) {
  const t = useTranslations('operations');
  return (
    <p role="alert">
      {t('loadError')}{' '}
      <button onClick={retry} className="min-h-11 text-[var(--accent)] underline">
        {t('retry')}
      </button>
    </p>
  );
}
