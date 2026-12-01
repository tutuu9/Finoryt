/**
 * Synthetic OKX EU API records (shape from https://my.okx.com/docs-v5/en/, checked 2026-11-29).
 * Status: verified-file — field shapes checked against a real account's sync on 2026-12-01 (FIN-001, #1).
 * All values invented.
 */
const ms = (iso: string): string => String(Date.parse(iso));

export const OKX_FIXTURE = {
  'spot-fills': [
    // buy 0.01 BTC @ 95000.5 EUR, fee charged in BTC (deducted from the received amount)
    { instType: 'SPOT', instId: 'BTC-EUR', tradeId: 't-1', ordId: 'o-1', billId: 'b-fill-1', subType: '1', side: 'buy', fillPx: '95000.5', fillSz: '0.01', fee: '-0.00001', feeCcy: 'BTC', execType: 'T', ts: ms('2026-03-10T10:00:00.120Z'), fillTime: ms('2026-03-10T10:00:00Z'), tradeQuoteCcy: 'EUR' },
    // sell 0.005 BTC @ 96000 EUR, fee in EUR
    { instType: 'SPOT', instId: 'BTC-EUR', tradeId: 't-2', ordId: 'o-2', billId: 'b-fill-2', subType: '2', side: 'sell', fillPx: '96000', fillSz: '0.005', fee: '-0.48', feeCcy: 'EUR', execType: 'T', ts: ms('2026-03-12T09:00:00Z'), fillTime: ms('2026-03-12T09:00:00Z'), tradeQuoteCcy: 'EUR' },
    // maker fill with a rebate (positive fee)
    { instType: 'SPOT', instId: 'ETH-EUR', tradeId: 't-3', ordId: 'o-3', billId: 'b-fill-3', subType: '2', side: 'sell', fillPx: '3000', fillSz: '0.01', fee: '0.003', feeCcy: 'EUR', execType: 'M', ts: ms('2026-03-13T09:00:00Z'), fillTime: ms('2026-03-13T09:00:00Z'), tradeQuoteCcy: 'EUR' },
    // system conversion fill: no automatic mapping
    { instType: 'SPOT', instId: 'BTC-EUR', tradeId: 't-4', ordId: '', billId: 'b-fill-4', subType: '236', side: 'buy', fillPx: '95000', fillSz: '0.0001', fee: '0', feeCcy: 'BTC', execType: '', ts: ms('2026-03-14T09:00:00Z'), fillTime: ms('2026-03-14T09:00:00Z'), tradeQuoteCcy: 'EUR' },
    // real-shape quirk: a buy fill with subType 2, fiat quote, zero fee and the extra fields OKX returns
    { instType: 'SPOT', instId: 'USDC-PLN', tradeId: 't-6', ordId: 'o-6', billId: 'b-fill-6', clOrdId: '', tag: '', posSide: 'net', subType: '2', side: 'buy', fillPx: '3.7', fillSz: '10.5', fillIdxPx: '3.69', fillPnl: '0', fillPxVol: '', fillPxUsd: '', fillMarkVol: '', fillFwdPx: '', fillMarkPx: '', fee: '0', feeRate: '0', feeCcy: 'PLN', execType: 'T', ts: ms('2026-03-15T10:00:00Z'), fillTime: ms('2026-03-15T10:00:00Z'), tradeQuoteCcy: 'PLN' },
    // malformed: amount as a JSON number
    { instType: 'SPOT', instId: 'BTC-EUR', tradeId: 't-5', ordId: 'o-5', billId: 'b-fill-5', subType: '1', side: 'buy', fillPx: '95000', fillSz: 0.01, fee: '-0.1', feeCcy: 'EUR', ts: ms('2026-03-15T09:00:00Z'), fillTime: ms('2026-03-15T09:00:00Z') },
  ],
  'convert-history': [
    { tradeId: 'c-1', clTReqId: '', instId: 'ETH-EUR', side: 'buy', fillPx: '3000', baseCcy: 'ETH', quoteCcy: 'EUR', fillBaseSz: '0.1', fillQuoteSz: '300', state: 'fullyFilled', ts: ms('2026-03-11T08:00:00Z') },
    { tradeId: 'c-2', clTReqId: '', instId: 'ETH-EUR', side: 'buy', fillPx: '3000', baseCcy: 'ETH', quoteCcy: 'EUR', fillBaseSz: '1', fillQuoteSz: '3000', state: 'rejected', ts: ms('2026-03-11T08:05:00Z') },
  ],
  deposits: [
    { depId: 'd-1', ccy: 'BTC', chain: 'BTC-Bitcoin', amt: '0.02', state: '2', txId: 'tx-in-1', ts: ms('2026-03-01T12:00:00Z'), from: '', to: 'bc1-synthetic' },
    { depId: 'd-2', ccy: 'BTC', chain: 'BTC-Bitcoin', amt: '0.5', state: '0', txId: 'tx-in-2', ts: ms('2026-03-02T12:00:00Z'), from: '', to: 'bc1-synthetic' },
  ],
  withdrawals: [
    { wdId: 'w-1', ccy: 'BTC', chain: 'BTC-Bitcoin', amt: '0.004', fee: '0.0001', feeCcy: 'BTC', state: '2', txId: 'tx-out-1', ts: ms('2026-03-20T12:00:00Z'), to: 'bc1-own-wallet' },
    { wdId: 'w-2', ccy: 'BTC', chain: 'BTC-Bitcoin', amt: '0.1', fee: '0.0001', feeCcy: 'BTC', state: '-1', txId: '', ts: ms('2026-03-21T12:00:00Z'), to: 'bc1-own-wallet' },
  ],
  'funding-bills': [
    { billId: 'f-1', ccy: 'BTC', balChg: '0.02', bal: '0.02', type: '1', ts: ms('2026-03-01T12:00:00Z'), notes: '' }, // deposit (covered)
    { billId: 'f-2', ccy: 'EUR', balChg: '-500', bal: '0', type: '130', ts: ms('2026-03-05T12:00:00Z'), notes: '' }, // to trading account
    { billId: 'f-3', ccy: 'ETH', balChg: '0.001', bal: '0.001', type: '229', ts: ms('2026-03-06T12:00:00Z'), notes: '' }, // airdrop
    { billId: 'f-4', ccy: 'USDT', balChg: '100', bal: '100', type: '117', ts: ms('2026-03-07T12:00:00Z'), notes: '' }, // P2P buy
    // convert pair that matches convert-history c-1 (covered)
    { billId: 'f-5', ccy: 'EUR', balChg: '-300', bal: '0', type: '273', ts: ms('2026-03-11T08:00:01Z'), notes: '' },
    { billId: 'f-6', ccy: 'ETH', balChg: '0.1', bal: '0.1', type: '272', ts: ms('2026-03-11T08:00:01Z'), notes: '' },
    // "Buy" pair without a convert-history record → trade
    { billId: 'f-7', ccy: 'EUR', balChg: '-150', bal: '0', type: '200', ts: ms('2026-03-16T08:00:00Z'), notes: '' },
    { billId: 'f-8', ccy: 'BTC', balChg: '0.0015', bal: '0.0015', type: '200', ts: ms('2026-03-16T08:00:00Z'), notes: '' },
    // unpaired convert bill
    { billId: 'f-9', ccy: 'ETH', balChg: '0.2', bal: '0.2', type: '272', ts: ms('2026-03-17T08:00:00Z'), notes: '' },
    // unknown type
    { billId: 'f-10', ccy: 'BTC', balChg: '-0.0001', bal: '0', type: '47', ts: ms('2026-03-18T08:00:00Z'), notes: '' },
    // blockchain withdrawal fee (covered by withdrawals)
    { billId: 'f-11', ccy: 'BTC', balChg: '-0.0001', bal: '0', type: '221', ts: ms('2026-03-20T12:00:00Z'), notes: '' },
  ],
  'trading-bills': [
    { billId: 'tb-1', ccy: 'EUR', balChg: '-950.005', type: '2', subType: '1', instType: 'SPOT', instId: 'BTC-EUR', ts: ms('2026-03-10T10:00:00Z') },
    // transfer from the funding account (no instrument)
    { billId: 'tb-2', ccy: 'USDC', balChg: '50', type: '1', subType: '11', instType: '', instId: '', ts: ms('2026-03-09T10:00:00Z') },
    // perpetual futures: closing trade with realized P&L, then a funding fee
    { billId: 'tb-3', ccy: 'USDC', balChg: '-1.25', pnl: '-1.2', fee: '-0.05', type: '2', subType: '2', instType: 'FUTURES', instId: 'XYZ-USD_UM_XPERP-000001', mgnMode: 'cross', ts: ms('2026-03-21T10:00:00Z') },
    { billId: 'tb-4', ccy: 'USDC', balChg: '0.0123', pnl: '', fee: '', type: '8', subType: '174', instType: 'FUTURES', instId: 'XYZ-USD_UM_XPERP-000001', mgnMode: 'cross', ts: ms('2026-03-21T16:00:00Z') },
  ],
};
