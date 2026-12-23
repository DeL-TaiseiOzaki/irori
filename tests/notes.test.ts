import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import {
  dailyNotePath,
  dateTokens,
  expandTokens,
  noteFieldProblems,
  noteProblems,
  notesDeclaration,
  notesDeclarationFile,
} from '../src/domain/notes';
import {
  noteDirectory,
  openDailyNote,
  readNoteSettings,
  readNotesDeclaration,
  renameInNotesDeclaration,
  saveNoteSettings,
} from '../src/host/notes';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-notes-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'KB');
  await mkdir(root);
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const space = await files.register(root, 'Notes', 'personal');
  const declare = (declaration: unknown) =>
    writeFile(path.join(root, '.irori/notes.json'), JSON.stringify(declaration));
  return { base, root, files, id: space.scopeId, declare };
}

test('Date tokens use local time and leave unknown tokens as written', () => {
  const tokens = dateTokens(new Date(2026, 8, 7, 9, 5, 3));
  assert.equal(tokens.yyyy, '2026');
  assert.equal(tokens.MM, '09');
  assert.equal(tokens.dd, '07');
  assert.equal(tokens.date, '2026-09-07');
  assert.match(tokens.datetime, /^2026-09-07T09:05:03[+-]\d\d:\d\d$/);
  assert.equal(
    expandTokens('{{yyyy}}/{{date}} {{title}} {{unknown}}', tokens),
    '2026/2026-09-07 {{title}} {{unknown}}',
  );
});

test('Declaration accepts knowledge paths with date tokens and rejects the rest', () => {
  const declaration = notesDeclaration.parse({
    schemaVersion: 1,
    newNoteDirectory: 'Knowledge_Base/journal',
    daily: {
      path: 'Knowledge_Base/journal/{{yyyy}}/{{date}}.md',
      template: '.irori/templates/daily.md',
    },
  });
  assert.equal(
    dailyNotePath(declaration, new Date(2026, 0, 2)),
    'Knowledge_Base/journal/2026/2026-01-02.md',
  );
  for (const daily of [
    { path: 'Knowledge_Base/journal/today.md' },
    { path: 'Knowledge_Base/{{typo}}/{{date}}.md' },
    { path: 'Knowledge_Base/{{date}}-{{datetime}}.md' },
    { path: 'Knowledge_Base/journal/{{date}}' },
    { path: '/tmp/{{date}}.md' },
    { path: 'Knowledge_Base/../{{date}}.md' },
    { path: 'Knowledge_Base/{{date}}.md', template: 'C:\\daily.md' },
  ])
    assert.throws(() => notesDeclaration.parse({ schemaVersion: 1, daily }));
  assert.throws(() => notesDeclaration.parse({ schemaVersion: 2 }));
  assert.throws(() => dailyNotePath({ schemaVersion: 1 }, new Date()), /宣言/);
});

test('A bad daily path leaves the ordinary destination intact and can be corrected without losing other fields', async (t) => {
  const { files, id, declare, root } = await fixture(t);
  const original = {
    schemaVersion: 1,
    newNoteDirectory: 'Knowledge_Base/journal',
    daily: { path: 'Knowledge_Base/{{typo}}.md', anotherKey: ['kept'] },
    anotherSetting: { number: 2 },
  };
  await declare(original);
  const current = await readNoteSettings(files, id);
  assert.ok(current);
  assert.match(noteProblems(files.get(id), current.fields).daily!, /daily\.path/);
  // The form says it under the field, where the key would mean nothing.
  assert.equal(
    noteFieldProblems(files.get(id), { schemaVersion: 1, newNoteDirectory: '../outside' })
      .directory,
    'Knowledge の中の場所を vault からの相対パスで指定してください。',
  );
  assert.equal(
    noteProblems(files.get(id), { schemaVersion: 1, newNoteDirectory: '../outside' }).directory,
    'newNoteDirectory — Knowledge の中の場所を vault からの相対パスで指定してください。',
  );
  assert.equal(await noteDirectory(files, id), 'Knowledge_Base/journal');
  await assert.rejects(openDailyNote(files, id), /daily\.path/);
  const daily = { path: 'Knowledge_Base/{{date}}.md' };
  await saveNoteSettings(files, id, { ...current.fields, daily }, current.hash);
  const read = async () =>
    JSON.parse(await readFile(path.join(root, notesDeclarationFile), 'utf8'));
  assert.deepEqual(await read(), { ...original, daily: { ...original.daily, ...daily } });
  await assert.rejects(saveNoteSettings(files, id, { schemaVersion: 1 }, current.hash));
  assert.equal((await read()).daily.path, daily.path);
  const latest = await readNoteSettings(files, id);
  await saveNoteSettings(files, id, { schemaVersion: 1, newNoteDirectory: '.' }, latest!.hash);
  assert.equal(await noteDirectory(files, id), '');
  assert.equal((await read()).daily, undefined);
  assert.deepEqual((await read()).anotherSetting, original.anotherSetting);
});

test('Settings only write a validated note declaration, protecting drafts, existing files and templates', async (t) => {
  const { files, id, root, declare } = await fixture(t);
  const filename = path.join(root, notesDeclarationFile);
  const fields = {
    schemaVersion: 1 as const,
    newNoteDirectory: 'Knowledge_Base/Inbox',
    daily: { path: 'Knowledge_Base/{{date}}.md', template: '.irori/template.md' },
  };
  assert.equal(await readNoteSettings(files, id), null);
  await assert.rejects(saveNoteSettings(files, id, fields, null), /テンプレート/);
  await assert.rejects(readFile(filename), { code: 'ENOENT' });
  await writeFile(path.join(root, '.irori/template.md'), '# {{date}}\n');
  await saveNoteSettings(files, id, fields, null);
  assert.equal(await noteDirectory(files, id), fields.newNoteDirectory);
  assert.equal((await openDailyNote(files, id, new Date(2026, 8, 2))).text, '# 2026-09-02\n');
  await assert.rejects(saveNoteSettings(files, id, fields, null));
  const existing = await files.read(id, notesDeclarationFile);
  for (const newNoteDirectory of [
    'contents/elsewhere',
    'other/.hidden',
    '.agents',
    '../outside',
    'invalid?name',
  ]) {
    await assert.rejects(
      saveNoteSettings(files, id, { ...fields, newNoteDirectory }, existing.hash),
    );
  }
  await files.draft({ ...existing, text: 'unfinished' });
  await assert.rejects(saveNoteSettings(files, id, { schemaVersion: 1 }, existing.hash), /下書き/);
  assert.equal((await files.read(id, notesDeclarationFile)).draft?.text, 'unfinished');
  assert.equal(await readFile(filename, 'utf8'), existing.text);
  await declare({ schemaVersion: 2 });
  await assert.rejects(readNoteSettings(files, id), /schemaVersion/);
  await writeFile(filename, '{ invalid');
  await assert.rejects(readNoteSettings(files, id), /JSON/);
  await assert.rejects(
    saveNoteSettings(files, id, fields, (await files.read(id, notesDeclarationFile)).hash),
    /JSON/,
  );
  assert.equal(await readFile(filename, 'utf8'), '{ invalid');
});

test('Following a renamed knowledge folder leaves the draft of the declaration as it is', async (t) => {
  const { files, id, declare } = await fixture(t);
  await declare({ schemaVersion: 1, newNoteDirectory: 'Knowledge_Base/Inbox' });
  const doc = await files.read(id, notesDeclarationFile);
  const draft = { text: '{ "schemaVersion": 1, ', baseHash: doc.hash };
  await files.draft({ ...doc, text: draft.text });
  assert.equal(
    await renameInNotesDeclaration(files, id, { from: 'Knowledge_Base', to: 'wiki' }),
    true,
  );
  const followed = await files.read(id, notesDeclarationFile);
  assert.equal(JSON.parse(followed.text).newNoteDirectory, 'wiki/Inbox');
  assert.deepEqual(followed.draft, draft);
});

test('An alias at the declaration cannot redirect a settings write', async (t) => {
  const { files, id, root } = await fixture(t);
  const target = path.join(root, 'alias.json');
  const original = '{"schemaVersion":1}';
  await writeFile(target, original);
  await symlink(target, path.join(root, notesDeclarationFile));
  const hash = (await files.read(id, 'alias.json')).hash;
  await assert.rejects(
    saveNoteSettings(files, id, { schemaVersion: 1, newNoteDirectory: 'Inbox' }, hash),
  );
  assert.equal(await readFile(target, 'utf8'), original);
});

test("Today's note is created once from the template at the declared path and reopened as is", async (t) => {
  const { files, id, root, declare } = await fixture(t);
  assert.equal(await readNotesDeclaration(files, id), null);
  assert.equal(await noteDirectory(files, id), 'Knowledge_Base/Notes');
  await mkdir(path.join(root, '.irori/templates'), { recursive: true });
  await writeFile(
    path.join(root, '.irori/templates/daily.md'),
    '---\ntype: daily\ntitle: {{date}}\ngenerated: { by: human:me, at: {{datetime}} }\n---\n\n# {{date}}\n\n## Log\n',
  );
  await writeFile(
    path.join(root, '.irori/notes.json'),
    '\ufeff' +
      JSON.stringify({
        schemaVersion: 1,
        newNoteDirectory: 'Knowledge_Base/journal',
        daily: {
          path: 'Knowledge_Base/journal/{{yyyy}}/{{date}}.md',
          template: '.irori/templates/daily.md',
        },
      }),
  );
  assert.equal(await noteDirectory(files, id), 'Knowledge_Base/journal');
  assert.equal(
    (await files.createNote(id, 'Loose', await noteDirectory(files, id))).path,
    'Knowledge_Base/journal/Loose.md',
  );
  const at = new Date(2026, 8, 17, 10, 0, 0);
  const created = await openDailyNote(files, id, at);
  assert.equal(created.path, 'Knowledge_Base/journal/2026/2026-09-17.md');
  assert.match(
    created.text,
    /^---\ntype: daily\ntitle: 2026-09-17\ngenerated: \{ by: human:me, at: 2026-09-17T10:00:00[+-]\d\d:\d\d \}\n---\n\n# 2026-09-17\n\n## Log\n$/,
  );
  // A template edited later never touches the note that already exists.
  await writeFile(path.join(root, '.irori/templates/daily.md'), '# changed\n');
  const reopened = await openDailyNote(files, id, at);
  assert.equal(reopened.text, created.text);
  assert.equal(reopened.hash, created.hash);
  // Without a template the note carries the date as its heading.
  await declare({ schemaVersion: 1, daily: { path: 'Knowledge_Base/{{date}}.md' } });
  assert.equal((await openDailyNote(files, id, at)).text, '# 2026-09-17\n\n');
});

test('Each notes field names the rule its value breaks, in the layer names of the vault', async (t) => {
  const { files, id } = await fixture(t);
  const space = files.get(id);
  const problems = (path: string, template?: string) =>
    noteFieldProblems(space, { schemaVersion: 1, daily: { path, template } });
  const destination = 'Knowledge の中の場所を vault からの相対パスで指定してください。';
  // A path that leaves the vault or starts at the root says so, whatever its date tokens.
  for (const path of ['../daily/{{date}}.md', '/etc/{{date}}.md', 'contents/{{date}}.md'])
    assert.equal(problems(path).daily, destination, path);
  // The date tokens and .md are asked for only when they are what is missing.
  for (const path of [
    'Knowledge_Base/today.md',
    'Knowledge_Base/{{date}}',
    'Knowledge_Base/{{typo}}/{{date}}.md',
  ])
    assert.equal(
      problems(path).daily,
      '{{date}} または {{yyyy}}・{{MM}}・{{dd}} を使って .md ファイルを指定してください。',
      path,
    );
  const daily = 'Knowledge_Base/{{date}}.md';
  assert.deepEqual(problems(daily), {});
  // A template outside the vault, absolute or not Markdown is told the whole rule;
  // contents is named only when it is in contents.
  for (const template of ['../../tmpl.md', '../tmpl.md', '/etc/passwd', 'Knowledge_Base/daily.txt'])
    assert.equal(
      problems(daily, template).template,
      'Knowledge か Schema の .md ファイルを vault からの相対パスで指定してください。',
      template,
    );
  assert.equal(
    problems(daily, 'contents/tmpl.md').template,
    'Contents は使えません。Knowledge か Schema の .md ファイルを指定してください。',
  );
  assert.equal(problems(daily, '.irori/templates/daily.md').template, undefined);
  // The vault's own names for its layers, as its settings show them.
  const named = { ...space, labels: { Knowledge_Base: 'Wiki', contents: 'Sources' } };
  assert.deepEqual(
    noteFieldProblems(named, {
      schemaVersion: 1,
      newNoteDirectory: '../outside',
      daily: { path: daily, template: 'contents/tmpl.md' },
    }),
    {
      directory: 'Wiki の中の場所を vault からの相対パスで指定してください。',
      template: 'Sources は使えません。Wiki か Schema の .md ファイルを指定してください。',
    },
  );
});

test("Declared locations stay inside this KB's knowledge layer, and a template must be a real file of this KB", async (t) => {
  const { files, id, root, base, declare } = await fixture(t);
  for (const declaration of [
    { schemaVersion: 1, newNoteDirectory: 'contents/drive' },
    { schemaVersion: 1, newNoteDirectory: '.agents' },
    { schemaVersion: 1, daily: { path: 'schema/{{date}}.md' } },
    { schemaVersion: 1, daily: { path: 'contents/{{date}}.md' } },
  ]) {
    await declare(declaration);
    await assert.rejects(readNotesDeclaration(files, id), /Knowledge の中の場所/);
  }
  await mkdir(path.join(root, 'contents'));
  await writeFile(path.join(root, 'contents/daily.md'), '# x\n');
  await declare({
    schemaVersion: 1,
    daily: { path: 'Knowledge_Base/{{date}}.md', template: 'contents/daily.md' },
  });
  await assert.rejects(openDailyNote(files, id), /Contents は使えません/);
  const outside = path.join(base, 'outside.md');
  await writeFile(outside, '# outside\n');
  await symlink(outside, path.join(root, 'linked.md'));
  await declare({
    schemaVersion: 1,
    daily: { path: 'Knowledge_Base/{{date}}.md', template: 'linked.md' },
  });
  await assert.rejects(openDailyNote(files, id), /alias/);
  await declare({
    schemaVersion: 1,
    daily: { path: 'Knowledge_Base/{{date}}.md', template: 'missing.md' },
  });
  await assert.rejects(openDailyNote(files, id), { code: 'ENOENT' });
  await declare({ schemaVersion: 1 });
  await assert.rejects(openDailyNote(files, id), /宣言/);
});
