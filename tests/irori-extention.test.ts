// Scenario adaptation from irori-extention scopes.test.ts at 2a2e7e0.
// Copyright (c) 2026 Taisei Ozaki. MIT; see docs/THIRD_PARTY_NOTICES.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { owner, classify } from '../src/domain/scopes';

test('Every path of a vault has one owner, the innermost vault that holds it, and one layer', () => {
  const root = path.resolve('fixture-vault');
  const vault = (relative: string) => ({
    root: path.join(root, relative),
    contents: ['contents'],
  });
  const spaces = [vault(''), vault('team-kb/engineering'), vault('partner-kb')];
  for (const [holder, layer, paths] of [
    [
      '',
      'schema',
      [
        'AGENTS.md',
        'schema/house.md',
        // The front page of a vault tells what it is, as its instructions do.
        'README.md',
        'readme.md',
        'ReadMe.md',
        // A KB is often also an Obsidian vault, a Git checkout and a claudian vault. Their
        // directories arrive without irori writing anything, and none of them is knowledge.
        '.obsidian/workspace.json',
        '.claudian/sessions/a.jsonl',
        '.github/workflows/ci.yml',
        '.gitignore',
        '.mcp.json',
        '.irori/ontology.json',
      ],
    ],
    [
      '',
      'Knowledge_Base',
      [
        'Knowledge_Base/library/a.md',
        'Knowledge_Base/README.md',
        'note.md',
        'notes/readme.md',
        'README.md.bak',
        'notes/.hidden/a.md',
        // Beside `partner-kb`, not in it.
        'partner-kb-archive/note.md',
      ],
    ],
    [
      'team-kb/engineering',
      'schema',
      ['CLAUDE.md', 'AGENTS.md', '.claude/rules/house.md'].map((p) => `team-kb/engineering/${p}`),
    ],
    [
      'team-kb/engineering',
      'contents',
      // What is connected is Contents, whatever its files are called.
      ['CLAUDE.md', 'note.md', 'Ontology.csv', 'file.bin'].map(
        (p) => `team-kb/engineering/contents/gdrive/${p}`,
      ),
    ],
  ] as const)
    for (const file of paths) {
      const found = owner(spaces, path.join(root, file))!;
      assert.equal(found.root, path.join(root, holder), file);
      assert.equal(classify(found, path.relative(found.root, path.join(root, file))), layer, file);
    }
});
