import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { foldsCase, resolveLink } from '../src/host/links';
import { SearchService, searchLimits } from '../src/host/search';
import {
  linkCount,
  linksTo,
  resolveNoteLink,
  rewriteLinks,
  samePath,
} from '../src/domain/note-links';
import { hostArguments } from '../src/domain/host-requests';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori links '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'Knowledge');
  await mkdir(root);
  const space = await files.register(root, 'リンクのKB', 'personal');
  const write = async (relative: string, text = '# note\n') => {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  return { base, root, files, space, write };
}

test('A link is read from the note it is written in, and only inside the vault or to a web address', () => {
  const from = 'Knowledge_Base/wiki/topic.md';
  for (const [note, href, path] of [
    [from, 'other.md', 'Knowledge_Base/wiki/other.md'],
    [from, './other.md', 'Knowledge_Base/wiki/other.md'],
    [from, '../decisions/2026-09-21.md', 'Knowledge_Base/decisions/2026-09-21.md'],
    ['top.md', 'sub/deep/../page.md', 'sub/page.md'],
    // A heading in the target is navigation inside that page, not part of its identity.
    [from, 'other.md#決定', 'Knowledge_Base/wiki/other.md'],
    // Editors percent-encode what a Markdown target cannot carry literally.
    [from, '%E6%97%A5%E6%9C%AC%E8%AA%9E%20note.md', 'Knowledge_Base/wiki/日本語 note.md'],
    // A folder link, as an OKF index lists a subfolder, opens that folder's index (ADR 028).
    [from, 'sub/', 'Knowledge_Base/wiki/sub/index.md'],
    [from, '../journal/', 'Knowledge_Base/journal/index.md'],
    // A folder inside the vault resolves, and the host refuses it as something that is
    // not a document.
    [from, '..', 'Knowledge_Base'],
  ])
    assert.deepEqual(resolveNoteLink(note, href), { kind: 'internal', path }, href);
  assert.deepEqual(resolveNoteLink(from, 'https://example.com/a?b=1'), {
    kind: 'external',
    url: 'https://example.com/a?b=1',
  });
  assert.deepEqual(resolveNoteLink(from, '#見出し'), { kind: 'anchor' });
  for (const [note, href] of [
    [from, 'mailto:someone@example.com'],
    [from, 'file:///etc/passwd'],
    [from, 'javascript:alert(1)'],
    [from, 'data:text/html,<script>'],
    [from, '//example.com/a'],
    [from, '/etc/passwd'],
    [from, 'C:\\Windows\\system.ini'],
    [from, 'sub\\page.md'],
    [from, '%E0%A4%A.md'],
    [from, '   '],
    [from, '../../../../etc/passwd'],
    // One step too many, to the vault's own root.
    ['top.md', '..'],
  ])
    assert.equal(
      resolveNoteLink(note, href).kind,
      'rejected',
      `${href} must not resolve to a path`,
    );
});

test('The host answers what is actually at the link, through the space guards', async (t) => {
  const { root, files, space, write } = await fixture(t);
  await write('Knowledge_Base/wiki/topic.md', '# topic\n\n[次](other.md)\n');
  await write('Knowledge_Base/wiki/other.md');
  await write('Knowledge_Base/wiki/table.csv', 'id,label\n1,a\n');
  await mkdir(path.join(root, 'Knowledge_Base/wiki/folder'));
  const from = 'Knowledge_Base/wiki/topic.md';
  const link = (href: string) => resolveLink(files, space.scopeId, from, href);

  assert.deepEqual(await link('other.md'), {
    kind: 'file',
    path: 'Knowledge_Base/wiki/other.md',
    note: true,
  });
  assert.deepEqual(await link('table.csv'), {
    kind: 'file',
    path: 'Knowledge_Base/wiki/table.csv',
    note: false,
  });
  // A page that has not been written yet is missing, which is a fact about the
  // knowledge base rather than a failure to answer.
  assert.deepEqual(await link('planned.md'), {
    kind: 'missing',
    path: 'Knowledge_Base/wiki/planned.md',
  });
  assert.equal((await link('folder')).kind, 'rejected');
  assert.deepEqual(await link('https://example.com/'), {
    kind: 'external',
    url: 'https://example.com/',
  });
});

test('A link through a symbolic link out of the vault, into another vault or into Contents is refused', async (t) => {
  const { base, root, files, space, write } = await fixture(t);
  await write('Knowledge_Base/wiki/topic.md');
  const outside = path.join(base, 'outside.md');
  await writeFile(outside, '# outside\n');
  await symlink(outside, path.join(root, 'Knowledge_Base/wiki/escape.md'));
  const nested = path.join(root, 'Knowledge_Base/nested');
  await mkdir(nested, { recursive: true });
  await writeFile(path.join(nested, 'inner.md'), '# inner\n');
  await files.register(nested, '入れ子のKB', 'personal');
  const from = 'Knowledge_Base/wiki/topic.md';

  // The symlink is a real entry here, so only the host's realpath check catches it.
  assert.equal((await resolveLink(files, space.scopeId, from, 'escape.md')).kind, 'rejected');
  assert.equal(
    (await resolveLink(files, space.scopeId, from, '../nested/inner.md')).kind,
    'rejected',
  );
  // Links to a connected folder's files are not followed, whatever its connection.
  await write('contents/drive/report.md');
  const contents = await resolveLink(files, space.scopeId, from, '../../contents/drive/report.md');
  assert.equal(contents.kind, 'rejected');
  assert.match(contents.reason, /contents/);
});

test('The window asks about links and moves only with a vault ID and bounded paths', () => {
  const id = '6d1a3c84-9f0e-4c8b-9a51-2f3e4d5c6b7a';
  const note = { scopeId: id, path: 'b.md', text: '# b\n', hash: 'a'.repeat(64) };
  for (const [method, taken, refused] of [
    [
      'resolveLink',
      [id, 'topic.md', 'other.md'],
      [
        ['not-a-uuid', 'topic.md', 'other.md'],
        [id, 'topic.md', ''],
        [id, 'topic.md', 'x'.repeat(4097)],
      ],
    ],
    ['backlinks', [id, 'b.md'], [['not-a-uuid', 'b.md'], [id, 7], [id]]],
    ['referringLinks', [id, 'b.md'], [['not-a-uuid', 'b.md'], [id, 7], [id]]],
    // Whether links are rewritten is always said.
    ['moveNote', [note, 'c.md', true], [[note, 'c.md'], [note, 'c.md', 'yes'], [note]]],
    ['moveToVault', [id, 'K/a.md', id, 'K'], [[id, 'K/a.md', 'not a vault', 'K']]],
    ['vaultMoveLinks', [id, 'K/a.md'], [[id, '']]],
  ] as const) {
    const takes = (args: unknown) => hostArguments[method].safeParse(args).success;
    assert.ok(takes(taken), method);
    for (const args of refused) assert.ok(!takes(args), `${method} ${JSON.stringify(args)}`);
  }
});

function linkingLines(from: string, target: string, text: string, foldCase = false) {
  const match = linksTo(from, target, foldCase);
  return text.split('\n').flatMap((line, index) => (match(line) ? [index + 1] : []));
}

test('Backlinks and moves take the links a reader sees, however written, and leave code alone', () => {
  const meeting = 'wiki/会議 メモ (1).md';
  const guide = 'ガイド.md';
  // A line is a pair where it holds a link to the note: as written, and after the note moved.
  const cases: {
    from: string;
    target: string;
    next: string;
    lines: (string | [written: string, moved: string])[];
  }[] = [
    {
      from: 'wiki/topic.md',
      target: 'wiki/target.md',
      next: 'wiki/moved.md',
      lines: [
        ['[plain](target.md)', '[plain](moved.md)'],
        [
          '[heading and title](./target.md#見出し "title")',
          '[heading and title](moved.md#見出し "title")',
        ],
        [
          '[elsewhere](other.md) then [second](<target.md>)',
          '[elsewhere](other.md) then [second](<moved.md>)',
        ],
        ['[from the root](../wiki/target.md)', '[from the root](moved.md)'],
        ['[ref]: target.md', '[ref]: moved.md'],
        '`[code span](target.md)`',
        '````md',
        '[fenced](target.md)',
        '```',
        '[still fenced](target.md)',
        '````',
        '~~~',
        '[tilde fenced](target.md)',
        '~~~',
        [
          '```inline``` [after inline code](target.md)',
          '```inline``` [after inline code](moved.md)',
        ],
        '[web](https://example.com/wiki/target.md)',
        '[above the KB](../../target.md)',
        '[anchor](#target.md)',
        '[prefix](target.md.bak)',
      ],
    },
    {
      from: 'index.md',
      target: 'a.md',
      next: 'b.md',
      lines: [
        '\ufeff```',
        '[example](a.md)',
        '```',
        'Paragraph',
        '',
        '    [example](a.md)',
        '\t[example](a.md)',
        '',
        ['[live](a.md)', '[live](b.md)'],
        '> ```md',
        '> [example](a.md)',
        '> ```',
        ['> [live](a.md)', '> [live](b.md)'],
        '> > ~~~~',
        '> > [example](a.md)',
        ['> [live](a.md)', '> [live](b.md)'],
        '>',
        '>     [example](a.md)',
        '> ```',
        '> [example](a.md)',
        ['[live](a.md)', '[live](b.md)'],
        ['    [live](a.md)', '    [live](b.md)'],
        '- list',
        '',
        ['    [live](a.md)', '    [live](b.md)'],
        '',
        '      [example](a.md)',
        '1. > ```',
        '   > [example](a.md)',
        '   > ```',
        ['   > [live](a.md)', '   > [live](b.md)'],
      ],
    },
    {
      from: 'wiki/index.md',
      target: meeting,
      next: 'wiki/b.md',
      lines: [
        ['- [会議](<会議 メモ (1).md>)', '- [会議](<b.md>)'],
        ['- [会議](%E4%BC%9A%E8%AD%B0%20%E3%83%A1%E3%83%A2%20(1).md)', '- [会議](b.md)'],
        ['- [会議](会議%20メモ%20\\(1\\).md)', '- [会議](b.md)'],
      ],
    },
    // A Mac can store a Japanese name decomposed while the link is written composed.
    {
      from: 'index.md',
      target: guide.normalize('NFD'),
      next: 'b.md',
      lines: [[`[手引き](${guide})`, '[手引き](b.md)']],
    },
  ];
  for (const { from, target, next, lines } of cases) {
    const text = lines.map((line) => (typeof line === 'string' ? line : line[0])).join('\n');
    const live = lines.flatMap((line, index) => (typeof line === 'string' ? [] : [index + 1]));
    assert.deepEqual(linkingLines(from, target, text), live, target);
    assert.deepEqual(
      rewriteLinks(text, from, from, (p) => (samePath(p, target) ? next : undefined)),
      {
        text: lines.map((line) => (typeof line === 'string' ? line : line[1])).join('\n'),
        links: live.length,
      },
      target,
    );
  }
});

test('A hit names the label a reader sees, or nothing where no visible text is the link', () => {
  const match = linksTo('wiki/topic.md', 'wiki/target.md');
  const label = (line: string) => {
    const found = match(line);
    assert.ok(found, line);
    assert.equal(found.input, line);
    return found.groups && [found.groups.label, found.index, found[0]];
  };
  assert.deepEqual(label('- see [the page](target.md) now'), [
    'the page',
    7,
    'the page](target.md',
  ]);
  assert.deepEqual(label('[a [b] c](target.md)'), ['a [b] c', 1, 'a [b] c](target.md']);
  assert.deepEqual(label('[x](other.md) and [y](./target.md#h)'), ['y', 19, 'y](./target.md#h']);
  assert.deepEqual(label('\\![not an image](target.md)'), [
    'not an image',
    3,
    'not an image](target.md',
  ]);
  assert.deepEqual(label('[](target.md)'), ['', 1, '](target.md']);
  // Formatting and code stay as written; the editor decides whether that text is on screen.
  assert.deepEqual(label('[see `x`](target.md)'), ['see `x`', 1, 'see `x`](target.md']);
  for (const line of [
    '![alt](target.md)',
    '[ref]: target.md',
    'stray ](target.md)',
    '\\\\![after a literal backslash](target.md)',
  ])
    assert.equal(label(line), undefined, line);
});

test('A link in another case counts only where the disk folds case, as following it does', async (t) => {
  assert.equal(samePath('wiki/Note.md', 'wiki/note.md'), false);
  assert.equal(samePath('wiki/Note.md', 'wiki/note.md', true), true);
  assert.deepEqual(linkingLines('index.md', 'wiki/note.md', '[a](wiki/NOTE.md)'), []);
  assert.deepEqual(linkingLines('index.md', 'wiki/note.md', '[a](wiki/NOTE.md)', true), [1]);

  const { root, files, space, write } = await fixture(t);
  await write('wiki/note.md', '[myself](Note.md)\n');
  await write('index.md', '[a](wiki/Note.md)\n[b](wiki/note.md)\n');
  // Whether this disk folds case is observed the same way here and in the host.
  const aliases = await readFile(path.join(root, 'wiki/NOTE.MD'))
    .then(() => true)
    .catch(() => false);
  assert.equal(await foldsCase(files, space.scopeId, 'wiki/note.md'), aliases);
  assert.equal(await foldsCase(files, space.scopeId, 'wiki/missing.md'), false);
  const search = new SearchService(files);
  const lines = async (target: string) =>
    (await search.backlinks(space.scopeId, target)).hits.map((hit) => `${hit.path}:${hit.line}`);
  assert.deepEqual(
    await lines('wiki/note.md'),
    aliases ? ['index.md:1', 'index.md:2'] : ['index.md:2'],
  );
  // A note reached through a link in the other case is still itself, not a linking note.
  if (aliases) assert.deepEqual(await lines('wiki/Note.md'), ['index.md:1', 'index.md:2']);
});

test('The links of a crafted note are read and rewritten in linear time, since the work blocks the main process', () => {
  // Each took many seconds with a backtracking pattern, or a pass per bracket or per link.
  const shapes: Record<string, (size: number) => [line: string, links: number]> = {
    'a code span never closed': (size) => ['`'.repeat(size) + 'a`', 0],
    'backtick runs of every length': (size) => {
      const longest = Math.round(Math.sqrt(2 * size));
      const runs = Array.from({ length: longest }, (_, i) => '`'.repeat(longest - i));
      return [`${runs.join(' x ')} [b](b.md)`, 1];
    },
    'brackets never closed': (size) => ['['.repeat(size) + '](b.md)', 1],
    'many links': (size) => ['[x](x.md) '.repeat(size / 10) + '[b](b.md)', 1],
    'ends of links alone': (size) => ['](b.md)'.repeat(size / 10), size / 10],
    'destinations never closed': (size) => ['[x]('.repeat(size / 4), 0],
  };
  for (const [name, shape] of Object.entries(shapes)) {
    // This thread's own work and not the time that passed: another process may hold the machine.
    const work = (size: number) => {
      const [line, links] = shape(size);
      const spent = Array.from({ length: 3 }, () => {
        const before = process.threadCpuUsage();
        assert.equal(!!linksTo('a.md', 'b.md')(line), links > 0, name);
        assert.equal(linkCount(line, 'a.md', 'b.md'), links, name);
        const moved = (p: string) => (p === 'b.md' ? 'c.md' : undefined);
        assert.equal(rewriteLinks(line, 'a.md', 'a.md', moved).links, links, name);
        const { user, system } = process.threadCpuUsage(before);
        return (user + system) / 1000;
      });
      return Math.min(...spent);
    };
    // Eight times the text is about eight times the work; were it quadratic, 64 times.
    const [small, large] = [work(10_000), work(80_000)];
    assert.ok(large < 24 * small + 100, `${name}: ${small} ms, then ${large} ms`);
  }
});

test('Backlinks come from the other notes of the knowledge layer', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('wiki/target.md', '# 対象\n\n[自分](target.md)\n');
  await write('index.md', '# 目次\n\n- [対象のページ](wiki/target.md)\n');
  await write('journal/2026/09-21.md', '今日は [対象](../../wiki/target.md) を読んだ。\n');
  await write('wiki/unrelated.md', '[別のページ](other.md)\n');
  for (const relative of [
    'notes.txt',
    'AGENTS.md',
    'schema/rules.md',
    '.hidden/note.md',
    'contents/report.md',
  ])
    await write(
      relative,
      `[対象](${path.posix.relative(path.posix.dirname(relative), 'wiki/target.md')})\n`,
    );
  const result = await new SearchService(files).backlinks(space.scopeId, 'wiki/target.md');
  assert.equal(result.query, 'wiki/target.md');
  assert.equal(result.incomplete, false);
  assert.deepEqual(
    result.hits.sort((a, b) => a.path.localeCompare(b.path)),
    [
      {
        path: 'index.md',
        line: 3,
        preview: '- [対象のページ](wiki/target.md)',
        label: '対象のページ',
        column: 3,
      },
      {
        path: 'journal/2026/09-21.md',
        line: 1,
        preview: '今日は [対象](../../wiki/target.md) を読んだ。',
        label: '対象',
        column: 5,
      },
    ],
  );
  // A text search hit is as it was: nothing names its visible text or its column.
  const searched = await new SearchService(files).search(space.scopeId, '対象のページ');
  assert.deepEqual(Object.keys(searched.hits[0]), ['path', 'line', 'preview']);
  const stopped = await new SearchService(files, { ...searchLimits, milliseconds: 0 }).backlinks(
    space.scopeId,
    'wiki/target.md',
  );
  assert.equal(stopped.incomplete, true);
});
