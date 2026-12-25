import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, rename } from 'node:fs/promises';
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

test('Preview edges never split a surrogate pair on either side of a match (#560)', async (t) => {
  const { files, space, write } = await fixture(t);
  const before = '😀' + 'a'.repeat(59);
  const after = 'b'.repeat(119) + '😀';
  await write('note.md', 'start' + before + 'needle' + after + 'end');
  const result = await new SearchService(files).search(space.scopeId, 'needle');
  assert.equal(result.hits[0].preview, '…' + before + 'needle' + after + '…');
});

test('A cap on displayed lines is independent of unread files (#559)', async (t) => {
  const { files, space, write } = await fixture(t);
  const search = new SearchService(files, { ...searchLimits, hits: 2 });
  await write('a.md', 'needle\nneedle\n');
  const exact = await search.search(space.scopeId, 'needle');
  assert.equal(exact.incomplete, false);
  assert.ok(!exact.hitsTruncated);
  await write('b.md', 'needle\n');
  const capped = await search.search(space.scopeId, 'needle');
  assert.equal(capped.hits.length, 2);
  assert.equal(capped.hitsTruncated, true);
  assert.equal(capped.incomplete, false);
  assert.equal(capped.scannedFiles, 2);
  await write('bad.md', Buffer.from([0xff]));
  const both = await search.search(space.scopeId, 'needle');
  assert.equal(both.hitsTruncated, true);
  assert.equal(both.incomplete, true);
  assert.equal(both.skippedFiles, 1);
});

test('Search reports partial results when file, entry, byte or time budgets stop it', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('a.md', 'needle\nneedle\n');
  await write('b.md', 'needle\n');
  for (const [name, value] of Object.entries({
    files: 1,
    entries: 1,
    bytes: 14,
    milliseconds: 0,
  })) {
    // Each budget starts from a cold index: bytes counts what a request reads into it.
    await rm(path.join(files.dataDir, 'search-index'), { recursive: true, force: true });
    const result = await new SearchService(files, { ...searchLimits, [name]: value }).search(
      space.scopeId,
      'needle',
    );
    assert.equal(result.incomplete, true, name);
    assert.ok(result.hits.length < 3, name);
    if (name === 'files') assert.equal(result.scannedFiles, 1);
  }
});

test('Unavailable descendants mark a search incomplete while root failures remain errors', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('a.md', 'needle');
  await write('unavailable/b.md', 'needle');
  const entries = files.entries.bind(files);
  files.entries = async (id, directory) => {
    if (directory === 'unavailable') throw Error('Directory unavailable');
    return entries(id, directory);
  };
  const result = await new SearchService(files).search(space.scopeId, 'needle');
  assert.equal(result.incomplete, true);
  assert.deepEqual(
    result.hits.map((hit) => hit.path),
    ['a.md'],
  );
  await rm(space.root, { recursive: true });
  await assert.rejects(new SearchService(files).search(space.scopeId, 'needle'));
});

test(
  'A later search supersedes an earlier request and external changes are searched afresh',
  { timeout: 10000 },
  async (t) => {
    const { files, space, write } = await fixture(t);
    await write('note.md', 'old phrase');
    const entries = files.entries.bind(files);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let pause = true;
    let paused!: () => void;
    const started = new Promise<void>((resolve) => {
      paused = resolve;
    });
    files.entries = async (id, directory) => {
      if (pause) {
        pause = false;
        paused();
        await gate;
      }
      return entries(id, directory);
    };
    const service = new SearchService(files);
    const old = service.search(space.scopeId, 'old');
    const rejected = assert.rejects(old, /新しい検索/);
    // Wait for the first search to reach the gate; otherwise the second can take
    // it while the first is still opening SQLite, leaving both tests waiting.
    await started;
    await write('note.md', 'new phrase');
    try {
      assert.equal((await service.search(space.scopeId, 'new')).hits.length, 1);
    } finally {
      release();
    }
    await rejected;
    await rename(path.join(space.root, 'note.md'), path.join(space.root, 'moved.md'));
    assert.deepEqual(
      (await service.search(space.scopeId, 'new')).hits.map((hit) => hit.path),
      ['moved.md'],
    );
    assert.deepEqual((await service.search(space.scopeId, 'old')).hits, []);
  },
);

test(
  'A scan of another KB meanwhile does not cancel the search in progress',
  { timeout: 10000 },
  async (t) => {
    const { base, files, space, write } = await fixture(t);
    await write('note.md', 'needle');
    const otherRoot = path.join(base, 'Other');
    await mkdir(otherRoot);
    await writeFile(path.join(otherRoot, 'note.md'), 'needle and [link](other.md)');
    const other = await files.register(otherRoot, 'Other', 'team');
    const entries = files.entries.bind(files);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let paused!: () => void;
    const started = new Promise<void>((resolve) => {
      paused = resolve;
    });
    files.entries = async (id, directory) => {
      if (id === space.scopeId) {
        paused();
        await gate;
      }
      return entries(id, directory);
    };
    const service = new SearchService(files);
    const search = service.search(space.scopeId, 'needle');
    await started;
    try {
      assert.equal((await service.search(other.scopeId, 'needle')).hits.length, 1);
      assert.equal((await service.backlinks(other.scopeId, 'other.md')).hits.length, 1);
    } finally {
      release();
    }
    assert.deepEqual(
      (await search).hits.map((hit) => hit.path),
      ['note.md'],
    );
  },
);

test('Long matching lines keep the literal match in the preview, and IPC rejects invalid queries', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('long.md', '前'.repeat(500) + 'Needle' + '後'.repeat(500));
  const result = await new SearchService(files).search(space.scopeId, 'needle');
  assert.ok(result.hits[0].preview.includes('Needle'));
  assert.ok(result.hits[0].preview.length < 200);
  const calls: unknown[] = [];
  const handlers = { search: (...args: unknown[]) => calls.push(args) } as unknown as HostHandlers;
  for (const query of ['', '  ', 'x'.repeat(201), 'line\nbreak', 'zero\0byte', {}, 7])
    assert.throws(() => dispatchHost(handlers, 'search', [space.scopeId, query]));
  assert.throws(() => dispatchHost(handlers, 'search', ['../other-kb', 'needle']));
  assert.deepEqual(calls, []);
  dispatchHost(handlers, 'search', [space.scopeId, ' needle ']);
  assert.deepEqual(calls, [[space.scopeId, 'needle']]);
  await assert.rejects(new SearchService(files).search('unknown-scope', 'needle'), /Unknown space/);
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

test('Files whose names hold the query are found by name, the closest first (#938)', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('archive/old-ideas.md', 'nothing');
  await write('project-ideas-list.md', 'nothing');
  await write('ideas-2026.md', 'nothing');
  await write('ideas.md', '# Notes\nnothing');
  await write('body.md', 'ideas in the body');
  await write('.hidden-ideas.md', 'nothing');
  const result = await new SearchService(files).search(space.scopeId, 'IDEAS');
  assert.deepEqual(result.names, [
    'ideas.md',
    'ideas-2026.md',
    'project-ideas-list.md',
    'archive/old-ideas.md',
  ]);
  assert.deepEqual(
    result.hits.map((hit) => hit.path),
    ['body.md'],
  );
  // Backlinks look at links only.
  assert.equal(
    (await new SearchService(files).backlinks(space.scopeId, 'ideas.md')).names,
    undefined,
  );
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

test('A title ranks first, and a file found by its name alone has a row without a passage', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('a.md', 'the roadmap is here');
  await write('notes/old roadmap.md', 'nothing');
  await write('notes/roadmap 2026.md', 'nothing');
  await write('roadmap.md', '# Roadmap\n');
  await write('plan.md', '---\ntitle: "Plan"\n---\n# **Plan**\n\nThe plan is here.\n');
  const search = new SearchService(files);
  // A line that only says the title again is no passage: the next one in the text is.
  assert.deepEqual(
    (await search.search(space.scopeId, 'plan')).files!.map(({ path, hit, passage }) => [
      path,
      hit?.line,
      passage,
    ]),
    [['plan.md', 6, 'The plan is here.']],
  );
  const result = await search.search(space.scopeId, 'roadmap');
  assert.deepEqual(
    result.files!.map(({ path, passage }) => [path, passage]),
    [
      ['roadmap.md', undefined],
      ['notes/roadmap 2026.md', undefined],
      ['notes/old roadmap.md', undefined],
      ['a.md', 'the roadmap is here'],
    ],
  );
});

test('A page is named and ranked by its title, and still found by its file name', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('diary.md', 'the 評価 of today');
  await write(
    'long-context-benchmark.md',
    '---\ntitle: 長文脈モデルの評価ベンチマーク\n---\n# 長文脈モデルの評価ベンチマーク\n\n手順を書く。\n',
  );
  await write('yamada-hanako.md', '---\ntitle: 山田花子\n---\n担当は評価。\n');
  const search = new SearchService(files);
  const rows = async (query: string) =>
    (await search.search(space.scopeId, query)).files!.map(({ path, title, passage }) => [
      path,
      title,
      passage,
    ]);
  // A heading that only says the page's name again is no passage.
  assert.deepEqual(await rows('評価'), [
    ['long-context-benchmark.md', '長文脈モデルの評価ベンチマーク', undefined],
    ['diary.md', undefined, 'the 評価 of today'],
    ['yamada-hanako.md', '山田花子', '担当は評価。'],
  ]);
  assert.equal((await rows('山田花子'))[0][1], '山田花子');
  // The front matter is opened at, and never shown as the passage.
  await write('meta.md', '---\ndescription: zanzibar\n---\nbody\n');
  const [meta] = (await search.search(space.scopeId, 'zanzibar')).files!;
  assert.deepEqual([meta.path, meta.hit?.line, meta.passage], ['meta.md', 2, undefined]);
  assert.equal((await rows('yamada'))[0][0], 'yamada-hanako.md');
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
