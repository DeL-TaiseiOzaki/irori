import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { packAgentFiles, restoreAgentFiles, storedAgentFiles } from '../src/host/environment-agent';
import { iroriAgentSkills, yourAiStarter } from '../prompts';
import { addRoutine, routineHere } from '../src/host/environment-routines';
import { fullDisk } from './fixtures/full-disk';

test('credential files stay on this device when the irori agent’s folder is saved', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'irori agent files '));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'AGENTS.md'), '# irori agent\n');
  await writeFile(path.join(root, '.env'), 'TOKEN=secret\n');
  await writeFile(path.join(root, '.env.local'), 'TOKEN=secret\n');
  await writeFile(path.join(root, '.env.example'), 'TOKEN=\n');
  await mkdir(path.join(root, 'keys'));
  await writeFile(path.join(root, 'keys', 'deploy.pem'), 'key\n');
  const { files, left } = await packAgentFiles(root);
  assert.deepEqual(
    files.map((file) => file.path),
    ['.env.example', 'AGENTS.md'],
  );
  assert.deepEqual(left, ['.env', '.env.local', 'keys/deploy.pem']);
});

test('a saved environment never restores into a Git folder', () => {
  const saved = (rel: string) =>
    storedAgentFiles.safeParse({
      schemaVersion: 1,
      savedAt: new Date().toISOString(),
      files: [{ path: rel, text: 'x' }],
    }).success;
  assert.equal(saved('notes/plan.md'), true);
  assert.equal(saved('.git/hooks/pre-commit'), false);
  assert.equal(saved('vault/.GIT/config'), false);
});

test('a restore of the irori agent’s files the disk cannot finish leaves its folder as it was, and the next one brings them all', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori agent restore '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const starter = { 'AGENTS.md': yourAiStarter['AGENTS.md'] };
  const skill = '.agents/skills/irori-setup/SKILL.md';
  const setUp = { ...starter, [skill]: iroriAgentSkills['irori-setup'], 'notes.md': 'Mine\n' };
  const saved = {
    '.claude/rules/a.md': 'Rule a\n',
    '.claude/rules/b.md': 'Rule b\n',
    [skill]: 'The skill as it was edited\n',
    'AGENTS.md': '# Mine\n',
  };
  const contents = async (root: string) => {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const found: Record<string, string> = {};
    for (const entry of entries.filter((entry) => entry.isFile())) {
      const file = path.join(entry.parentPath, entry.name);
      found[path.relative(root, file).split(path.sep).join('/')] = await readFile(file, 'utf8');
    }
    return found;
  };
  for (const [what, before] of [
    ['absent', undefined],
    ['set up', setUp],
  ] as const)
    for (const at of ['.claude/rules/b.md', 'AGENTS.md']) {
      const says = `${what}, ${at}`;
      const root = path.join(base, says.replaceAll('/', ' '));
      for (const [file, text] of Object.entries(before ?? {})) {
        await mkdir(path.dirname(path.join(root, file)), { recursive: true });
        await writeFile(path.join(root, file), text);
      }
      const restore = () =>
        restoreAgentFiles(
          root,
          Object.entries(saved).map(([path, text]) => ({ path, text })),
        );
      const place = path.join(root, at);
      // A file that is written over is written beside itself first.
      const room = fullDisk(
        t,
        (file) =>
          file === place ||
          (path.dirname(file) === path.dirname(place) && /\.tmp$/.test(file) && existsSync(place)),
      );
      await assert.rejects(restore(), { code: 'ENOSPC' }, says);
      room();
      if (before) assert.deepEqual(await contents(root), before, says);
      else assert.equal(existsSync(root), false, says);
      assert.deepEqual((await restore()).kept, [], says);
      assert.deepEqual(await contents(root), { ...before, ...saved }, says);
    }
});

test('a saved routine the disk cannot finish is not here, so the next restore adds it', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'irori routine restore '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = [
    { path: 'lib/fetch.js', text: 'console.log("fetch")\n' },
    { path: 'routine.yaml', text: 'name: Mail\nsteps:\n  - run: lib/fetch.js\n' },
  ];
  const routine = { folder: 'Mail', name: 'Mail', files };
  const room = fullDisk(t, (file) => path.basename(file) === 'routine.yaml');
  await assert.rejects(addRoutine(root, routine), { code: 'ENOSPC' });
  room();
  assert.equal(await routineHere(root, 'Mail'), false);
  await addRoutine(root, routine);
  for (const { path: file, text } of files)
    assert.equal(await readFile(path.join(root, 'routines/Mail', file), 'utf8'), text);
});
