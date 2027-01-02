import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goingSoon, type ListedTask } from '../src/domain/task';

const now = Date.parse('2027-01-02T09:00:00.000Z');
const hours = (count: number) => new Date(now + count * 3600_000).toISOString();
const task = (id: string, over: Partial<ListedTask> = {}): ListedTask => ({
  id,
  title: id,
  named: false,
  lastUse: hours(-120),
  sessions: [],
  scopeId: 'vault',
  ...over,
});

test('The Sandboxes that go soon are named, the next to go first, and a task listed twice once', () => {
  const soon = (left: number) => ({ deletesAt: hours(left), remindsAt: hours(left - 48) });
  const listed = [
    task('shared', { ...soon(30), scopeId: 'irori-agent', workspaceId: 'workspace' }),
    task('later', soon(47)),
    task('not yet', soon(49)),
    task('in use'),
    // The copy of a task's Sandbox on a vault's SSH host is listed with that vault too.
    task('shared', { ...soon(30), hosted: true }),
    task('first', soon(2)),
  ];
  assert.deepEqual(
    goingSoon(listed, now).map(({ id, scopeId }) => [id, scopeId]),
    [
      ['first', 'vault'],
      ['shared', 'irori-agent'],
      ['later', 'vault'],
    ],
  );
  assert.deepEqual(goingSoon(listed, now + 3600_000).length, 4);
});
