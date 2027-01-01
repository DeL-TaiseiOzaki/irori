import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SearchService } from '../src/host/search';
import { BundleService } from '../src/host/bundle';
import type { Space } from '../src/domain/types';

const okf = '---\nokf_version: "0.2"\n---\n';
const declaration = JSON.stringify({
  schemaVersion: 1,
  types: { concept: { heading: '# Concepts' } },
});

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

test('checks of a vault share one walk of its pages, an update walks them again, and neither holds up another vault', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-host-graph-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const page = (title: string) => `---\ntype: concept\ntitle: ${title}\n---\nBody`;
  const spaces: Space[] = [];
  for (const name of ['First', 'Second']) {
    const root = path.join(base, name);
    await mkdir(path.join(root, 'Knowledge_Base/wiki'), { recursive: true });
    await writeFile(path.join(root, 'Knowledge_Base/wiki/note.md'), page('OriginalTitle'));
    await writeFile(path.join(root, 'Knowledge_Base/index.md'), okf);
    await mkdir(path.join(root, '.property'));
    await writeFile(path.join(root, '.property/property.json'), declaration);
    spaces.push(await files.register(root, name, 'personal'));
  }
  const [first, second] = spaces;
  const wiki = path.join(base, 'First', 'Knowledge_Base/wiki');
  // The first walk of the first vault has read its pages and does not end yet.
  const search = new SearchService(files);
  const walk = search.walk.bind(search);
  const walked = gate(),
    resume = gate();
  t.after(resume.release);
  let walks = 0;
  let fail = false;
  search.walk = async (...args) => {
    if (args[0] !== first.scopeId) return walk(...args);
    const held = ++walks === 1;
    if (fail) throw Error('Temporary walk failure');
    const result = await walk(...args);
    if (held) {
      walked.release();
      await resume.wait;
    }
    return result;
  };
  const bundle = new BundleService(files, search);
  const pages = async (id: string) => (await bundle.ontology(id)).report!.pages;
  const checks = [pages(first.scopeId)];
  await walked.wait;
  checks.push(...Array.from({ length: 20 }, () => pages(first.scopeId)));
  await writeFile(path.join(wiki, 'note.md'), page('UpdatedTitleWithMoreText'));
  const updating = bundle.update(first.scopeId);
  // The second vault is checked and updated meanwhile; by the end of an update of its own,
  // the first vault's waits for the walk that is held.
  assert.equal(await pages(second.scopeId), 1);
  const indexes = ['Knowledge_Base/index.md', 'Knowledge_Base/wiki/index.md'];
  assert.deepEqual((await bundle.update(second.scopeId)).written, indexes);
  assert.equal(walks, 1);
  resume.release();
  assert.deepEqual(
    await Promise.all(checks),
    checks.map(() => 1),
  );
  // What was edited after that walk read it is in the indexes: the update read the pages itself.
  assert.deepEqual((await updating).written, indexes);
  assert.equal(walks, 2);
  const index = await readFile(path.join(wiki, 'index.md'), 'utf8');
  assert.match(index, /UpdatedTitleWithMoreText/);
  assert.doesNotMatch(index, /OriginalTitle/);
  const current = async () => (await bundle.ontology(first.scopeId)).indexes;
  assert.deepEqual(await current(), { folders: 2, added: 0, changed: 0 });
  assert.equal(walks, 3);
  // A walk that fails is not the answer of the next check.
  fail = true;
  await assert.rejects(bundle.ontology(first.scopeId), /Temporary walk failure/);
  fail = false;
  assert.deepEqual(await current(), { folders: 2, added: 0, changed: 0 });
});
