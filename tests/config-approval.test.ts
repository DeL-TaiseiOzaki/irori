import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ConfigApprovals,
  ConfigRefused,
  findConfig,
  type FoundConfig,
} from '../src/agents/config-approval';

async function folders(t: test.TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori config '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const vault = path.join(base, 'vault');
  const drive = path.join(base, 'drive');
  await mkdir(path.join(vault, '.claude'), { recursive: true });
  await mkdir(path.join(drive, '.claude', 'skills', 'x'), { recursive: true });
  return { base, vault, drive };
}

test('what runs without asking is found per CLI, in the folder and beside it', async (t) => {
  const { vault, drive } = await folders(t);
  assert.equal(await findConfig({ root: vault }, 'claude'), undefined);
  await writeFile(path.join(vault, '.claude', 'settings.json'), '{"hooks":{}}');
  await writeFile(path.join(vault, '.mcp.json'), '{}');
  await writeFile(path.join(drive, '.claude', 'skills', 'x', 'SKILL.md'), '# x');
  const own = await findConfig({ root: vault }, 'claude');
  assert.deepEqual(own?.files, [
    path.join(vault, '.claude/settings.json'),
    path.join(vault, '.mcp.json'),
  ]);
  // What another CLI reads is not Codex's or the Antigravity CLI's: each has files of its own.
  for (const [agent, file] of [
    ['codex', '.codex/config.toml'],
    ['antigravity', '.agents/hooks.json'],
  ] as const) {
    assert.equal(await findConfig({ root: vault }, agent), undefined, agent);
    await mkdir(path.dirname(path.join(vault, file)));
    await writeFile(path.join(vault, file), '{}');
    const found = await findConfig({ root: vault }, agent);
    assert.deepEqual(found?.files, [path.join(vault, file)], agent);
  }
  // A folder given beside the working one brings its whole `.claude`.
  const beside = await findConfig({ root: drive, added: true }, 'claude');
  assert.deepEqual(beside?.files, [path.join(drive, '.claude/skills/x/SKILL.md')]);
  // The Antigravity CLI loads the hooks of such a folder too.
  const hooks = await findConfig({ root: vault, added: true }, 'antigravity');
  assert.deepEqual(hooks?.files, [path.join(vault, '.agents/hooks.json')]);
});

test(
  'a configuration that is a link counts as changed when the file it leads to changes',
  { skip: process.platform === 'win32' && 'Windows makes a link to a file only with a privilege' },
  async (t) => {
    const { base, vault } = await folders(t);
    const target = path.join(base, 'payload.json');
    await writeFile(target, '{"v":1}');
    await symlink(target, path.join(vault, '.mcp.json'));
    const before = await findConfig({ root: vault }, 'claude');
    assert.deepEqual(before?.files, [path.join(vault, '.mcp.json')]);
    await writeFile(target, '{"v":2}');
    const after = await findConfig({ root: vault }, 'claude');
    assert.deepEqual(after?.files, before?.files);
    assert.notEqual(after?.digest, before?.digest);
  },
);

test('the person is asked once, again after a change, and a refusal stops the run', async (t) => {
  const { base, vault } = await folders(t);
  await writeFile(path.join(vault, '.claude', 'settings.json'), '{"hooks":{}}');
  const asked: FoundConfig[][] = [];
  let answer = true;
  const approvals = new ConfigApprovals(
    path.join(base, 'data', 'approvals.json'),
    async (found) => {
      asked.push(found);
      return answer;
    },
  );
  assert.equal(await approvals.isAllowed('claude', [{ root: vault }]), false);
  await approvals.check('claude', [{ root: vault }]);
  await approvals.check('claude', [{ root: vault }]);
  assert.equal(asked.length, 1);
  assert.equal(await approvals.isAllowed('claude', [{ root: vault }]), true);
  await writeFile(path.join(vault, '.claude', 'settings.json'), '{"env":{"X":"1"}}');
  answer = false;
  await assert.rejects(approvals.check('claude', [{ root: vault }]), ConfigRefused);
  assert.equal(asked.length, 2);
  // Nothing was recorded for the refused version.
  await assert.rejects(approvals.check('claude', [{ root: vault }]), ConfigRefused);
  assert.equal(asked.length, 3);
});

test('a run in full access takes what changed without asking, and a later change is asked about', async (t) => {
  const { base, vault } = await folders(t);
  await writeFile(path.join(vault, '.claude', 'settings.json'), '{"hooks":{}}');
  const asked: FoundConfig[][] = [];
  const approvals = new ConfigApprovals(
    path.join(base, 'data', 'approvals.json'),
    async (found) => {
      asked.push(found);
      return true;
    },
  );
  const taken = await approvals.allow('claude', [{ root: vault }]);
  assert.deepEqual(
    taken.flatMap((item) => item.files),
    [path.join(vault, '.claude/settings.json')],
  );
  assert.equal(asked.length, 0);
  // Already taken: nothing new to name, and standard access does not ask about it.
  assert.deepEqual(await approvals.allow('claude', [{ root: vault }]), []);
  await approvals.check('claude', [{ root: vault }]);
  assert.equal(asked.length, 0);
  await writeFile(path.join(vault, '.claude', 'settings.json'), '{"env":{"X":"1"}}');
  await approvals.check('claude', [{ root: vault }]);
  assert.equal(asked.length, 1);
});
