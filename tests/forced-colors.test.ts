import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = async (name: string) =>
  readFile(new URL(`../src/app/${name}`, import.meta.url), 'utf8');
/** The rules inside a stylesheet's `@media (forced-colors: active)` blocks. */
const forced = (sheet: string) =>
  sheet
    .split('@media (forced-colors: active)')
    .slice(1)
    .map((rest) => rest.slice(0, rest.indexOf('\n}') + 2))
    .join('\n');

test('a focus shown only as a box shadow keeps an outline in forced colours', async () => {
  // A Windows contrast theme drops box shadows; an outline in a system colour stays.
  const style = forced(await css('style.css'));
  assert.match(style, /textarea\s*\):focus \{\s*outline: 2px solid Highlight;/);
  // A field set in a frame shows its focus by the frame's ring: the frame takes the outline.
  assert.match(style, /\.field-frame\):focus-within \{\s*outline: 2px solid Highlight;/);
  const stage = forced(await css('stage.css'));
  assert.match(stage, /\.stage-column-handle:focus-visible \{\s*outline: 2px solid Highlight;/);
});
