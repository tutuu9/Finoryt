/**
 * How much trade history each exchange API can return. Used to tell the user which part of a tax year
 * is not covered by any sync (#35), so the limits are never overstated.
 */
import { MEXC_TRADE_HISTORY_DAYS } from './mexc/sync.js';
import { OKX_TRADE_HISTORY_DAYS } from './okx-eu/sync.js';

export interface TradeHistory {
  /** Days before the request that the API still returns trades for; null = back to the account registration. */
  days: number | null;
  /**
   * Dataset with the complete history of money entering the account. Before its first record the account
   * was empty, so nothing can have been traded.
   */
  fundingDataset?: string;
}

export const TRADE_HISTORY: Readonly<Record<'OKX_EU' | 'BYBIT_EU' | 'MEXC', TradeHistory>> = {
  OKX_EU: { days: OKX_TRADE_HISTORY_DAYS, fundingDataset: 'funding-bills' },
  BYBIT_EU: { days: null },
  MEXC: { days: MEXC_TRADE_HISTORY_DAYS },
};
