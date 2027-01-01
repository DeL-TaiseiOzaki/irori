import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  open,
  writeFile,
  readFile,
  rename,
  rm,
  symlink,
  utimes,
  type FileHandle,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SearchService, searchLimits } from '../src/host/search';
import { dispatchHost, type HostHandlers } from '../src/domain/host-requests';
import { plainLine, searchTerms, spacedForms, textFinder } from '../src/domain/search';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori search '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'Knowledge');
  await mkdir(root);
  const space = await files.register(root, '検索のKB', 'personal');
  const write = async (relative: string, text: string | Buffer) => {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  return { base, files, space, write };
}

test('Search finds literal body text and original line previews without changing files', async (t) => {
  const { files, space, write } = await fixture(t);
  const body = '\ufeff# 日本語\r\nBody NEEDLE [a+b].*\r\nneedle again\r\n';
  await write('Knowledge_Base/topic.md', body);
  await write('needle.md', '# Filename is not a body match\n');
  await write('table.csv', 'id,label\n1,needle\n');
  const search = new SearchService(files);
  const result = await search.search(space.scopeId, '  needle  ');
  assert.equal(result.query, 'needle');
  assert.equal(result.incomplete, false);
  assert.equal(result.scannedFiles, 3);
  assert.deepEqual(
    result.hits.map(({ path, line }) => ({ path, line })),
    [
      { path: 'table.csv', line: 2 },
      { path: 'Knowledge_Base/topic.md', line: 2 },
      { path: 'Knowledge_Base/topic.md', line: 3 },
    ],
  );
  assert.equal(result.hits[1].preview, 'Body NEEDLE [a+b].*');
  assert.deepEqual((await search.search(space.scopeId, '[a+b].*')).hits, [result.hits[1]]);
  assert.equal((await search.search(space.scopeId, '日本語')).hits[0].line, 1);
  assert.equal(await readFile(path.join(space.root, 'Knowledge_Base/topic.md'), 'utf8'), body);
});

test('Search stays in one knowledge layer, excluding nested KBs, rules, cloud and aliases', async (t) => {
  const { base, files, space, write } = await fixture(t);
  await write('visible.md', 'Needle from this KB');
  for (const relative of [
    'schema/rules.md',
    'AGENTS.md',
    'contents/local.md',
    '.hidden.md',
    '.local/cache.md',
    'node_modules/dependency.md',
    'nested/note.md',
  ])
    await write(relative, 'Needle outside search scope');
  const nested = await files.register(path.join(space.root, 'nested'), 'Nested', 'team');
  assert.deepEqual(
    (await new SearchService(files).search(nested.scopeId, 'needle')).hits.map((hit) => hit.path),
    ['note.md'],
  );
  const cloudCalls: string[] = [];
  files.cloud = {
    rootEntries: async () => undefined,
    resolve: async (_id, relative) => {
      cloudCalls.push(relative);
      throw Error('Search must not resolve Drive content');
    },
  };
  if (process.platform !== 'win32') {
    const outside = path.join(base, 'outside.md');
    await writeFile(outside, 'Needle from outside');
    await symlink(outside, path.join(space.root, 'alias.md'));
    await symlink(path.join(space.root, 'schema'), path.join(space.root, 'alias-directory'));
    await symlink(space.root, path.join(space.root, 'cycle'));
  }
  const result = await new SearchService(files).search(space.scopeId, 'needle');
  assert.deepEqual(
    result.hits.map((hit) => hit.path),
    ['visible.md'],
  );
  assert.equal(result.incomplete, false);
  assert.deepEqual(cloudCalls, []);
});

test('Invalid and oversized text is reported as skipped while readable results survive', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('bad.md', Buffer.from([0xff, 0xfe]));
  await write('binary.txt', Buffer.from('needle\0binary'));
  await write('large.md', 'needle'.repeat(10));
  await write('valid.md', 'needle');
  await write('image.png', 'needle');
  const search = new SearchService(files, { ...searchLimits, fileBytes: 20 });
  const result = await search.search(space.scopeId, 'needle');
  assert.deepEqual(
    result.hits.map((hit) => hit.path),
    ['valid.md'],
  );
  assert.equal(result.scannedFiles, 1);
  assert.equal(result.skippedFiles, 3);
  assert.equal(result.incomplete, true);
  // Each skipped file is named with the reason, read again or from the index (#979).
  for (const again of [result, await search.search(space.scopeId, 'needle')])
    assert.deepEqual(
      [...(again.skipped ?? [])].sort((a, b) => a.path.localeCompare(b.path)),
      [
        { path: 'bad.md', reason: 'unreadable' },
        { path: 'binary.txt', reason: 'unreadable' },
        { path: 'large.md', reason: 'large' },
      ],
    );
});

test('A file that changes while a search reads it is named as changed, and is found as it is now by the next search', async (t) => {
  const opened = await open(process.execPath);
  const handle = Object.getPrototypeOf(opened) as { read: FileHandle['read'] };
  await opened.close();
  const long = 'needle and much more\n';
  const same = 'NEEDLE\n';
  for (const { says, once, text } of [
    { says: 'longer as it is opened', once: 'opening', text: long },
    { says: 'as long as before, as it is opened', once: 'opening', text: same },
    { says: 'longer once it is read', once: 'read', text: long },
    { says: 'as long as before, once it is read', once: 'read', text: same },
  ]) {
    const { files, space, write } = await fixture(t);
    await write('a.md', 'needle\n');
    await write('b.md', 'needle beside\n');
    const file = path.join(space.root, 'a.md');
    await utimes(file, 1_700_000_000, 1_700_000_000);
    let changed = false;
    const change = async () => {
      if (changed) return;
      changed = true;
      await writeFile(file, text);
    };
    const resolve = files.resolve.bind(files);
    let reading = '';
    files.resolve = async (id, relative, allowRoot) => {
      reading = relative;
      const found = await resolve(id, relative, allowRoot);
      if (once === 'opening' && relative === 'a.md') await change();
      return found;
    };
    const read = handle.read;
    if (once === 'read')
      t.mock.method(handle, 'read', async function (this: FileHandle, ...input: unknown[]) {
        const result = await (read as (...input: unknown[]) => Promise<unknown>).apply(this, input);
        if (reading === 'a.md') await change();
        return result;
      });
    const search = new SearchService(files);
    const result = await search.search(space.scopeId, 'needle');
    t.mock.restoreAll();
    assert.ok(changed, says);
    assert.deepEqual(
      result.hits.map((hit) => hit.path),
      ['b.md'],
      says,
    );
    assert.deepEqual(result.skipped, [{ path: 'a.md', reason: 'changed' }], says);
    assert.equal(result.incomplete, true, says);
    const next = await search.search(space.scopeId, 'needle');
    assert.equal(next.incomplete, false, says);
    assert.equal(next.hits.find((hit) => hit.path === 'a.md')?.preview, text.trim(), says);
  }
});

test('A file changed, removed or renamed while a search reads the folder is skipped as changed, not as one that is no text', async (t) => {
  for (const when of ['before it is looked at', 'before it is read']) {
    const { files, space, write } = await fixture(t);
    const at = (name: string) => path.join(space.root, name);
    for (const name of ['a', 'changed', 'deleted', 'renamed'])
      await write(`${name}.md`, `needle ${name}\n`);
    await write('binary.txt', Buffer.from([0xff, 0xfe]));
    // The person's other tools go on, once.
    let done = false;
    const others = async () => {
      if (done) return;
      done = true;
      await write('changed.md', 'needle changed, and more words\n');
      await rm(at('deleted.md'));
      await rename(at('renamed.md'), at('renamed to.md'));
    };
    const entries = files.entries.bind(files);
    const resolve = files.resolve.bind(files);
    files.entries = async (...input) => {
      const listed = await entries(...input);
      if (when === 'before it is looked at') await others();
      return listed;
    };
    files.resolve = async (...input) => {
      const found = await resolve(...input);
      if (input[1] === 'a.md') await others();
      return found;
    };
    const search = new SearchService(files);
    const first = await search.search(space.scopeId, 'needle');
    assert.equal(first.incomplete, true, when);
    assert.deepEqual(
      Object.fromEntries((first.skipped ?? []).map(({ path, reason }) => [path, reason])),
      {
        'binary.txt': 'unreadable',
        'deleted.md': 'changed',
        'renamed.md': 'changed',
        // Changed before its size and time were taken, it is read as it is now.
        ...(when === 'before it is read' && { 'changed.md': 'changed' }),
      },
      when,
    );
    const next = await search.search(space.scopeId, 'needle');
    assert.deepEqual(next.skipped, [{ path: 'binary.txt', reason: 'unreadable' }], when);
    assert.deepEqual(
      next.hits.map((hit) => hit.path).sort(),
      ['a.md', 'changed.md', 'renamed to.md'],
      when,
    );
  }
});

test('A passage cut short keeps its match and never cuts a character in half (#560)', async (t) => {
  const { files, space, write } = await fixture(t);
  const cases = [
    // 60 characters are shown before the match and 120 after it.
    {
      line: '前'.repeat(500) + 'Needle' + '後'.repeat(500),
      passage: '…' + '前'.repeat(60) + 'Needle' + '後'.repeat(120) + '…',
    },
    // Either edge of that falls inside an emoji.
    {
      line: 'start😀' + 'a'.repeat(59) + 'needle' + 'b'.repeat(119) + '😀end',
      passage: '…😀' + 'a'.repeat(59) + 'needle' + 'b'.repeat(119) + '😀…',
    },
  ];
  await write('note.md', cases.map(({ line }) => line).join('\n'));
  const { hits } = await new SearchService(files).search(space.scopeId, 'needle');
  assert.deepEqual(
    hits.map((hit) => hit.preview),
    cases.map(({ passage }) => passage),
  );
});

test('A partial result says so: what was not read apart from what was only not shown (#559)', async (t) => {
  const { files, space, write } = await fixture(t);
  const entries = files.entries.bind(files);
  files.entries = async (id, directory) => {
    if (directory === 'unavailable') throw Error('Directory unavailable');
    return entries(id, directory);
  };
  const two = { 'a.md': 'needle\nneedle\n' };
  const three = { ...two, 'b.md': 'needle\n' };
  const cases: {
    name: string;
    notes: Record<string, string | Buffer>;
    limits?: Partial<typeof searchLimits>;
    incomplete: boolean;
    hitsTruncated?: boolean;
    hits: number;
    scanned: number;
    skipped?: number;
  }[] = [
    // More lines than are shown is not files left unread.
    {
      name: 'as many lines as are shown',
      notes: two,
      limits: { hits: 2 },
      incomplete: false,
      hits: 2,
      scanned: 1,
    },
    {
      name: 'one line more',
      notes: three,
      limits: { hits: 2 },
      incomplete: false,
      hitsTruncated: true,
      hits: 2,
      scanned: 2,
    },
    {
      name: 'one line more beside a file that is not text',
      notes: { ...three, 'bad.md': Buffer.from([0xff]) },
      limits: { hits: 2 },
      incomplete: true,
      hitsTruncated: true,
      hits: 2,
      scanned: 2,
      skipped: 1,
    },
    // Each limit of the walk stops it.
    {
      name: 'files',
      notes: three,
      limits: { files: 1 },
      incomplete: true,
      hits: 2,
      scanned: 1,
    },
    {
      name: 'entries',
      notes: three,
      limits: { entries: 1 },
      incomplete: true,
      hits: 0,
      scanned: 0,
    },
    {
      name: 'bytes',
      notes: three,
      limits: { bytes: 14 },
      incomplete: true,
      hits: 2,
      scanned: 1,
    },
    {
      name: 'milliseconds',
      notes: three,
      limits: { milliseconds: 0 },
      incomplete: true,
      hits: 0,
      scanned: 0,
    },
    {
      name: 'a folder that cannot be listed',
      notes: { ...two, 'unavailable/b.md': 'needle' },
      incomplete: true,
      hits: 2,
      scanned: 1,
    },
  ];
  for (const { name, notes, limits, skipped = 0, hitsTruncated = false, ...expected } of cases) {
    for (const note of ['a.md', 'b.md', 'bad.md', 'unavailable'])
      await rm(path.join(space.root, note), { recursive: true, force: true });
    // Each starts from a cold index: `bytes` counts what a request reads into it.
    await rm(path.join(files.dataDir, 'search-index'), { recursive: true, force: true });
    for (const [note, text] of Object.entries(notes)) await write(note, text);
    const result = await new SearchService(files, { ...searchLimits, ...limits }).search(
      space.scopeId,
      'needle',
    );
    assert.deepEqual(
      {
        incomplete: result.incomplete,
        hitsTruncated: !!result.hitsTruncated,
        hits: result.hits.length,
        scanned: result.scannedFiles,
        skipped: result.skippedFiles,
      },
      { ...expected, hitsTruncated, skipped },
      name,
    );
  }
  // A vault that cannot be read at all is an error, not a search that found nothing.
  await rm(space.root, { recursive: true });
  await assert.rejects(new SearchService(files).search(space.scopeId, 'needle'));
});

test('A search is asked for only with a vault’s ID and one line of up to 200 characters', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const calls: unknown[] = [];
  const handlers = { search: (...args: unknown[]) => calls.push(args) } as unknown as HostHandlers;
  for (const args of [
    ...['', '  ', 'x'.repeat(201), 'line\nbreak', 'zero\0byte', {}, 7].map((query) => [id, query]),
    ['../other-kb', 'needle'],
    [id, 'needle', 'not a window'],
  ])
    assert.throws(() => dispatchHost(handlers, 'search', args), JSON.stringify(args));
  assert.deepEqual(calls, []);
  dispatchHost(handlers, 'search', [id, ' needle ']);
  dispatchHost(handlers, 'search', [id, 'x'.repeat(200), 1]);
  assert.deepEqual(calls, [
    [id, 'needle'],
    [id, 'x'.repeat(200), 1],
  ]);
});

test('One long note shows its first lines and how many more, leaving room for the others (#973)', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('long.md', 'needle\n'.repeat(500));
  for (let i = 0; i < 30; i++) await write(`notes/n${i}.md`, 'one needle');
  const result = await new SearchService(files, { ...searchLimits, hits: 40 }).search(
    space.scopeId,
    'needle',
  );
  const long = result.hits.filter((hit) => hit.path === 'long.md');
  assert.equal(long.length, searchLimits.fileHits);
  assert.equal(long.at(-1)!.more, 500 - searchLimits.fileHits);
  assert.ok(long.slice(0, -1).every((hit) => hit.more === undefined));
  assert.equal(new Set(result.hits.map((hit) => hit.path)).size, 31);
  assert.equal(result.incomplete, false);
  // Backlinks are shown the same way.
  await write('target.md', '# Target');
  await write('linking.md', '[t](target.md)\n'.repeat(20));
  const backlinks = await new SearchService(files).backlinks(space.scopeId, 'target.md');
  assert.equal(backlinks.hits.length, searchLimits.fileHits);
  assert.equal(backlinks.hits.at(-1)!.more, 20 - searchLimits.fileHits);
});

test('Search folds Unicode: decomposed, full-width and half-width text reads as typed (#974)', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('nfd.md', '# 会議\nがいぎ の記録\nLe café et l’été\n'.normalize('NFD'));
  await write('wide.md', 'ＡＢＣ の表\nｶﾞｲｷﾞ\n');
  const search = new SearchService(files);
  const found = async (query: string) =>
    (await search.search(space.scopeId, query)).hits.map(({ path, line, match }) => ({
      path,
      line,
      ...(match !== undefined && { match }),
    }));
  assert.deepEqual(await found('がいぎ'), [
    { path: 'nfd.md', line: 2, match: 'がいぎ'.normalize('NFD') },
  ]);
  assert.deepEqual(await found('été'), [
    { path: 'nfd.md', line: 3, match: 'été'.normalize('NFD') },
  ]);
  // What already matched as written still does, with nothing more to say.
  assert.deepEqual(await found('cafe'), [{ path: 'nfd.md', line: 3 }]);
  assert.deepEqual(await found('abc'), [{ path: 'wide.md', line: 1, match: 'ＡＢＣ' }]);
  assert.deepEqual(await found('ＡＢＣ'), [{ path: 'wide.md', line: 1 }]);
  assert.deepEqual(await found('ガイギ'), [{ path: 'wide.md', line: 2, match: 'ｶﾞｲｷﾞ' }]);
  // The match stands where it is in the line as written.
  const line = 'Le café et l’été'.normalize('NFD');
  const at = textFinder('ÉTÉ')(line)!;
  assert.equal(line.slice(at.index, at.index + at.text.length), 'été'.normalize('NFD'));
  assert.equal(at.folded, true);
  assert.equal(textFinder('zzz')(line), undefined);
});

test('Words apart are all wanted in a note, and a quoted phrase stays together', async (t) => {
  assert.deepEqual(searchTerms('alpha　beta "gamma delta" alpha'), [
    'alpha',
    'beta',
    'gamma delta',
  ]);
  assert.deepEqual(searchTerms('5" "disk'), ['5"', '"disk']);
  assert.deepEqual(searchTerms('""'), ['""']);
  const { files, space, write } = await fixture(t);
  await write('both.md', '# 見出し\nalpha here\nand beta there\n**alpha** with [beta](x.md)\n');
  await write('one.md', 'alpha only');
  await write('beta-plan.md', 'alpha only');
  await write('front.md', '---\ntitle: alpha beta\n---\nalpha then\nbeta later\n');
  await write('apart.md', 'gamma\ndelta');
  await write('phrase.md', 'the gamma delta of it');
  const search = new SearchService(files);
  const result = await search.search(space.scopeId, 'alpha　beta');
  // The page titled as the query comes first, then the name that holds a word; a
  // note's words may be split between its file name and its text.
  assert.deepEqual(
    result.files!.map(({ path, hit, passage }) => [path, hit?.line, passage]),
    [
      // Never a passage of the front matter.
      ['front.md', 4, 'alpha then'],
      ['beta-plan.md', 1, 'alpha only'],
      // The line that holds the most words, read without its marks.
      ['both.md', 4, 'alpha with beta'],
    ],
  );
  assert.equal(result.files![2].hit!.match, 'alpha');
  assert.deepEqual(
    (await search.search(space.scopeId, '"gamma delta"')).files!.map((file) => file.path),
    ['phrase.md'],
  );
  assert.equal((await search.search(space.scopeId, 'gamma delta')).files!.length, 2);
  // A short word narrows nothing and is still wanted.
  assert.deepEqual(
    (await search.search(space.scopeId, 'alpha th')).files!.map((file) => file.path),
    ['both.md', 'front.md'],
  );
});

test('Files are listed by their names and titles, the closest first, and by their texts last (#938)', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('archive/old-ideas.md', 'nothing');
  await write('project-ideas-list.md', 'nothing');
  await write('ideas-2026.md', 'nothing');
  await write('ideas.md', '# Notes\nnothing');
  await write('body.md', 'ideas in the body');
  await write('.hidden-ideas.md', 'nothing');
  await write('a.md', 'the roadmap is here');
  await write('notes/old roadmap.md', 'nothing');
  await write('notes/roadmap 2026.md', 'nothing');
  await write('roadmap.md', '# Roadmap\n');
  await write('plan.md', '---\ntitle: "Plan"\n---\n# **Plan**\n\nThe plan is here.\n');
  await write('diary.md', 'the 評価 of today');
  await write(
    'long-context-benchmark.md',
    '---\ntitle: 長文脈モデルの評価ベンチマーク\n---\n# 長文脈モデルの評価ベンチマーク\n\n手順を書く。\n',
  );
  await write('yamada-hanako.md', '---\ntitle: 山田花子\n---\n担当は評価。\n');
  await write('meta.md', '---\ndescription: zanzibar\n---\nbody\n');
  const search = new SearchService(files);
  type Row = [path: string, title?: string, passage?: string];
  for (const [query, rows] of [
    // The name itself, its start, inside it, and in a folder; one found by its name alone
    // has no passage. A hidden file is not found.
    [
      'IDEAS',
      [
        ['ideas.md'],
        ['ideas-2026.md'],
        ['project-ideas-list.md'],
        ['archive/old-ideas.md'],
        ['body.md', undefined, 'ideas in the body'],
      ],
    ],
    // A heading that only says the file's name again is no passage.
    [
      'roadmap',
      [
        ['roadmap.md'],
        ['notes/roadmap 2026.md'],
        ['notes/old roadmap.md'],
        ['a.md', undefined, 'the roadmap is here'],
      ],
    ],
    // Nor is one that says the title: the next line in the text is.
    ['plan', [['plan.md', 'Plan', 'The plan is here.']]],
    // A page's title ranks as its file's name does, and either finds it.
    [
      '評価',
      [
        ['long-context-benchmark.md', '長文脈モデルの評価ベンチマーク'],
        ['diary.md', undefined, 'the 評価 of today'],
        ['yamada-hanako.md', '山田花子', '担当は評価。'],
      ],
    ],
    ['山田花子', [['yamada-hanako.md', '山田花子']]],
    ['yamada', [['yamada-hanako.md', '山田花子']]],
    // The front matter is never shown as a passage.
    ['zanzibar', [['meta.md']]],
  ] as [string, Row[]][]) {
    const { files: found } = await search.search(space.scopeId, query);
    assert.deepEqual(
      found!.map(({ path, title, passage }) => [path, title, passage]),
      rows.map(([path, title, passage]) => [path, title, passage]),
      query,
    );
  }
  // Where a row opens: at its passage, or at the front matter that holds the word.
  const line = async (query: string) =>
    (await search.search(space.scopeId, query)).files![0].hit?.line;
  assert.equal(await line('plan'), 6);
  assert.equal(await line('zanzibar'), 2);
  // What an agent or the reference picker is given: the names apart from the lines.
  const ideas = await search.search(space.scopeId, 'IDEAS');
  assert.deepEqual(ideas.names, [
    'ideas.md',
    'ideas-2026.md',
    'project-ideas-list.md',
    'archive/old-ideas.md',
  ]);
  assert.deepEqual(
    ideas.hits.map((hit) => hit.path),
    ['body.md'],
  );
  // Backlinks look at links only.
  assert.equal((await search.backlinks(space.scopeId, 'ideas.md')).names, undefined);
});

test('A Japanese word is found with a space inside it, in texts, titles and names', async (t) => {
  const { files, space, write } = await fixture(t);
  const search = new SearchService(files);
  await write('body.md', 'ab\n担当は山田 花子さん。\n');
  await write('wide.md', '担当は山田　花子さん。\n');
  await write('page.md', '---\ntitle: 山田 花子\n---\n人。\n');
  await write('山田 花子 メモ.md', 'なし。\n');
  await write('apart.md', '山田さん。\n花子さん。\n');
  await write('latin.md', 'fixed point\n');
  const found = async (query: string) =>
    (await search.search(space.scopeId, query)).files!.map((file) => file.path);
  // The page called so comes first, however its name is spaced.
  assert.deepEqual(await found('山田花子'), ['page.md', '山田 花子 メモ.md', 'body.md', 'wide.md']);
  const [, , body, wide] = (await search.search(space.scopeId, '山田花子')).files!;
  // What is marked and gone to is what the line reads.
  assert.equal(body.hit!.match, '山田 花子');
  assert.equal(wide.hit!.match, '山田　花子');
  assert.equal(body.passage, '担当は山田 花子さん。');
  // Two characters too, and nothing else is written apart.
  assert.deepEqual(await found('田花'), ['page.md', '山田 花子 メモ.md', 'body.md', 'wide.md']);
  assert.deepEqual(await found('fixedpoint'), []);
  assert.deepEqual(spacedForms('AI研究'), ['AI研 究']);
});

test('A passage reads without the marks of Markdown', () => {
  for (const [line, plain] of [
    ['## **Plan** for `v2`', 'Plan for v2'],
    ['> - [x] see [the page](a%20b.md) and [[Other|that one]]', 'see the page and that one'],
    ['1. ~~old~~ ==new== _word_ __strong__', 'old new word strong'],
    ['| name | value |', 'name value'],
    [
      '![a picture](p.png) <br> <https://example.invalid/x>',
      'a picture  https://example.invalid/x',
    ],
    ['snake_case_name, 2 * 3 * 4, a \\* star', 'snake_case_name, 2 * 3 * 4, a * star'],
    ['これは**重要**です[^1]', 'これは重要です'],
    ['<!-- note --> A --> B', 'note  A --> B'],
  ])
    assert.equal(plainLine(line), plain);
});
