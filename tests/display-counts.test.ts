import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countLabel, listWhen, shortWhen } from '../src/app/display';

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

test('a list tells now, the time of today, yesterday and then the day, whose year it names once it is near to coming again', () => {
  const now = new Date(2026, 0, 2, 9, 30);
  const shown = (...at: [number, number, number, number, number]) =>
    listWhen(new Date(...at).toISOString(), now);
  assert.equal(shown(2026, 0, 2, 9, 30), '今');
  assert.match(shown(2026, 0, 2, 8, 5), /8:05/);
  assert.equal(shown(2026, 0, 1, 23, 59), '昨日');
  // The day before yesterday is of last year, and still needs no year.
  assert.doesNotMatch(shown(2025, 11, 31, 12, 0), /2025|昨日/);
  assert.match(shown(2025, 0, 3, 12, 0), /2025/);
  assert.equal(listWhen('not a date', now), '—');
});
