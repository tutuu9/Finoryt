/**
 * Synthetic MEXC Spot v3 responses (shape from https://mexcdevelop.github.io/apidocs/spot_v3_en/, checked 2026-12-22).
 * Status: confirmed-docs, not verified on a real account. All values invented.
 */
const at = (iso: string): number => Date.parse(iso);
const trade = (fields: Record<string, unknown>) => ({ orderId: 'o-synthetic', orderListId: -1, isMaker: false, isBestMatch: true, isSelfTrade: false, clientOrderId: null, ...fields });

export const MEXC_FIXTURE = {
  symbols: [
    { symbol: 'BTCEUR', baseAsset: 'BTC', quoteAsset: 'EUR' },
    { symbol: 'ETHBTC', baseAsset: 'ETH', quoteAsset: 'BTC' },
    { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
  ],
  'spot-trades': [
    // buy 0.01 BTC @ 80000 EUR = 800 EUR, fee in EUR
    trade({ symbol: 'BTCEUR', id: 't-buy', price: '80000', qty: '0.01', quoteQty: '800', commission: '0.4', commissionAsset: 'EUR', time: at('2026-12-01T10:00:00Z'), isBuyer: true }),
    // sell 0.004 BTC @ 82000 EUR = 328 EUR, fee in EUR
    trade({ symbol: 'BTCEUR', id: 't-sell', price: '82000', qty: '0.004', quoteQty: '328', commission: '0.16', commissionAsset: 'EUR', time: at('2026-12-05T09:00:00Z'), isBuyer: false }),
    // crypto → crypto, fee in the platform token
    trade({ symbol: 'ETHBTC', id: 't-vc', price: '0.035', qty: '0.02', quoteQty: '0.0007', commission: '0.001', commissionAsset: 'MX', time: at('2026-12-06T09:00:00Z'), isBuyer: true }),
    // stablecoin without a qualification
    trade({ symbol: 'BTCUSDT', id: 't-usdt', price: '90000', qty: '0.001', quoteQty: '90', commission: '0', commissionAsset: 'USDT', time: at('2026-12-07T09:00:00Z'), isBuyer: true }),
    // maker rebate (negative commission)
    trade({ symbol: 'BTCEUR', id: 't-rebate', price: '81000', qty: '0.001', quoteQty: '81', commission: '-0.01', commissionAsset: 'EUR', time: at('2026-12-08T09:00:00Z'), isBuyer: false }),
    // both sides belong to the user
    trade({ symbol: 'BTCEUR', id: 't-self', price: '81000', qty: '0.001', quoteQty: '81', commission: '0', commissionAsset: 'EUR', time: at('2026-12-09T09:00:00Z'), isBuyer: true, isSelfTrade: true }),
    // quoteQty is not price × qty
    trade({ symbol: 'BTCEUR', id: 't-mismatch', price: '81000', qty: '0.001', quoteQty: '0.001', commission: '0', commissionAsset: 'EUR', time: at('2026-12-09T10:00:00Z'), isBuyer: true }),
    // malformed on purpose: amount as a JSON number, side missing, symbol not listed any more
    trade({ symbol: 'BTCEUR', id: 't-number', price: '81000', qty: 0.001, quoteQty: '81', commission: '0', commissionAsset: 'EUR', time: at('2026-12-09T11:00:00Z'), isBuyer: true }),
    trade({ symbol: 'BTCEUR', id: 't-no-side', price: '81000', qty: '0.001', quoteQty: '81', commission: '0', commissionAsset: 'EUR', time: at('2026-12-09T12:00:00Z') }),
    trade({ symbol: 'GONEEUR', id: 't-delisted', price: '1', qty: '10', quoteQty: '10', commission: '0', commissionAsset: 'EUR', time: at('2026-12-09T13:00:00Z'), isBuyer: false }),
  ],
  deposits: [
    // one transaction paying two different amounts: two deposits
    { txId: 'tx-in', coin: 'BTC', network: 'BTC', amount: '0.02', status: 5, insertTime: at('2026-11-20T12:00:00Z'), unlockConfirm: '2', confirmTimes: '6' },
    { txId: 'tx-in', coin: 'BTC', network: 'BTC', amount: '0.03', status: 12, insertTime: at('2026-11-20T12:00:00Z'), unlockConfirm: '2', confirmTimes: '6' },
    { txId: 'tx-net', coin: 'USDC-SOL', network: 'SOL', amount: '15', status: 5, insertTime: at('2026-11-21T12:00:00Z'), unlockConfirm: '2', confirmTimes: '6' },
    { txId: 'tx-pending', coin: 'ETH', network: 'ETH', amount: '1', status: 4, insertTime: at('2026-12-10T12:00:00Z'), unlockConfirm: '12', confirmTimes: '1' },
    { txId: 'tx-new-status', coin: 'ETH', network: 'ETH', amount: '1', status: 99, insertTime: at('2026-12-10T13:00:00Z'), unlockConfirm: '12', confirmTimes: '1' },
  ],
  withdrawals: [
    { id: 'w-1', coin: 'BTC', network: 'BTC', amount: '0.005', transactionFee: '0.0001', status: 7, applyTime: at('2026-12-02T12:00:00Z'), transferType: 0 },
    { id: 'w-inside', coin: 'BTC', network: null, amount: '0.001', transactionFee: '0', status: 7, applyTime: at('2026-12-03T12:00:00Z'), transferType: 1 },
    { id: 'w-cancelled', coin: 'BTC', network: 'BTC', amount: '0.5', transactionFee: '0.0001', status: 9, applyTime: at('2026-12-04T12:00:00Z'), transferType: 0 },
  ],
  'dust-convert': [
    {
      totalConvert: '0.3',
      totalFee: '0.006',
      convertTime: at('2026-12-11T10:00:00Z'),
      convertDetails: [
        { id: 'd-1', convert: '0.1', fee: '0.002', amount: '0.0001', time: at('2026-12-11T10:00:00Z'), asset: 'ETH' },
        { id: 'd-2', convert: '0.2', fee: '0.004', amount: '3', time: at('2026-12-11T10:00:00Z'), asset: 'XRP' },
      ],
    },
  ],
};
