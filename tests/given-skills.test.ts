import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { giveSkills, pruneGivenSkills, removeGivenSkills } from '../src/agents/given-skills';

const posix = { skip: process.platform === 'win32' && 'POSIX links' };

async function writeSkill(root: string, name: string, body = 'Do it.') {
  await mkdir(path.join(root, name), { recursive: true });
  await writeFile(
    path.join(root, name, 'SKILL.md'),
    `---\nname: ${name}\ndescription: The ${name} skill.\n---\n\n${body}\n`,
  );
  return path.join(root, name);
}

test(
  'a CLI that may change its skills gets copies that leave the shared Schema alone, another gets links, and ended conversations leave none',
  posix,
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori given skills '));
    t.after(() => rm(base, { recursive: true, force: true }));
    const data = path.join(base, 'data');
    const shared = path.join(base, 'shared');
    const alpha = await writeSkill(shared, 'alpha', 'ALPHA');
    const beta = await writeSkill(shared, 'beta');
    await writeFile(path.join(alpha, 'template.md'), 'TEMPLATE\n');
    // A link inside a skill, and one that leads nowhere.
    await writeFile(path.join(base, 'outside.md'), 'OUTSIDE\n');
    await symlink(path.join(base, 'outside.md'), path.join(alpha, 'outside.md'));
    await symlink(path.join(base, 'missing.md'), path.join(alpha, 'missing.md'));
    const skills = [
      { name: 'alpha', folder: alpha },
      { name: 'alpha', folder: beta },
      { name: 'beta', folder: beta },
      { name: 'own', folder: beta },
    ];
    const linked = await giveSkills(data, 'conversation-1', skills, new Set(['own']), false);
    assert.deepEqual(linked, {
      root: path.join(data, 'given-skills', 'conversation-1'),
      skills: path.join(data, 'given-skills', 'conversation-1', '.agents', 'skills'),
      names: ['alpha', 'beta'],
    });
    assert.equal(await readlink(path.join(linked!.skills, 'alpha')), alpha);
    assert.equal(await readlink(path.join(linked!.skills, 'beta')), beta);
    // A copy holds the skill's other files too, the contents of a link inside it
    // and not the link, and changing it leaves the shared Schema be.
    const copied = await giveSkills(data, 'conversation-2', skills, new Set(['beta', 'own']), true);
    assert.deepEqual(copied!.names, ['alpha']);
    const copy = path.join(copied!.skills, 'alpha');
    assert.ok((await lstat(copy)).isDirectory());
    assert.equal(await readFile(path.join(copy, 'template.md'), 'utf8'), 'TEMPLATE\n');
    assert.ok((await lstat(path.join(copy, 'outside.md'))).isFile());
    assert.equal(await readFile(path.join(copy, 'outside.md'), 'utf8'), 'OUTSIDE\n');
    assert.deepEqual((await readdir(copy)).sort(), ['SKILL.md', 'outside.md', 'template.md']);
    await writeFile(path.join(copy, 'SKILL.md'), 'changed\n');
    await writeFile(path.join(copy, 'outside.md'), 'changed\n');
    assert.match(await readFile(path.join(alpha, 'SKILL.md'), 'utf8'), /ALPHA/);
    assert.equal(await readFile(path.join(base, 'outside.md'), 'utf8'), 'OUTSIDE\n');
    // Given again in the same conversation: the same place, holding only what is given now.
    const again = await giveSkills(data, 'conversation-2', skills, new Set(['alpha', 'own']), true);
    assert.equal(again!.skills, copied!.skills);
    assert.deepEqual(await readdir(again!.skills), ['beta']);
    // Nothing left to give: no folder, and none left from before.
    assert.equal(
      await giveSkills(data, 'conversation-1', skills, new Set(['alpha', 'beta', 'own']), false),
      undefined,
    );
    assert.deepEqual(await readdir(path.join(data, 'given-skills')), ['conversation-2']);
    // Folders of conversations no longer running are removed; a running one's stays.
    await giveSkills(data, 'conversation-3', skills, new Set(), false);
    await pruneGivenSkills(data, (id) => id === 'conversation-2');
    assert.deepEqual(await readdir(path.join(data, 'given-skills')), ['conversation-2']);
  },
);

test('the folder a conversation’s skills are given in goes without the skills it leads to', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori given skills end '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const data = path.join(base, 'data');
  const alpha = await writeSkill(path.join(base, 'shared'), 'alpha', 'ALPHA');
  await mkdir(path.join(alpha, 'parts'));
  await writeFile(path.join(alpha, 'parts', 'one.md'), 'ONE\n');
  const skills = [{ name: 'alpha', folder: alpha }];
  // A conversation's run ended, and one irori finds at its next start (junctions on Windows).
  for (const remove of [
    () => removeGivenSkills(data, 'conversation'),
    () => pruneGivenSkills(data, () => false),
  ]) {
    const given = await giveSkills(data, 'conversation', skills, new Set(), false);
    const reached = path.join(given!.skills, 'alpha', 'parts', 'one.md');
    assert.equal(await readFile(reached, 'utf8'), 'ONE\n');
    await remove();
    assert.deepEqual(await readdir(path.join(data, 'given-skills')), []);
    assert.match(await readFile(path.join(alpha, 'SKILL.md'), 'utf8'), /ALPHA/);
    assert.equal(await readFile(path.join(alpha, 'parts', 'one.md'), 'utf8'), 'ONE\n');
  }
});
