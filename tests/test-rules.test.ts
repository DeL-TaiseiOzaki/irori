import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { test } from 'node:test';

// The rules of docs/TESTING.md that a file's text can show. A wait or a skip that has to
// break one is listed here with its reason, so that the next one is asked for too.

const read = (file: string) => readFileSync(file, 'utf8');
const files = (folder: string, keep: (name: string) => boolean) =>
  readdirSync(folder)
    .filter(keep)
    .map((name) => `${folder}/${name}`);
const units = files('tests', (name) => name.endsWith('.test.ts'));
const smokes = files('scripts', (name) => name === 'ui-smoke.ts' || name.endsWith('-ui-smoke.ts'));
const fixtures = files('tests/fixtures', (name) => name.endsWith('.ts'));

test('every UI smoke takes its deadline, its first window and its way to quit from the one fixture', () => {
  const shared = 'tests/fixtures/smoke.ts';
  for (const file of [...smokes, ...fixtures.filter((file) => file !== shared)]) {
    const text = read(file);
    // An `expect` of Playwright's own gives up after five seconds, which a busy disk outlasts.
    assert.doesNotMatch(
      text,
      /import\s*\{[^}]*\bexpect\b[^}]*\}\s*from '@playwright\/test'/,
      `${file} takes expect from Playwright, not from ${shared}`,
    );
    assert.doesNotMatch(text, /\.configure\(\{\s*timeout/, `${file} sets a deadline of its own`);
    // An app that does not quit would hold the run; `quit` ends it and says so.
    assert.doesNotMatch(text, /\bapp[?!]?\.close\(\)/, `${file} closes the app without quit()`);
    // irori's window as it opens is as small as the screen: `firstWindow` gives it one size.
    // A phone's stand-in has its own.
    for (const [, app] of text.matchAll(/=\s*await (\w+)\.firstWindow\(\)/g))
      assert.equal(app, 'phone', `${file} takes ${app}'s first window without firstWindow()`);
  }
  for (const file of smokes)
    assert.match(read(file), /from '\.\.\/tests\/fixtures\/smoke'/, `${file} does not use it`);
});

test('what a UI smoke starts has an empty home of its own, never that of the person running it', async () => {
  const kept = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  try {
    await import('./fixtures/smoke');
    assert.notEqual(homedir(), userInfo().homedir);
    assert.deepEqual(readdirSync(homedir()), []);
  } finally {
    for (const [name, value] of Object.entries(kept))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
});

test('a wait by the clock is on this list with its reason', () => {
  const sleeps = (text: string) => [
    ...text.matchAll(
      /waitForTimeout\(([\d_]+)\)|await new Promise\(\((\w+)\) => setTimeout\(\2, ([\d_]+)\)\)|await delay\(([\d_]+)\)/g,
    ),
  ];
  const ms = (found: RegExpMatchArray) =>
    Number((found[1] ?? found[3] ?? found[4]).replaceAll('_', ''));
  // In a smoke every such wait: Playwright polls for the thing itself.
  const inSmokes: Record<string, [ms: number, why: string][]> = {
    'scripts/note-changes-ui-smoke.ts': [
      [1001, 'held inside the page until the autosave’s own one-second timer has run'],
    ],
    'scripts/vault-split-ui-smoke.ts': [
      [300, 'the window acts on a sought vault 300 ms after the last key, with no sign before'],
    ],
    'scripts/ui-smoke.ts': [
      [600, 'the editor joins edits made within 500 ms into one undo step'],
      [500, 'the step of a poll for a real CLI’s run, which only IRORI_UI_REAL_AGENTS starts'],
    ],
  };
  for (const file of smokes)
    assert.deepEqual(
      sleeps(read(file)).map(ms),
      (inSmokes[file] ?? []).map(([wait]) => wait),
      `${file}: wait for what is expected instead, or list the wait with its reason`,
    );
  // In a unit test or a fixture a short wait is the step of a poll; a longer one is a sleep.
  for (const file of [...units, ...fixtures])
    for (const found of sleeps(read(file)))
      assert.ok(ms(found) <= 50, `${file} sleeps ${ms(found)} ms: wait for the thing itself`);
});

test('no test is switched off without a reason, and none runs alone', () => {
  for (const file of units)
    assert.doesNotMatch(
      read(file),
      /\b(test|it|describe)\.(skip|only|todo)\(|\b(skip|only|todo): true\b/,
      `${file}: a skip gives its reason as a string and depends on the machine`,
    );
});

test('a title names one test', () => {
  const seen = new Map<string, string>();
  for (const file of units)
    for (const [, , title] of read(file).matchAll(/^test\(\s*(['"`])((?:\\.|(?!\1).)*)\1/gms)) {
      assert.equal(seen.get(title), undefined, `"${title}" is in ${seen.get(title)} and ${file}`);
      seen.set(title, file);
    }
  assert.ok(seen.size > 1000, 'the titles were read');
});
