import test from 'node:test';
import assert from 'node:assert/strict';
import { shownEntries, treeSection } from '../src/domain/hidden-entries';
import { classify } from '../src/domain/scopes';

const entry = (path: string, extra: { connection?: boolean } = {}) => ({
  path,
  name: path.slice(path.lastIndexOf('/') + 1),
  ...extra,
});

test('names beginning with a dot leave a list while hidden files are off, but never a registered place', () => {
  const entries = [
    entry('.cache'),
    entry('.env'),
    entry('contents/.drive', { connection: true }),
    entry('.contents'),
    entry('Knowledge_Base/.cache'),
    entry('Knowledge_Base/a.env'),
    entry('notes.v2.md'),
    entry('AGENTS.md'),
  ];
  const all = entries.map((item) => item.path);
  const shown = ['Knowledge_Base/a.env', 'notes.v2.md', 'AGENTS.md'];
  const lists: [name: string, hidden: boolean, contents: string[] | undefined, paths: string[]][] =
    [
      ['on', true, undefined, all],
      ['off', false, undefined, ['contents/.drive', ...shown]],
      [
        'off, beside a contents folder',
        false,
        ['.contents'],
        ['contents/.drive', '.contents', ...shown],
      ],
    ];
  for (const [name, hidden, contents, paths] of lists)
    assert.deepEqual(
      shownEntries(entries, hidden, contents && { contents }).map((item) => item.path),
      paths,
      name,
    );
});

test("a root dotfile is listed with the vault's own files until Schema shows files, and agent folders always in Schema", () => {
  const vault = { contents: ['contents'] };
  const container = { ...vault, layers: ['contents' as const] };
  const listed = (
    space: typeof vault | typeof container,
    path: string,
    sections: Record<'off' | 'settings' | 'files', string>,
  ) => {
    for (const view of ['off', 'settings', 'files'] as const)
      assert.equal(
        treeSection(space, classify(space, path), path, view),
        sections[view],
        `${path}, Schema ${view}, ${space === vault ? 'a vault' : 'a container'}`,
      );
  };
  const always = (layer: string) => ({ off: layer, settings: layer, files: layer });
  for (const path of [
    '.env',
    '.env.local',
    '.gitignore',
    '.vscode/settings.json',
    '.claude-backup',
  ]) {
    listed(vault, path, { ...always('Knowledge_Base'), files: 'schema' });
    listed(container, path, { ...always('contents'), files: 'schema' });
  }
  for (const space of [vault, container]) {
    for (const path of [
      '.irori/scope.json',
      '.claude',
      '.claude/rules/style.md',
      '.codex',
      '.codex/config.toml',
      '.codex\\config.toml',
      '.agents',
      '.agents/skills/check/SKILL.md',
    ])
      listed(space, path, always('schema'));
    // A connected repository keeps its own.
    for (const path of ['contents/repo/.codex/config.toml', 'contents/drive/.env'])
      listed(space, path, always('contents'));
  }
  // A Schema file without the dot has its place among Schema's settings too.
  listed(vault, 'AGENTS.md', { ...always('schema'), off: 'Knowledge_Base' });
});
