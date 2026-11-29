/** Fake NBP table A API: mid 4.2500 for EUR on every weekday (synthetic), 404 when a range has no weekday. */
import type { FetchLike } from '@finoryt/integrations';

export function fakeNbpFetch(): { fetch: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchLike = async (input) => {
    const url = new URL(input);
    calls.push(url.pathname);
    const [, , , , table, code, from, to] = url.pathname.split('/'); // /api/exchangerates/rates/a/eur/from/to/
    if (url.hostname !== 'api.nbp.pl' || table !== 'a' || !from || !to) return new Response('Bad Request', { status: 400 });
    const rates: string[] = [];
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d = new Date(d.getTime() + 86_400_000)) {
      const dow = d.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const day = d.toISOString().slice(0, 10);
      rates.push(`{"no":"${day.replaceAll('-', '')}/A/NBP/SYN","effectiveDate":"${day}","mid":4.2500}`);
    }
    if (rates.length === 0) return new Response('404 NotFound - Not Found - Brak danych', { status: 404 });
    return new Response(`{"table":"A","currency":"euro","code":"${(code ?? '').toUpperCase()}","rates":[${rates.join(',')}]}`, { status: 200 });
  };
  return { fetch, calls };
}
