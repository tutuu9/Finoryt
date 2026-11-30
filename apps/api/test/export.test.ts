import { describe, expect, it } from 'vitest';
import { csvCell, toCsv } from '../src/tax/csv.js';

describe('CSV', () => {
  it.each([
    ['=HYPERLINK("http://x")', `"'=HYPERLINK(""http://x"")"`],
    ['+cmd', "\"'+cmd\""],
    ['@SUM(A1)', "\"'@SUM(A1)\""],
    ['-1+1', "\"'-1+1\""],
    ['-12.50', '-12.50'],
    ['4215.21', '4215.21'],
    ['a,b', '"a,b"'],
    ['Przychód', 'Przychód'],
    [null, ''],
  ])('%j → %s', (value, expected) => expect(csvCell(value)).toBe(expected));

  it('starts with a BOM and uses CRLF', () => {
    expect(toCsv(['a'], [['1']])).toBe('﻿a\r\n1\r\n');
  });
});
