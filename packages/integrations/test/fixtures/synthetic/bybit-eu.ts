/**
 * Synthetic Bybit EU Tax API v3 report rows (shape from https://bybit-exchange.github.io/eu-docs/tax/explain, checked 2026-12-01).
 * Status: confirmed-docs, not verified on a real file. All values invented.
 * Values are strings, as written by scripts/orc-to-jsonl.py.
 */
const ms = (iso: string): string => String(Date.parse(iso));

export const BYBIT_FIXTURE = {
  'trade-1': [
    // buy 0.01 BTC @ 95000 EUR = 950 EUR, fee in BTC
    { OrderID: 'o-1', TradeID: 't-1', Symbol: 'BTCEUR', Side: 'Buy', QuoteCoin: 'EUR', BaseCoin: 'BTC', ExecPrice: '95000', ExecValue: '950', TradingFee: '0.00001', FeeToken: 'BTC', TradeTime: ms('2026-04-10T10:00:00Z') },
    // sell 0.005 BTC @ 96000 EUR = 480 EUR, fee in EUR
    { OrderID: 'o-2', TradeID: 't-2', Symbol: 'BTCEUR', Side: 'Sell', QuoteCoin: 'EUR', BaseCoin: 'BTC', ExecPrice: '96000', ExecValue: '480', TradingFee: '0.48', FeeToken: 'EUR', TradeTime: ms('2026-04-12T09:00:00Z') },
    // maker rebate (negative fee)
    { OrderID: 'o-3', TradeID: 't-3', Symbol: 'ETHEUR', Side: 'Sell', QuoteCoin: 'EUR', BaseCoin: 'ETH', ExecPrice: '3000', ExecValue: '30', TradingFee: '-0.003', FeeToken: 'EUR', TradeTime: ms('2026-04-13T09:00:00Z') },
    // quantity not derivable exactly (100 / 3)
    { OrderID: 'o-4', TradeID: 't-4', Symbol: 'ETHEUR', Side: 'Buy', QuoteCoin: 'EUR', BaseCoin: 'ETH', ExecPrice: '3', ExecValue: '100', TradingFee: '0', FeeToken: 'EUR', TradeTime: ms('2026-04-14T09:00:00Z') },
    // malformed: JSON number
    { OrderID: 'o-5', TradeID: 't-5', Symbol: 'BTCEUR', Side: 'Buy', QuoteCoin: 'EUR', BaseCoin: 'BTC', ExecPrice: '95000', ExecValue: 950, TradingFee: '0.1', FeeToken: 'EUR', TradeTime: ms('2026-04-15T09:00:00Z') },
  ],
  'depositandwithdrawal-1': [
    { Txid: 'tx-in-1', DepositType: 'On-chain Deposit', ChainType: 'BTC', Symbol: 'BTC', FinalAmount: '0.02', OrderTime: ms('2026-04-01T11:50:00Z'), CompletedTime: ms('2026-04-01T12:00:00Z') },
  ],
  'depositandwithdrawal-2': [
    { OrderID: 'p-1', OrderType: '', P2pSide: 'Buy', Fiat: 'PLN', FiatAmount: '400', Coin: 'USDT', CoinPrice: '4', CoinAmount: '100', OrderTime: ms('2026-04-02T10:00:00Z'), CompletedTime: ms('2026-04-02T10:10:00Z') },
  ],
  'depositandwithdrawal-3': [
    { OrderID: 'f-1', Type: 'DEPOSIT', Fiat: 'EUR', DepositAmount: '1000', FinalAmount: '1000', Fee: '0', PaymentMethods: 'SEPA', OrderTime: ms('2026-04-03T08:00:00Z'), CompletedTime: ms('2026-04-03T09:00:00Z') },
    { OrderID: 'f-2', Type: 'WITHDRAW', Fiat: 'EUR', DepositAmount: '', FinalAmount: '200', Fee: '1', PaymentMethods: 'SEPA', OrderTime: ms('2026-04-25T08:00:00Z'), CompletedTime: ms('2026-04-25T09:00:00Z') },
  ],
  'depositandwithdrawal-4': [
    // card buy: 102 EUR paid incl. 2 EUR fee → 0.001 BTC
    { OrderID: 'e-1', Side: 'Buy', Fiat: 'EUR', DepositAmount: '102', DestinationCoin: 'BTC', CoinPrice: '100000', FinalAmount: '0.001', Fee: '2', OrderTime: ms('2026-04-05T08:00:00Z'), CompletedTime: ms('2026-04-05T08:01:00Z') },
  ],
  'depositandwithdrawal-5': [
    { OrderID: 'tp-1', Txid: '', Platform: 'Synthetic Pay', Fiat: 'EUR', DepositAmount: '50', DestinationCoin: 'ETH', CoinPrice: '2500', FinalAmount: '0.02', OrderTime: ms('2026-04-06T08:00:00Z'), CompletedTime: ms('2026-04-06T08:05:00Z') },
  ],
  'depositandwithdrawal-6': [
    { Txid: 'tx-out-1', ChainType: 'BTC', Coin: 'BTC', FinalAmount: '0.004', Fee: '0.0001', OrderTime: ms('2026-04-20T11:00:00Z'), CompletedTime: ms('2026-04-20T12:00:00Z') },
  ],
  'earn-1': [{ AssetStakedCoin: 'USDT', StakingType: 'Flexible', AssetEarnedCoin: 'USDT', EffectiveStakingAmount: '100', Yield: '0.05', TradeTime: ms('2026-04-07T00:00:00Z') }],
  'bonus-2': [{ Coin: 'USDT', FinalAmount: '5', CompletedTime: ms('2026-04-08T00:00:00Z') }],
  'airdrop-1': [{ Coin: 'ETH', FinalAmount: '0.001', TransferType: 'Airdrop Deposit', TransferDescription: '', CompletedTime: ms('2026-04-09T00:00:00Z') }],
};
