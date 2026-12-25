import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeName } from '../src/domain/workspace-names';

test('A name offered for a new workspace is never one already saved', () => {
  assert.equal(freeName('Research', []), 'Research');
  assert.equal(freeName(' Research ', ['Notes']), 'Research');
  assert.equal(freeName('マイワークスペース', ['マイワークスペース']), 'マイワークスペース (2)');
  assert.equal(
    freeName('マイワークスペース', ['マイワークスペース', 'マイワークスペース (2)']),
    'マイワークスペース (3)',
  );
  // Names differ only as the host compares them: exactly.
  assert.equal(freeName('research', ['Research']), 'research');
});

test('A long name is cut to what the host keeps, its number included', () => {
  const long = 'あ'.repeat(130);
  assert.equal(freeName(long, []), 'あ'.repeat(120));
  const numbered = freeName(long, ['あ'.repeat(120)]);
  assert.equal(numbered, `${'あ'.repeat(110)} (2)`);
  assert.ok(numbered.length <= 120);
});
