import { describe, it, expect } from 'vitest';
import { toCsv } from './csv';

describe('toCsv', () => {
  it('writes the header row first with CRLF line endings', () => {
    expect(toCsv(['t_s', 'Pc_Pa'], [[0, 101325], [0.5, 7e6]])).toBe('t_s,Pc_Pa\r\n0,101325\r\n0.5,7000000\r\n');
    expect(toCsv(['a'], [])).toBe('a\r\n');
  });

  it('quotes fields containing comma, quote, CR or LF and doubles embedded quotes', () => {
    const csv = toCsv(['name', 'note'], [
      ['plain', 'a,b'],
      ['say "hi"', 'line1\nline2'],
      ['cr\rhere', ' spaced '],
    ]);
    expect(csv).toBe(
      'name,note\r\n' +
      'plain,"a,b"\r\n' +
      '"say ""hi""","line1\nline2"\r\n' +
      '"cr\rhere", spaced \r\n',
    );
    expect(toCsv(['x, y', 'q"'], [])).toBe('"x, y","q"""\r\n');
  });

  it('formats numbers with String() and blanks non-finite values', () => {
    expect(toCsv(['v'], [[1.5], [-2], [1e-7], [NaN], [Infinity], [-Infinity], [0]]))
      .toBe('v\r\n1.5\r\n-2\r\n1e-7\r\n\r\n\r\n\r\n0\r\n');
  });

  it('writes null and undefined as empty fields', () => {
    expect(toCsv(['a', 'b', 'c'], [[null, 1, undefined], ['', null, 'z']])).toBe('a,b,c\r\n,1,\r\n,,z\r\n');
  });
});
