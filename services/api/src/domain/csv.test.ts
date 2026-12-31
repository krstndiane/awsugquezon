import { expect, test } from 'vitest';
import { csvCell } from './csv.ts';

/** What a spreadsheet reads from one cell. */
const parsed = (cell: string) =>
  cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell;

test('neutralizes formulas, also in full-width forms and behind invisible characters', () => {
  for (const text of [
    '=1+2',
    '+1',
    '-1',
    '@SUM(1,2)',
    '＝1+2',
    '＋1',
    '－1',
    '﹣1',
    '−1',
    '＠SUM(1,2)',
    ' =1',
    '\u200B=1',
    '\uFEFF＝"a",1',
    '\t=1',
    '\ttext',
    '\r\n=1',
  ]) {
    expect(parsed(csvCell(text))).toBe(`'${text}`);
  }
});

test('leaves other text as it is', () => {
  for (const text of ['Niña Peñaflor', 'a=b', '1-2', 'x@example.com', 'Say "hi", all', '']) {
    expect(parsed(csvCell(text))).toBe(text);
  }
  expect(csvCell(null)).toBe('');
  expect(csvCell(false)).toBe('false');
});
