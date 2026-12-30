import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designValues } from '../scripts/design-values';

// docs/UI-DESIGN.md: a colour, a spacing, a font size and a radius come from a token.
test('the renderer writes out no colour, spacing, font size or radius', () => {
  const { violations, unused } = designValues(new URL('..', import.meta.url).pathname);
  assert.deepEqual(
    violations.map(({ file, line, kind, text }) => `${file}:${line} ${kind} ${text}`),
    [],
    'name the value by a token, or list it with its reason in scripts/design-values-allowlist.ts',
  );
  assert.deepEqual(
    unused.map((entry) => `${entry.file} ${entry.text ?? ''}`.trim()),
    [],
    'remove the exceptions nothing uses from scripts/design-values-allowlist.ts',
  );
});
