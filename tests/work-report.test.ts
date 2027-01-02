import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { checkWorkReport, hasSavedResult, inspectWorkReport } from '../src/agents/work-report';

async function fixture(t: TestContext, declared?: string[]) {
  const dir = await mkdtemp(path.join(tmpdir(), 'irori report '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'Lab');
  const base = path.join(root, 'contents', 'work');
  const scratch = path.join(base, '.irori-sessions', 'xyz');
  const schema = path.join(dir, 'you');
  const options = { scratch, schema, roots: [root], workFolders: [base], declared };
  await mkdir(scratch, { recursive: true });
  await mkdir(schema);
  await mkdir(path.join(root, 'notes'));
  return {
    dir,
    root,
    scratch,
    schema,
    unsafe: (text: string) => checkWorkReport(text, options),
    saved: (text: string) => hasSavedResult(text, options),
    inspect: (text: string) => inspectWorkReport(text, options),
  };
}

test('A final report cannot present session or legacy work paths as deliverables', async (t) => {
  const { scratch, unsafe } = await fixture(t);
  const output = path.join(scratch, 'slides.pptx');
  await writeFile(output, '');
  for (const text of [
    'Finished: `' + output + '`',
    '[Slides](' + pathToFileURL(output).href + ')',
    '![Slides](contents/%77ork/file.png#x)',
    '保存しました。contents/work/slides.pdf。',
    'Slides: `slides.pptx`',
    'Report: `$IRORI_SESSION_WORK/final.md`',
    'Report: `%IRORI_SESSION_WORK%\\final.md`',
    'Report: `~/work/.irori-sessions/abc/final.md`',
    'Report: `/remote/vault/staging/.irori-sessions/abc/final.md`',
    '[Download](./notes/../contents/work/result.zip)',
  ])
    assert.equal(await unsafe(text), true, text);
  for (const text of [
    'The temporary file `contents/work/data.csv` was deleted.',
    'The work folder is `contents/work/`.',
    'Work folder: `' + scratch + '`',
    '```sh\ncat contents/work/abc.pdf\n[report](contents/work/file.pdf)\n```',
    'Example: `cat contents/work/data.csv`',
    '[Online](https://example.org/contents/work/notes.md)',
    '`contents/workshop/paper.md`',
    'Handed the note to the Product agent: `Knowledge_Base/from-your-ai.md`. My Schema: `AGENTS.md`.',
  ])
    assert.equal(await unsafe(text), false, text);
});

test('A reply may name a file of the Sandbox once its destination is declared', async (t) => {
  const { scratch, inspect } = await fixture(t, ['chart.svg', 'data/sales.csv']);
  await mkdir(path.join(scratch, 'data'));
  for (const file of ['chart.svg', 'data/sales.csv', 'notes.csv'])
    await writeFile(path.join(scratch, file), '');
  for (const text of ['The chart is `chart.svg`.', '[Data](./data/sales.csv)'])
    assert.equal((await inspect(text)).unsafe, false, text);
  // What nobody was told a place for, and a path that ends with the Sandbox, still are not results.
  for (const text of ['The notes are `notes.csv`.', 'Chart: `' + scratch + '/chart.svg`'])
    assert.equal((await inspect(text)).unsafe, true, text);
});

test('Check direct Markdown and HTML dependencies relative to the reported document', async (t) => {
  const { root, unsafe, saved } = await fixture(t);
  const note = path.join(root, 'notes', 'report.md');
  const link = '[Report](notes/report.md:12)';
  for (const content of [
    '![chart](../contents/work/chart.png)',
    '[chart]: ../contents/work/chart.png\n\n![chart][chart]',
    '<img src="../contents/work/chart.png?v=3">',
    '[Data](' + pathToFileURL(path.join(root, 'contents/work/data.csv')).href + ')',
  ]) {
    await writeFile(note, content);
    assert.equal(await unsafe(link), true, content);
    assert.equal(await saved(link), false);
  }
  await writeFile(
    path.join(root, 'notes', 'page.html'),
    "<a href='../contents/work/data.csv'>data</a>",
  );
  assert.equal(await unsafe('Report: `notes/page.html`'), true);
  await writeFile(note, '`![chart](../contents/work/chart.png)`\n![chart](./chart.png)');
  assert.equal(await unsafe(link), false);
  assert.equal(await saved(link), true);
});

test('A corrected report must name a durable file in an authorized root', async (t) => {
  const { dir, root, schema, scratch, unsafe, saved, inspect } = await fixture(t);
  await writeFile(path.join(schema, 'draft.md'), '# Draft');
  assert.equal(await unsafe('[report](<' + path.join(schema, 'draft.md') + '>)'), false);
  assert.equal(await saved('[report](<' + path.join(schema, 'draft.md') + '>)'), false);
  await writeFile(path.join(root, 'AGENTS.md'), '# Schema');
  await writeFile(path.join(scratch, 'report.pdf'), '');
  await writeFile(path.join(root, 'report.pdf'), '');
  assert.equal(await saved('Saved as `report.pdf`.'), true);
  for (const reply of [
    'Done',
    '[Missing](missing.md)',
    '`draft.md`',
    '`AGENTS.md`',
    '[work](contents/work/abc.txt)',
  ])
    assert.equal(await saved(reply), false, reply);
  assert.equal((await inspect('[Missing](missing.md)')).missing, true);
  assert.equal((await inspect('`work-report.ts` checked, no changes.')).missing, false);
  assert.equal((await inspect('[Schema](AGENTS.md)')).missing, false);
  const outer = path.join(dir, 'other');
  await mkdir(outer);
  await writeFile(path.join(outer, 'data.md'), '[private](../Lab/contents/work/private.pdf)');
  assert.equal(await unsafe('[Outside](../other/data.md)'), false);
  assert.equal(await saved('[Outside](../other/data.md)'), false);
  await symlink(outer, path.join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await unsafe('[Linked](alias/data.md)'), false);
  assert.equal(await saved('[Linked](alias/data.md)'), false);
  assert.equal((await inspect('[Linked](alias/data.md)')).missing, true);
});

test('Persistent files in the irori agent folder are durable, while temporary links stay unsafe', async (t) => {
  const { schema, scratch, inspect } = await fixture(t);
  const daily = path.join(schema, 'records', 'daily', '2026-12-22.md');
  await mkdir(path.dirname(daily), { recursive: true });
  await writeFile(daily, '# Daily record\n');
  for (const reply of [`[file](${pathToFileURL(daily).href})`, `Updated \`${daily}\``])
    assert.deepEqual(
      await inspect(reply),
      { unsafe: false, saved: false, durable: true, missing: false },
      reply,
    );

  // A nonexistent absolute path inside the irori agent folder is flagged as missing.
  const missingRecord = path.join(schema, 'records', 'daily', 'missing.md');
  assert.deepEqual(await inspect(`[missing](${pathToFileURL(missingRecord).href})`), {
    unsafe: false,
    saved: false,
    durable: false,
    missing: true,
  });

  // A persistent document in the irori agent folder that links directly into temporary work stays unsafe.
  await writeFile(daily, `[chart](${pathToFileURL(path.join(scratch, 'chart.png')).href})\n`);
  assert.equal((await inspect(`[daily](${pathToFileURL(daily).href})`)).unsafe, true);

  // Temporary work inside or beside the irori agent folder remains unsafe.
  const nestedWork = path.join(schema, 'work');
  const nestedScratch = path.join(nestedWork, '.irori-sessions', 'abc');
  await mkdir(nestedScratch, { recursive: true });
  const tempFile = path.join(nestedScratch, 'out.md');
  await writeFile(tempFile, 'temp');
  assert.equal(
    (
      await inspectWorkReport(`[temp](${pathToFileURL(tempFile).href})`, {
        schema,
        scratch: nestedScratch,
        roots: [],
        workFolders: [nestedWork],
      })
    ).unsafe,
    true,
  );
});

test('Only absolute paths inside one handed SSH vault go back to that host', async (t) => {
  const { root, schema, scratch } = await fixture(t);
  const batches: string[][] = [];
  const verify = async (files: string[]) => {
    batches.push(files);
    return { saved: true, unsafe: false };
  };
  const options = {
    schema,
    scratch,
    roots: [root],
    workFolders: [],
    remote: [{ root: '/srv/lab', verify }],
  };
  assert.ok(
    await hasSavedResult(
      'Private words [Result](/srv/lab/notes/report.md) [other](/srv/other/x.md)',
      options,
    ),
  );
  assert.deepEqual(batches, [['/srv/lab/notes/report.md']]);
  assert.equal(await hasSavedResult('Report: `notes/report.md`', options), false);
  assert.equal(await hasSavedResult('[Missing](/srv/lab/../../other/x.md)', options), false);
  options.remote.push({ root: '/srv/lab', verify });
  assert.equal(await hasSavedResult('[Unclear](/srv/lab/report.md)', options), false);
  assert.equal(batches.length, 1);
});

test('The check of a reply goes as far as 64 paths and a document of 1 MiB, and no further', async (t) => {
  const { root, scratch, schema, unsafe } = await fixture(t);
  const link = (file: string) => `[file](${pathToFileURL(file).href})`;
  const files = (count: number) =>
    Array.from({ length: count }, (_, index) => link(path.join(root, 'notes', `${index}.txt`)));
  // Found only when the document itself is looked at and read.
  const note = path.join(root, 'notes', 'report.md');
  const data = '[Data](../contents/work/data.csv)\n';
  await writeFile(note, data);
  for (const [before, looked] of [
    [63, true],
    [64, false],
  ] as const)
    assert.equal(
      await unsafe([...files(before), link(note)].join('\n')),
      looked,
      `after ${before} other files`,
    );
  for (const [size, read] of [
    [1024 * 1024, true],
    [1024 * 1024 + 1, false],
  ] as const) {
    await writeFile(note, data.padEnd(size, 'x'));
    assert.equal(await unsafe(link(note)), read, `${size} bytes`);
  }
  // An SSH host is asked about 64 files at most, beside those of this computer.
  const asked: string[] = [];
  const remote = Array.from({ length: 65 }, (_, index) => `/srv/lab/notes/${index}.md`);
  await inspectWorkReport([...files(64), ...remote.map((file) => `[file](${file})`)].join('\n'), {
    schema,
    scratch,
    roots: [root],
    workFolders: [],
    remote: [
      {
        root: '/srv/lab',
        verify: async (paths) => {
          asked.push(...paths);
          return { unsafe: false, saved: true };
        },
      },
    ],
  });
  assert.deepEqual(asked, remote.slice(0, 64));
});
