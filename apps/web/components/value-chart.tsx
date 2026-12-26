'use client';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { axisTicks, nearest } from '@/lib/chart';
import { formatDay, formatMoney, formatPercent } from '@/lib/format';
import { note, summary } from './finance-ui';

export interface ChartPoint {
  date: string;
  value: string;
  invested: string;
  returnPercent: string | null;
}

const PLOT = 200;
const TOP = 10;
const AXIS = 24;
const GUTTER = 56;
const RIGHT = 8;
const LONG_DAYS = 370;

const Key = ({ color }: { color: string }) => (
  <span aria-hidden className="mr-1.5 inline-block h-0.5 w-4 align-middle" style={{ background: color }} />
);

/** Portfolio value against net contributions on one axis: the distance between the lines is the result. */
export function ValueChart({ points, currency }: { points: ChartPoint[]; currency: string }) {
  const t = useTranslations('portfolio');
  const locale = useLocale();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number>();
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Numbers place pixels only. Every printed amount comes from the decimal text.
  const rows = points.map((p) => ({ at: Date.parse(p.date), value: Number(p.value), invested: Number(p.invested) }));
  const [first, last] = [rows[0]!, rows.at(-1)!];
  const ticks = axisTicks(
    Math.min(0, ...rows.map((r) => Math.min(r.value, r.invested))),
    Math.max(0, ...rows.map((r) => Math.max(r.value, r.invested))),
  );
  const [low, high] = [ticks[0]!, ticks.at(-1)!];
  const plot = Math.max(1, width - GUTTER - RIGHT);
  const span = last.at - first.at;
  const x = (at: number) => GUTTER + (span ? ((at - first.at) / span) * plot : plot / 2);
  const y = (n: number) => TOP + PLOT - ((n - low) / (high - low)) * PLOT;
  const path = (key: 'value' | 'invested') =>
    rows.map((r, i) => (i ? 'L' : 'M') + x(r.at).toFixed(1) + ',' + y(r[key]).toFixed(1)).join('');
  const compact = new Intl.NumberFormat(
    locale,
    high >= 10000 || low <= -10000 ? { notation: 'compact', maximumFractionDigits: 2 } : {},
  );
  const labels = span ? Math.max(2, Math.min(Math.floor(plot / 80), points.length)) : 1;
  const dates = Array.from({ length: labels }, (_, i) => first.at + (labels > 1 ? (span * i) / (labels - 1) : 0));
  const short: Intl.DateTimeFormatOptions =
    span / 86400000 > LONG_DAYS ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' };
  const positions = rows.map((r) => x(r.at));
  const shown = active === undefined ? undefined : Math.min(active, points.length - 1);
  const money = (value: string) => formatMoney(value, currency, locale);
  const point = points[shown ?? points.length - 1]!;
  const text = `${formatDay(point.date, locale)}: ${money(point.value)}, ${t('invested')} ${money(point.invested)}`;

  return (
    <figure className="rounded-xl bg-[var(--card)] px-3 py-3">
      <figcaption className="mb-1 flex flex-wrap gap-x-4 text-xs text-[var(--muted)]">
        <span>
          <Key color="var(--accent)" />
          {t('valueLine')}
        </span>
        <span>
          <Key color="var(--muted)" />
          {t('invested')}
        </span>
      </figcaption>
      <div
        ref={box}
        className="relative touch-pan-y rounded outline-offset-2 focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        role="slider"
        tabIndex={0}
        aria-label={t('chart')}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={(shown ?? points.length - 1) + 1}
        aria-valuetext={text}
        onPointerDown={(e) => setActive(nearest(positions, e.clientX - e.currentTarget.getBoundingClientRect().left))}
        onPointerMove={(e) => setActive(nearest(positions, e.clientX - e.currentTarget.getBoundingClientRect().left))}
        onPointerLeave={() => setActive(undefined)}
        onBlur={() => setActive(undefined)}
        onKeyDown={(e) => {
          const from = shown ?? points.length - 1;
          const next = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: points.length - 1 }[e.key];
          if (next === undefined) return;
          e.preventDefault();
          setActive(Math.max(0, Math.min(points.length - 1, next)));
        }}
      >
        <svg width={width} height={TOP + PLOT + AXIS} aria-hidden className="block">
          {width > 0 && (
            <>
              {ticks.map((tick) => (
                <g key={tick}>
                  <line
                    x1={GUTTER}
                    x2={width - RIGHT}
                    y1={Math.round(y(tick)) + 0.5}
                    y2={Math.round(y(tick)) + 0.5}
                    stroke="var(--muted)"
                    strokeOpacity={tick === 0 ? 0.6 : 0.2}
                  />
                  <text x={GUTTER - 8} y={y(tick)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--muted)">
                    {compact.format(tick)}
                  </text>
                </g>
              ))}
              {dates.map((at, i) => (
                <text
                  key={at}
                  x={x(at)}
                  y={TOP + PLOT + 17}
                  textAnchor={labels === 1 ? 'middle' : i === 0 ? 'start' : i === labels - 1 ? 'end' : 'middle'}
                  fontSize={11}
                  fill="var(--muted)"
                >
                  {formatDay(new Date(at).toISOString().slice(0, 10), locale, short)}
                </text>
              ))}
              {span > 0 && (
                <>
                  <path
                    d={`${path('value')}L${x(last.at)},${y(0)}L${x(first.at)},${y(0)}Z`}
                    fill="var(--accent)"
                    fillOpacity={0.1}
                  />
                  <path
                    d={path('invested')}
                    fill="none"
                    stroke="var(--muted)"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <path
                    d={path('value')}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </>
              )}
              {shown !== undefined && (
                <line
                  x1={positions[shown]}
                  x2={positions[shown]}
                  y1={TOP}
                  y2={TOP + PLOT}
                  stroke="var(--muted)"
                  strokeOpacity={0.6}
                />
              )}
              {(['invested', 'value'] as const).map((key) => (
                <circle
                  key={key}
                  cx={positions[shown ?? points.length - 1]}
                  cy={y(rows[shown ?? points.length - 1]![key])}
                  r={4}
                  fill={key === 'value' ? 'var(--accent)' : 'var(--muted)'}
                  stroke="var(--card)"
                  strokeWidth={2}
                />
              ))}
            </>
          )}
        </svg>
        {shown !== undefined && (
          <div
            className="pointer-events-none absolute top-1 z-10 rounded-md border border-[var(--muted)]/30 bg-[var(--bg)] px-3 py-2 text-xs whitespace-nowrap shadow-sm"
            style={
              positions[shown]! > width / 2
                ? { right: width - positions[shown]! + 10 }
                : { left: positions[shown]! + 10 }
            }
          >
            <p className="mb-1 text-[var(--muted)]">{formatDay(point.date, locale)}</p>
            <p>
              <Key color="var(--accent)" />
              <b>{money(point.value)}</b> <span className="text-[var(--muted)]">{t('valueLine')}</span>
            </p>
            <p>
              <Key color="var(--muted)" />
              <b>{money(point.invested)}</b> <span className="text-[var(--muted)]">{t('invested')}</span>
            </p>
          </div>
        )}
      </div>
      <details className="mt-1">
        <summary className={summary}>{t('table')}</summary>
        <p className={note}>{t('tableHint')}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs wrap-normal">
            <thead className="text-[var(--muted)]">
              <tr>
                <th className="py-1 text-left font-normal">{t('date')}</th>
                <th className="py-1 pl-3 font-normal">{t('valueLine')}</th>
                <th className="py-1 pl-3 font-normal">{t('invested')}</th>
                <th className="py-1 pl-3 font-normal">{t('timeWeighted')}</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((p) => (
                <tr key={p.date} className="border-t border-[var(--muted)]/20">
                  <td className="py-1.5 text-left whitespace-nowrap">{formatDay(p.date, locale)}</td>
                  <td className="py-1.5 pl-3 whitespace-nowrap">{money(p.value)}</td>
                  <td className="py-1.5 pl-3 whitespace-nowrap">{money(p.invested)}</td>
                  <td className="py-1.5 pl-3 whitespace-nowrap">
                    {p.returnPercent === null ? '—' : formatPercent(p.returnPercent, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
