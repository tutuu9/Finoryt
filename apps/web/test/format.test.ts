import { describe, expect, it } from 'vitest';
import { axisTicks, nearest } from '../lib/chart.js';
import {
  formatAmount,
  formatDay,
  formatEstimate,
  formatMoment,
  formatMoney,
  formatNumber,
  formatPercent,
} from '../lib/format.js';

/** Locales group digits with different kinds of spaces. */
const text = (value: string) => value.replace(/\s/g, ' ');

describe('number formatting', () => {
  it('rounds the decimal text itself, not a float', () => {
    expect(text(formatMoney('12345678901234567890.125', 'PLN', 'pl'))).toBe('12 345 678 901 234 567 890,13 zł');
    expect(text(formatMoney('1.005', 'EUR', 'en'))).toBe('€1.01');
    expect(formatNumber('0.1234567890123', 'en')).toBe('0.12345679');
  });

  it('shows signs only where they were asked for and never for zero', () => {
    expect(text(formatMoney('12.5', 'PLN', 'pl', true))).toBe('+12,50 zł');
    expect(text(formatMoney('0', 'PLN', 'pl', true))).toBe('0,00 zł');
    expect(formatPercent('-10.891', 'en')).toBe('-10.89%');
    expect(formatPercent('7.4', 'pl')).toBe('+7,40%');
    expect(formatPercent('42.6571', 'pl', false)).toBe('42,66%');
  });

  it('keeps small differences and small quantities visible', () => {
    expect(text(formatAmount('13800.4', 'PLN', 'pl'))).toBe('13 800,40 zł');
    expect(text(formatAmount('-0.00034', 'EUR', 'en', true))).toBe('-€0.00034');
    expect(formatAmount('0.0452', 'BTC', 'pl')).toBe('0,0452 BTC');
    expect(formatAmount('30', 'STOCK:DEMO', 'pl')).toBe('30 STOCK:DEMO');
    expect(formatNumber('0.000000001234', 'en')).toBe('0.000000001234');
    expect(formatNumber('1234567.12345678', 'en')).toBe('1,234,567.12345678');
  });

  it('prints a calendar day without shifting it to another time zone', () => {
    expect(formatDay('2026-01-01', 'en')).toBe('Jan 1, 2026');
    expect(formatDay('2026-12-31', 'pl', { day: 'numeric', month: 'short' })).toBe('31 gru');
  });
});

describe('chart geometry', () => {
  it('covers the range with round steps', () => {
    expect(axisTicks(0, 61799)).toEqual([0, 20000, 40000, 60000, 80000]);
    expect(axisTicks(0, 1000)).toEqual([0, 250, 500, 750, 1000]);
    expect(axisTicks(-300, 900)).toEqual([-500, 0, 500, 1000]);
    expect(axisTicks(-5, 0)).toEqual([-6, -4, -2, 0]);
  });

  it.each([
    [0, 0],
    [5, 5],
    [0, 1e-9],
    [0, 3e15],
    [-7.3, 0.2],
  ])('always spans %s to %s', (low, high) => {
    const ticks = axisTicks(low, high);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks.length).toBeLessThan(8);
    expect(ticks[0]!).toBeLessThanOrEqual(low);
    expect(ticks.at(-1)!).toBeGreaterThanOrEqual(high);
  });

  it('finds the nearest point', () => {
    expect([0, 24, 26, 999].map((x) => nearest([10, 20, 30, 40], x))).toEqual([0, 1, 2, 3]);
  });
});

describe('formatMoment', () => {
  it('uses Warsaw time, also when that changes the day', () => {
    expect(formatMoment('2025-12-31T23:30:00Z', 'pl')).toBe('1 sty 2026, 00:30');
    expect(formatMoment('2025-07-01T10:00:00Z', 'pl')).toBe('1 lip 2025, 12:00');
  });
});

describe('formatEstimate', () => {
  it('rounds money to two decimals and keeps quantities', () => {
    expect(formatEstimate('4562.8966825', 'EUR', 'en')).toBe('€4,562.90');
    expect(formatEstimate('0.0045628', 'BTC', 'en')).toBe('0.0045628 BTC');
  });
});
