import test from 'node:test';
import assert from 'node:assert/strict';
import { isHiddenEntry, shownEntries, treeSection } from '../src/domain/hidden-entries';
import { classify } from '../src/domain/scopes';

const entry = (path: string, extra: { connection?: boolean } = {}) => ({
  path,
  name: path.slice(path.lastIndexOf('/') + 1),
  ...extra,
});

test('a name beginning with a dot is hidden; one with a dot elsewhere is not', () => {
  assert.equal(isHiddenEntry(entry('.env')), true);
  assert.equal(isHiddenEntry(entry('Knowledge_Base/.cache')), true);
  assert.equal(isHiddenEntry(entry('notes.v2.md')), false);
  assert.equal(isHiddenEntry(entry('Knowledge_Base/a.env')), false);
});

test('with hidden files on, every entry is listed as it came', () => {
  const entries = [entry('.env'), entry('AGENTS.md')];
  assert.equal(shownEntries(entries, true), entries);
});

test('with hidden files off, dot-named entries leave the list in order, registered places stay', () => {
  const entries = [
    entry('.cache'),
    entry('.env'),
    entry('contents/.drive', { connection: true }),
    entry('.contents'),
    entry('notes'),
    entry('AGENTS.md'),
  ];
  assert.deepEqual(
    shownEntries(entries, false, { contents: ['.contents'] }).map((item) => item.path),
    ['contents/.drive', '.contents', 'notes', 'AGENTS.md'],
  );
  assert.deepEqual(
    shownEntries(entries, false).map((item) => item.path),
    ['contents/.drive', 'notes', 'AGENTS.md'],
  );
});

test('a project dotfile is listed once with the own tree until Schema shows its files', () => {
  const vault = { contents: [] };
  const container = { contents: [], layers: ['contents' as const] };
  for (const file of ['.env', '.env.local', '.gitignore', '.vscode/settings.json']) {
    for (const view of ['off', 'settings'] as const) {
      assert.equal(treeSection(vault, 'schema', file, view), 'Knowledge_Base');
      assert.equal(treeSection(container, 'schema', file, view), 'contents');
    }
    assert.equal(treeSection(vault, 'schema', file, 'files'), 'schema');
  }
  assert.equal(treeSection(vault, 'schema', 'AGENTS.md', 'settings'), 'schema');
  assert.equal(treeSection(vault, 'schema', '.irori/scope.json', 'off'), 'schema');
  assert.equal(treeSection(vault, 'contents', 'drive/.env', 'off'), 'contents');
});

test('agent folders and their files stay in Schema in every explorer view', () => {
  const vault = { contents: ['contents'] };
  const container = { ...vault, layers: ['contents' as const] };
  for (const space of [container, vault]) {
    for (const view of ['settings', 'off', 'files'] as const) {
      for (const path of [
        '.claude',
        '.claude/rules/style.md',
        '.codex',
        '.codex/config.toml',
        '.codex\\config.toml',
        '.agents',
        '.agents/skills/check/SKILL.md',
      ]) {
        assert.equal(treeSection(space, classify(space, path), path, view), 'schema', path);
      }
      const connected = 'contents/repo/.codex/config.toml';
      assert.equal(treeSection(space, classify(space, connected), connected, view), 'contents');
    }
  }
  assert.equal(treeSection(container, 'schema', '.claude-backup', 'settings'), 'contents');
});
