import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countLabel, shortWhen } from '../src/app/display';

test('a count is written up to its limit and then with a plus, and one that is no count as nothing', () => {
  const cases: [count: number, label: string, limit?: number][] = [
    [0, '0'],
    [99, '99'],
    [100, '99+'],
    [1500, '999+', 999],
    [2.7, '2'],
    [-1, ''],
    [Number.NaN, ''],
    [Number.POSITIVE_INFINITY, ''],
  ];
  for (const [count, label, limit] of cases)
    assert.equal(countLabel(count, limit), label, `${count}`);
});

test('a time names its year only when that is not this one, and one that cannot be read is a dash', () => {
  const year = new Date().getFullYear();
  const shown = (of: number) => shortWhen(new Date(of, 0, 2, 9, 30).toISOString());
  assert.notEqual(shown(year), '—');
  assert.doesNotMatch(shown(year), new RegExp(`${year}`));
  assert.match(shown(year - 1), new RegExp(`${year - 1}`));
  for (const broken of ['not a date', '']) assert.equal(shortWhen(broken), '—');
});
