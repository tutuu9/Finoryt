import { describe, expect, it } from 'vitest';
import { parseMoney, parseQuantity } from '../src/decimal.js';

describe('decimal amounts', () => {
  it('round-trips money beyond the safe integer range and an 18-place asset quantity through JSON', () => {
    const money = parseMoney('9007199254740993.09', 'amount');
    const quantity = parseQuantity('0.000000000000000001', 'quantity');
    const serialized = JSON.stringify({ money, quantity });

    expect(serialized).toBe('{"money":"9007199254740993.09","quantity":"0.000000000000000001"}');
    const decoded = JSON.parse(serialized) as { money: string; quantity: string };
    expect(parseMoney(decoded.money, 'amount').plus('0.01').toString()).toBe('9007199254740993.1');
    expect(parseQuantity(decoded.quantity, 'quantity').plus(decoded.quantity).toString()).toBe('0.000000000000000002');
  });

  it('preserves the strict decimal-string boundary', () => {
    expect(() => parseMoney('1e3', 'amount')).toThrow('amount: expected a decimal string');
    expect(() => parseQuantity('1,25', 'quantity')).toThrow('quantity: expected a decimal string');
  });
});
