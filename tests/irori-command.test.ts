import './fixtures/own-git-config';
import type { Ontology } from '../src/domain/ontology';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { githubRepositoryURL, parseIroriCommand } from '../src/domain/irori-command';
import { iroriBridge } from '../src/agents/irori-bridge';
import { vaultCommandPreamble, iroriAgentSkills, iroriCommandPreamble } from '../prompts';
import { parseSkill } from '../src/host/skills';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { YourAiService } from '../src/host/you';
import { AgentSetup } from '../src/host/agent-setup';
import { addNoteComment, resolveNoteComment } from '../src/host/comments';
import { AgentService } from '../src/agents/service';
import { CloudService } from '../src/cloud/service';
import { RepositoryGit } from '../src/cloud/repositories';
import { WorkFolders } from '../src/host/work-folders';
import { GitService } from '../src/git/service';
import { GitProcess } from '../src/git/process';
import type { AgentEvent, WorkspaceProfile } from '../src/domain/types';

const posixOnly = {
  skip: process.platform === 'win32' && 'POSIX launcher and executable fixtures',
  timeout: 60000,
};

async function temp(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori command 日本語 '));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

test('the command reads its forms, options and owner/name shorthand', () => {
  assert.deepEqual(parseIroriCommand([]), { kind: 'help' });
  assert.deepEqual(parseIroriCommand(['--help']), { kind: 'help' });
  assert.deepEqual(parseIroriCommand(['list']), { kind: 'list' });
  assert.deepEqual(parseIroriCommand(['routines']), { kind: 'routines' });
  assert.throws(() => parseIroriCommand(['routines', 'x']), /"irori routines" takes no arguments/);
  assert.deepEqual(parseIroriCommand(['run', 'Daily mail']), {
    kind: 'run',
    routine: 'Daily mail',
  });
  assert.deepEqual(parseIroriCommand(['run', 'post', '--vault=Product']), {
    kind: 'run',
    routine: 'post',
    vault: 'Product',
  });
  assert.throws(() => parseIroriCommand(['run']), /"irori run" takes one routine/);
  assert.deepEqual(parseIroriCommand(['clone', 'octo/notes', '--name', 'Notes', '--folder=n']), {
    kind: 'clone',
    url: 'https://github.com/octo/notes.git',
    name: 'Notes',
    folder: 'n',
  });
  assert.deepEqual(parseIroriCommand(['clone', 'octo/notes', '--branch', 'drafts/2026']), {
    kind: 'clone',
    url: 'https://github.com/octo/notes.git',
    branch: 'drafts/2026',
  });
  assert.throws(
    () => parseIroriCommand(['clone', 'octo/notes', '--branch=main..dev']),
    /--branch is not a branch name/,
  );
  assert.equal(githubRepositoryURL('octo/kb.git'), 'https://github.com/octo/kb.git');
  assert.equal(
    githubRepositoryURL('git@github.com:octo/kb.git'),
    'git@github.com:octo/kb.git',
    'a URL is passed on as written',
  );
  // As a browser's address bar or `git clone` has it, without the scheme or the user.
  for (const [written, url] of [
    ['github.com/octo/kb', 'https://github.com/octo/kb.git'],
    ['github.com/octo/kb.git', 'https://github.com/octo/kb.git'],
    ['www.GitHub.com/octo/kb/', 'https://github.com/octo/kb.git'],
    ['github.com:octo/kb.git', 'git@github.com:octo/kb.git'],
  ])
    assert.equal(githubRepositoryURL(written), url);
  // Nothing else becomes an address: no other host, option, query or deeper path.
  for (const other of [
    'github.com/octo',
    'gitlab.com/octo/kb',
    '-oProxyCommand=x/kb',
    '--upload-pack=x',
    'github.com/octo/kb/tree/main',
    'github.com/octo/kb?x=1',
    'github.com/-octo/kb',
    'octo/kb kb',
    'evil.example/github.com/octo/kb',
  ])
    assert.equal(githubRepositoryURL(other), other);
  assert.deepEqual(parseIroriCommand(['create', 'Thesis', '--category', 'team']), {
    kind: 'create',
    folder: 'Thesis',
    category: 'team',
  });
  assert.deepEqual(parseIroriCommand(['connect', 'Notes', '~/Drive', '--read-only']), {
    kind: 'connect',
    vault: 'Notes',
    folder: '~/Drive',
    readOnly: true,
  });
  assert.throws(() => parseIroriCommand(['delete', 'x']), /Unknown command "delete"/);
  assert.deepEqual(parseIroriCommand(['remove', 'Notes', '--trash']), {
    kind: 'remove',
    vault: 'Notes',
    trash: true,
  });
  assert.deepEqual(parseIroriCommand(['disconnect', 'Notes', 'drive']), {
    kind: 'disconnect',
    vault: 'Notes',
    name: 'drive',
  });
  assert.deepEqual(
    parseIroriCommand(['set', 'Notes', '--category', '研究室', '--knowledge-label', '知識']),
    { kind: 'set', vault: 'Notes', category: '研究室', labels: { Knowledge_Base: '知識' } },
  );
  assert.throws(() => parseIroriCommand(['set', 'Notes']), /needs --name, --category/);
  assert.throws(
    () => parseIroriCommand(['set', 'Notes', '--contents-label', 'x'.repeat(41)]),
    /--contents-label is one line/,
  );
  assert.deepEqual(parseIroriCommand(['layer', 'Notes', 'contents', 'attachments', '--also']), {
    kind: 'layer',
    vault: 'Notes',
    layer: 'contents',
    folder: 'attachments',
    also: true,
  });
  assert.equal(
    (parseIroriCommand(['layer', 'Notes', 'knowledge', 'wiki']) as { layer: string }).layer,
    'Knowledge_Base',
  );
  assert.throws(
    () => parseIroriCommand(['layer', 'Notes', 'schema', 'x']),
    /knowledge or contents/,
  );
  assert.throws(
    () => parseIroriCommand(['layer', 'Notes', 'toString', 'x']),
    /knowledge or contents/,
  );
  assert.throws(
    () => parseIroriCommand(['layer', 'Notes', 'knowledge', 'x', '--also']),
    /contents only/,
  );
  assert.throws(() => parseIroriCommand(['layer', 'Notes', 'x']), /a vault, knowledge or contents/);
  assert.deepEqual(parseIroriCommand(['workspace', 'Lab', 'Notes', 'Thesis']), {
    kind: 'workspace',
    name: 'Lab',
    vaults: ['Notes', 'Thesis'],
    leave: false,
  });
  assert.throws(() => parseIroriCommand(['workspace']), /a workspace name/);
  assert.deepEqual(parseIroriCommand(['move', 'a.md', 'wiki/']), {
    kind: 'move',
    note: 'a.md',
    destination: 'wiki/',
  });
  assert.deepEqual(parseIroriCommand(['trash', 'a.md']), { kind: 'trash', note: 'a.md' });
  assert.deepEqual(
    parseIroriCommand(['comment', 'a.md', ' Check this ', '--quote', 'x', '--line', '3']),
    {
      kind: 'comment',
      file: 'a.md',
      body: 'Check this',
      quote: 'x',
      line: 3,
    },
  );
  assert.throws(
    () => parseIroriCommand(['comment', 'a.md', 'x', '--line', '3']),
    /goes with --quote/,
  );
  assert.throws(() => parseIroriCommand(['comment', 'a.md', ' ']), /1 to 4000 characters/);
  assert.deepEqual(parseIroriCommand(['resolve', 'a.md', 'abc']), {
    kind: 'resolve',
    file: 'a.md',
    id: 'abc',
  });
  assert.deepEqual(parseIroriCommand(['index']), { kind: 'index' });
  assert.deepEqual(parseIroriCommand(['index', 'Notes']), { kind: 'index', vault: 'Notes' });
  assert.throws(() => parseIroriCommand(['index', 'a', 'b']), /at most one vault/);
  assert.deepEqual(parseIroriCommand(['check']), { kind: 'check' });
  assert.deepEqual(parseIroriCommand(['check', 'Notes']), { kind: 'check', vault: 'Notes' });
  assert.throws(() => parseIroriCommand(['check', 'a', 'b']), /at most one vault/);
  assert.deepEqual(parseIroriCommand(['set', '.', '--color', 'ai', '--icon', 'flask']), {
    kind: 'set',
    vault: '.',
    look: { color: 'ai', icon: { kind: 'glyph', glyph: 'flask' } },
  });
  assert.deepEqual((parseIroriCommand(['set', '.', '--icon', '🔥']) as { look: unknown }).look, {
    icon: { kind: 'text', text: '🔥' },
  });
  assert.throws(() => parseIroriCommand(['set', '.', '--color', 'pink']), /--color is one of/);
  assert.throws(() => parseIroriCommand(['set', '.', '--icon', 'abc']), /--icon is one of/);
  assert.throws(() => parseIroriCommand(['add', 'a', '--parent', 'b']), /has no --parent/);
  assert.throws(() => parseIroriCommand(['clone', 'octo/a', '--name']), /--name needs a value/);
  assert.throws(
    () => parseIroriCommand(['clone', 'octo/a', '--name', '--folder', 'x']),
    /needs a value/,
  );
  assert.throws(() => parseIroriCommand(['add', 'a', 'b']), /takes one folder/);
  assert.throws(() => parseIroriCommand(['connect', 'a']), /a vault and a folder/);
  assert.throws(() => parseIroriCommand(['connect', 'a', 'b', '--read-only=yes']), /no value/);
  // A GitHub URL connects a repository, read-only unless --editable (ADR 046).
  const repo = 'https://github.com/octo/app.git';
  assert.deepEqual(
    parseIroriCommand(['connect', 'Notes', repo, '--into', '~/Code', '--branch', 'dev']),
    {
      kind: 'connect',
      vault: 'Notes',
      folder: repo,
      readOnly: true,
      repository: { into: '~/Code', branch: 'dev' },
    },
  );
  assert.deepEqual(
    parseIroriCommand(['connect', 'Notes', repo, '--existing', '~/app', '--editable']),
    {
      kind: 'connect',
      vault: 'Notes',
      folder: repo,
      readOnly: false,
      repository: { existing: '~/app' },
    },
  );
  assert.throws(() => parseIroriCommand(['connect', 'a', '~/Drive', '--into', 'x']), /--into/);
  assert.throws(() => parseIroriCommand(['connect', 'a', repo, '--read-only']), /--editable/);
  assert.throws(
    () => parseIroriCommand(['connect', 'a', repo, '--into', 'x', '--existing', 'y']),
    /not both/,
  );
  assert.throws(
    () => parseIroriCommand(['connect', 'a', repo, '--into', 'x', '--branch', '-x']),
    /not a branch name/,
  );
  // A preset's name in either language is the preset; any other name is the KB's own.
  assert.deepEqual(parseIroriCommand(['add', 'a', '--category', 'チーム']), {
    kind: 'add',
    folder: 'a',
    category: 'team',
  });
  assert.deepEqual(parseIroriCommand(['add', 'a', '--category', ' 研究室  ']), {
    kind: 'add',
    folder: 'a',
    category: '研究室',
  });
  assert.throws(
    () => parseIroriCommand(['add', 'a', '--category', 'x'.repeat(41)]),
    /at most 40 characters/,
  );
  assert.throws(() => parseIroriCommand(['add', 'a', '--name', 'x', '--name', 'y']), /twice/);
  assert.throws(() => parseIroriCommand('list'), /could not be read/);
  assert.throws(() => parseIroriCommand(['list', 'x'.repeat(5000)]), /could not be read/);
});

test('every standard skill is a valid package whose name is its folder', () => {
  assert.deepEqual(Object.keys(iroriAgentSkills).sort(), [
    'add-vaults',
    'connect-folder',
    'irori-guide',
    'irori-setup',
    'move-to-irori',
    'new-vault',
    'write-routine',
  ]);
  for (const [name, text] of Object.entries(iroriAgentSkills)) {
    const skill = parseSkill(name, text);
    assert.equal(skill.name, name);
    assert.ok(skill.description.length > 20 && skill.description.length <= 400);
    assert.match(skill.instructions, /irori (clone|create|add|connect|list|routines)/);
  }
  assert.match(iroriCommandPreamble, /`irori help`/);
  assert.match(iroriCommandPreamble, /`irori routines`/);
  // Every form the command takes is in the guide, so the agent knows what it can do.
  for (const form of [
    'add',
    'clone',
    'create',
    'connect',
    'disconnect',
    'set',
    'layer',
    'workspace',
    'remove',
  ])
    assert.match(iroriAgentSkills['irori-guide'], new RegExp(`irori ${form}\\b`), form);
  assert.match(iroriAgentSkills['irori-setup'], /move-to-irori/);
});

test('a new irori agent folder has the standard skills; an older one gets the missing ones only when asked', async (t) => {
  const base = await temp(t);
  const you = new YourAiService(path.join(base, 'device'), base);
  const created = await you.create();
  assert.deepEqual(created.missingSkills, []);
  const agents = await readFile(path.join(created.root, 'AGENTS.md'), 'utf8');
  assert.match(agents, /`irori` command/);
  const setupSkill = path.join(created.root, '.agents/skills/irori-setup/SKILL.md');
  assert.equal(await readFile(setupSkill, 'utf8'), iroriAgentSkills['irori-setup']);
  // The person edits one and deletes another: the edit stays, the deleted one is listed.
  await writeFile(setupSkill, 'edited');
  await rm(path.join(created.root, '.agents/skills/new-vault'), { recursive: true });
  const before = await you.status();
  assert.deepEqual(before.missingSkills, ['new-vault']);
  const after = await you.addStandardSkills();
  assert.deepEqual(after.missingSkills, []);
  assert.equal(await readFile(setupSkill, 'utf8'), 'edited');
  // A link in place of the skills folder is not followed out of the folder.
  const other = new YourAiService(path.join(base, 'other-device'), path.join(base, 'other'));
  const ready = await other.create();
  await rm(path.join(ready.root, '.agents'), { recursive: true });
  const outside = path.join(base, 'outside');
  await mkdir(outside);
  await symlink(outside, path.join(ready.root, '.agents'));
  await assert.rejects(other.addStandardSkills(), /is not a folder inside/);
  await assert.rejects(lstat(path.join(outside, 'skills')));
  // A folder not set up has nothing to add to.
  const fresh = new YourAiService(path.join(base, 'fresh-device'), path.join(base, 'fresh'));
  await assert.rejects(
    fresh.addStandardSkills(),
    /irori agent を用意してください|Set up the irori agent first/,
  );
});

/** A device with a bare repository that `https://github.com/octo/kb.git` clones from. */
async function device(t: TestContext) {
  // Removed last, after the connections that link into it are closed.
  const base = await mkdtemp(path.join(tmpdir(), 'irori command 日本語 '));
  const remote = path.join(base, 'remote.git');
  const seed = path.join(base, 'seed');
  const global = path.join(base, 'gitconfig');
  await writeFile(
    global,
    `[user]\n\tname = Git fixture\n\temail = fixture@example.invalid\n[commit]\n\tgpgsign = false\n` +
      `[init]\n\tdefaultBranch = main\n` +
      `[url "${remote}"]\n\tinsteadOf = https://github.com/octo/kb.git\n`,
  );
  const previous = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = global;
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previous;
  });
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd });
  await mkdir(seed);
  git(seed, 'init', '-q');
  await writeFile(path.join(seed, 'README.md'), '# KB\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-qm', 'seed');
  git(base, 'clone', '-q', '--bare', seed, remote);
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const cloud = new CloudService(files, async () => {});
  files.cloud = cloud;
  // Git refuses everything else while a run is in progress, as the host's gate does.
  const service = new GitService(
    files,
    () => false,
    undefined,
    new GitProcess('git', async () => undefined),
  );
  const workspaces = new WorkspaceService(files);
  const announced: { workspace?: WorkspaceProfile; scopeId?: string }[] = [];
  const parent = path.join(base, 'home', 'irori');
  const deps: ConstructorParameters<typeof AgentSetup>[0] = {
    files,
    git: service,
    workspaces,
    cloud,
    work: new WorkFolders(files),
    defaultParent: async () => parent,
    announce: (change) => announced.push(change),
    home: path.join(base, 'home'),
  };
  const setup = new AgentSetup(deps);
  t.after(async () => {
    await cloud.close();
    await service.close();
    await rm(base, { recursive: true, force: true });
  });
  return { base, files, workspaces, setup, deps, announced, parent };
}

test('clone, create and add register vaults and join the request’s workspace, while runs go on', async (t) => {
  const { base, files, workspaces, setup, announced, parent } = await device(t);
  const work = await workspaces.save('Work', []);
  const context = { workspaceId: work.id };
  const cloned = await setup.run(['clone', 'octo/kb', '--name', 'Team KB'], base, context);
  assert.match(cloned, /^Registered the vault "Team KB" at .*\(GitHub octo\/kb\)\./);
  assert.match(cloned, /Added it to this workspace/);
  const kb = files.list().find((space) => space.name === 'Team KB')!;
  assert.equal(kb.root, path.join(parent, 'kb'));
  assert.equal(await readFile(path.join(kb.root, 'README.md'), 'utf8'), '# KB\n');
  assert.deepEqual((await workspaces.list())[0].scopeIds, [kb.scopeId]);
  assert.deepEqual(announced.at(-1)?.workspace?.scopeIds, [kb.scopeId]);
  // The same repository again: no second clone; it is in the workspace already.
  const again = await setup.run(['clone', 'https://github.com/octo/kb.git'], base, context);
  assert.match(again, /^Already a vault "Team KB"/);
  assert.match(again, /already in this workspace/);
  // From another workspace it joins that one.
  const thesis = await workspaces.save('Thesis', []);
  assert.match(
    await setup.run(['clone', 'octo/kb'], base, { workspaceId: thesis.id }),
    /Added it to this workspace/,
  );
  const scratch = path.join(base, '.irori-sessions', 'one');
  await mkdir(scratch, { recursive: true });
  await assert.rejects(
    setup.run(['create', 'Expires', '--parent', 'drafts'], scratch, context),
    /session work folder expires/,
  );
  await assert.rejects(setup.run(['add', '.'], scratch, context), /session work folder expires/);
  // A new vault, relative to the agent's working folder, with its first commit.
  const created = await setup.run(['create', 'Notes', '--parent', 'mine'], base, context);
  assert.match(created, /^Registered the vault "Notes" at /);
  const notes = files.list().find((space) => space.name === 'Notes')!;
  assert.equal(notes.root, path.join(base, 'mine', 'Notes'));
  await assert.rejects(
    setup.run(['connect', 'Notes', '.'], scratch, context),
    /session work folder expires/,
  );
  assert.match(
    execFileSync('git', ['log', '--format=%s'], { cwd: notes.root, encoding: 'utf8' }),
    /Notes/,
  );
  // A folder already here, with ~ for the home folder; adding it twice only joins.
  const plain = path.join(base, 'home', 'Plain');
  await mkdir(plain, { recursive: true });
  assert.match(await setup.run(['add', '~/Plain'], base), /^Registered the vault "Plain"/);
  assert.match(await setup.run(['add', '~/Plain'], base), /joined none/);
  assert.match(
    await setup.run(['add', plain], base, context),
    /^Already a vault "Plain"[\s\S]*Added it/,
  );
  assert.deepEqual((await workspaces.list()).find((item) => item.id === work.id)?.scopeIds, [
    kb.scopeId,
    notes.scopeId,
    files.list().find((space) => space.name === 'Plain')!.scopeId,
  ]);
  // A folder taken by something else is not cloned over.
  await mkdir(path.join(parent, 'taken'));
  await rm(kb.root, { recursive: true });
  await assert.rejects(
    setup.run(['clone', 'octo/kb', '--folder', 'taken'], base, context),
    /already exists/,
  );
  await assert.rejects(setup.run(['clone', 'https://gitlab.com/a/b.git'], base), /not a GitHub/);
  const list = await setup.run(['list'], base, context);
  assert.match(list, /^Vaults on this computer:/);
  assert.match(list, /- Notes: folder .*, in this workspace/);
  assert.match(list, /This request came from the workspace "Work"\./);
  assert.match(
    await setup.run(['help'], base),
    new RegExp(`go in ${JSON.stringify(JSON.stringify(parent)).slice(1, -1)}`),
  );
});

test('vaults added by two runs at once both join the workspace', async (t) => {
  const { base, files, workspaces, setup } = await device(t);
  const work = await workspaces.save('Work', []);
  const folders = ['One', 'Two', 'Three'].map((name) => path.join(base, 'home', name));
  for (const folder of folders) await mkdir(folder, { recursive: true });
  // Each command reads the workspace and saves it; one must not drop another's vault.
  await Promise.all(
    folders.map((folder) => setup.run(['add', folder], base, { workspaceId: work.id })),
  );
  const joined = (await workspaces.list()).find((item) => item.id === work.id)!.scopeIds;
  assert.deepEqual(
    [...joined].sort(),
    files
      .list()
      .map((space) => space.scopeId)
      .sort(),
  );
  assert.equal(joined.length, 3);
  // The same with the workspace command.
  await Promise.all(
    folders.map((folder) =>
      setup.run(['workspace', 'Pair', path.basename(folder)], base, { workspaceId: work.id }),
    ),
  );
  assert.equal((await workspaces.list()).find((item) => item.name === 'Pair')?.scopeIds.length, 3);
});

test('connect links a folder into the named vault’s contents', async (t) => {
  const { base, files, setup, deps, announced } = await device(t);
  const root = path.join(base, 'Notes');
  await mkdir(root);
  const notes = await files.register(root, 'Notes', 'personal');
  const drive = path.join(base, 'Drive', 'My Drive');
  await mkdir(drive, { recursive: true });
  const report = await setup.run(
    ['connect', 'vault-notes', drive, '--name', 'drive', '--read-only'],
    base,
  );
  assert.match(report, /as contents\/drive, read-only/);
  const link = path.join(root, 'contents', 'drive');
  assert.ok((await lstat(link)).isSymbolicLink());
  assert.equal(path.resolve(path.dirname(link), await readlink(link)), drive);
  assert.equal(announced.at(-1)?.scopeId, notes.scopeId);
  await assert.rejects(setup.run(['connect', 'Research', drive], base), /No vault is named/);
  // The vault's own run does not hold a new connection back: it keeps what it was
  // given, and a folder connected only adds to contents (ADR 042 D2).
  const busy = new AgentSetup({ ...deps, running: () => true });
  assert.match(
    await busy.run(['connect', 'Notes', drive, '--name', 'during run'], base),
    /as contents\/during run/,
  );
  assert.ok((await lstat(path.join(root, 'contents', 'during run'))).isSymbolicLink());
});

test('an agent’s connect, work, add, remove and run wait for the person to allow them', async (t) => {
  const { base, files, deps } = await device(t);
  const root = path.join(base, 'Notes');
  await mkdir(root);
  await files.register(root, 'Notes', 'personal');
  const drive = path.join(base, 'Drive');
  await mkdir(drive);
  const asked: string[] = [];
  const refusing = new AgentSetup({
    ...deps,
    confirm: async (command, by) => {
      asked.push(`${by}: ${command}`);
      return false;
    },
  });
  await assert.rejects(
    refusing.run(['connect', 'Notes', drive], base, { by: 'Claude Code (irori agent)' }),
    /did not allow "irori connect"/,
  );
  await assert.rejects(lstat(path.join(root, 'contents', 'Drive')), { code: 'ENOENT' });
  assert.deepEqual(asked, [`Claude Code (irori agent): irori connect Notes ${drive}`]);
  // Reading what irori holds needs no answer.
  assert.match(await refusing.run(['list'], base), /Notes/);
  assert.equal(asked.length, 1);
});

test('connect clones a GitHub repository into contents, and clones it again for its record elsewhere', async (t) => {
  const { base, files, setup, deps } = await device(t);
  (deps.cloud as CloudService).repositories = new RepositoryGit(
    new GitProcess('git', async () => undefined),
    ['https', 'ssh', 'file'],
  );
  const root = path.join(base, 'Notes');
  await mkdir(root);
  const notes = await files.register(root, 'Notes', 'personal');
  const url = 'https://github.com/octo/kb.git';
  await assert.rejects(setup.run(['connect', 'Notes', url], base), /--into <folder>/);
  const code = path.join(base, 'Code');
  await mkdir(code);
  const report = await setup.run(['connect', 'Notes', url, '--into', code], base);
  assert.match(report, /Cloned GitHub octo\/kb into .*Code.*kb.* as contents\/kb, read-only/);
  const link = path.join(root, 'contents', 'kb');
  assert.equal(await readlink(link), path.join(code, 'kb'));
  assert.match(
    await setup.run(['list'], base),
    /contents\/kb \(GitHub octo\/kb, mounted, read-only\)/,
  );
  await assert.rejects(
    setup.run(['connect', 'Notes', url, '--into', code], base),
    /already shows this repository as contents\/kb/,
  );
  // Another computer has the record but no clone: the same command clones it for that record.
  const [record] = await deps.cloud.connections(notes.scopeId);
  await deps.cloud.disconnect(notes.scopeId, record.mountId);
  await rm(path.join(files.dataDir, 'local-bindings', `${notes.scopeId}-${record.mountId}.json`));
  assert.match(await setup.run(['list'], base), /GitHub octo\/kb, not cloned on this computer/);
  const elsewhere = path.join(base, 'Elsewhere');
  await mkdir(elsewhere);
  await setup.run(['connect', 'Notes', url, '--into', elsewhere], base);
  assert.equal(await readlink(link), path.join(elsewhere, 'kb'));
  assert.equal((await deps.cloud.connections(notes.scopeId)).length, 1);
});

test('work chooses where a vault’s agents work, and list names it and a folder it waits for', async (t) => {
  const { base, files, setup } = await device(t);
  const root = path.join(base, 'Notes');
  await mkdir(root);
  await files.register(root, 'Notes', 'personal');
  const fallback = path.join(root, 'contents', 'work');
  assert.match(
    await setup.run(['list'], base),
    new RegExp(`work folder ${JSON.stringify(JSON.stringify(fallback)).slice(1, -1)}`),
  );
  const elsewhere = path.join(base, 'Scratch');
  await mkdir(elsewhere);
  assert.match(
    await setup.run(['work', 'Notes', 'Scratch'], base),
    /The agents of the vault "Notes" work in ".*Scratch" on this computer\./,
  );
  assert.match(await setup.run(['list'], base), /work folder ".*Scratch"/);
  assert.match(
    await setup.run(['work', 'Notes', '--default'], base),
    /work folder in the vault's contents, which Git ignores/,
  );
  await assert.rejects(
    setup.run(['work', 'Notes'], base),
    /a vault and a folder, or a vault and --default/,
  );
  await assert.rejects(setup.run(['work', 'Notes', root], base), /重なる|overlap/);
  // A connected folder whose drive is not mounted yet waits rather than failing.
  const drive = path.join(base, 'Drive');
  await mkdir(drive);
  await setup.run(['connect', 'Notes', drive, '--name', 'Later'], base);
  await rm(drive, { recursive: true });
  assert.match(await setup.run(['list'], base), /contents\/Later \(waiting for its folder\)/);
});

test('layer knowledge . moves the knowledge folder to the vault’s root and back', async (t) => {
  const { base, files, setup } = await device(t);
  const vault = path.join(base, 'Root');
  await mkdir(path.join(vault, 'Knowledge_Base', 'wiki'), { recursive: true });
  await writeFile(path.join(vault, 'Knowledge_Base', 'wiki', 'a.md'), '# A\n');
  await writeFile(path.join(vault, 'AGENTS.md'), 'See [A](Knowledge_Base/wiki/a.md).\n');
  await setup.run(['add', vault, '--name', 'Root'], base);
  const id = files.list().find((space) => space.name === 'Root')!.scopeId;
  assert.equal(
    await setup.run(['layer', 'Root', 'knowledge', '.'], base),
    'Moved the knowledge folder of the vault "Root" from "Knowledge_Base" to the vault\'s root, and rewrote 1 links in 1 files.',
  );
  assert.equal(files.get(id).knowledge, '.');
  assert.equal(await readFile(path.join(vault, 'AGENTS.md'), 'utf8'), 'See [A](wiki/a.md).\n');
  assert.match(await setup.run(['list'], base), /knowledge "\."/);
  assert.match(
    await setup.run(['layer', 'Root', 'knowledge', '.'], base),
    /knowledge folder of the vault "Root" is the vault's root already/,
  );
  assert.match(
    await setup.run(['layer', 'Root', 'knowledge', 'Knowledge_Base'], base),
    /^Moved the knowledge folder of the vault "Root" from the vault's root to "Knowledge_Base"/,
  );
  assert.equal(await readFile(path.join(vault, 'Knowledge_Base', 'wiki', 'a.md'), 'utf8'), '# A\n');
});

test('create, add and clone take --host, and hosts lists the SSH hosts or a folder of one', () => {
  assert.deepEqual(parseIroriCommand(['add', '~/lab', '--host', 'gpu']), {
    kind: 'add',
    folder: '~/lab',
    host: 'gpu',
  });
  assert.deepEqual(parseIroriCommand(['create', 'Lab', '--host=gpu', '--parent', '/data']), {
    kind: 'create',
    folder: 'Lab',
    parent: '/data',
    host: 'gpu',
  });
  assert.deepEqual(parseIroriCommand(['clone', 'octo/kb', '--host', 'gpu']), {
    kind: 'clone',
    url: 'https://github.com/octo/kb.git',
    host: 'gpu',
  });
  assert.deepEqual(parseIroriCommand(['hosts']), { kind: 'hosts' });
  assert.deepEqual(parseIroriCommand(['hosts', 'gpu', '/data']), {
    kind: 'hosts',
    host: 'gpu',
    folder: '/data',
  });
  assert.throws(() => parseIroriCommand(['hosts', 'gpu', 'a', 'b']), /at most an SSH host/);
  assert.throws(() => parseIroriCommand(['add', 'x', '--host']), /--host needs a value/);
  assert.throws(() => parseIroriCommand(['set', 'x', '--host', 'gpu']), /has no --host/);
});

test('the forms the window has: what they read and refuse', () => {
  assert.deepEqual(
    parseIroriCommand(['hosts', '--add', 'me@gpu', '--name', 'GPU', '--port', '2222']),
    {
      kind: 'hosts',
      add: { destination: 'me@gpu', name: 'GPU', port: 2222 },
    },
  );
  assert.throws(() => parseIroriCommand(['hosts', 'gpu', '--name', 'x']), /go with --add/);
  assert.deepEqual(parseIroriCommand(['workspace', 'Work', '--rename', 'Lab']), {
    kind: 'workspace',
    name: 'Work',
    vaults: [],
    leave: false,
    rename: 'Lab',
  });
  assert.equal(parseIroriCommand(['workspace', 'Work', '--delete']).kind, 'workspace');
  assert.throws(() => parseIroriCommand(['workspace', 'Work', 'A', '--delete']), /names no vaults/);
  assert.throws(() => parseIroriCommand(['workspace', 'Work', '--group', 'G']), /needs the vaults/);
  assert.throws(
    () => parseIroriCommand(['workspace', 'Work', 'A', '--group', 'G', '--leave']),
    /not several/,
  );
  assert.deepEqual(parseIroriCommand(['workspace', 'Work', 'A', '--ungroup']), {
    kind: 'workspace',
    name: 'Work',
    vaults: ['A'],
    leave: false,
    group: null,
  });
  assert.deepEqual(parseIroriCommand(['stop', 'Mail', '--vault', 'Lab']), {
    kind: 'stop',
    routine: 'Mail',
    vault: 'Lab',
  });
  assert.deepEqual(parseIroriCommand(['copy', 'a.md', 'b']), {
    kind: 'copy',
    source: 'a.md',
    destination: 'b',
  });
  assert.deepEqual(
    parseIroriCommand(['connection', 'Lab', 'Drive', '--name', 'Papers', '--read-only']),
    {
      kind: 'connection',
      vault: 'Lab',
      name: 'Drive',
      rename: 'Papers',
      access: 'read-only',
    },
  );
  assert.throws(() => parseIroriCommand(['connection', 'Lab', 'Drive']), /needs --name/);
  assert.throws(() => parseIroriCommand(['strays', 'Lab', '--folder', 'x']), /goes with --adopt/);
  assert.deepEqual(parseIroriCommand(['skills', '--update']), { kind: 'skills', update: true });
  assert.throws(() => parseIroriCommand(['skills', 'x']), /takes no words/);
  assert.deepEqual(parseIroriCommand(['install', 'Python']), { kind: 'install', what: 'python' });
  assert.throws(() => parseIroriCommand(['install', 'node']), /installs python/);
  assert.throws(
    () => parseIroriCommand(['set', 'Lab', '--icon', 'leaf', '--icon-image', 'a.png']),
    /not both/,
  );
});

test('workspace renames, deletes and groups; move and copy cross vaults; set takes an icon image', async (t) => {
  const { base, files, workspaces, deps } = await device(t);
  const made: string[] = [];
  for (const name of ['Lab', 'Notes']) {
    const root = path.join(base, name);
    await mkdir(path.join(root, 'papers'), { recursive: true });
    await files.register(root, name);
    made.push(root);
  }
  const [lab, notes] = made;
  await writeFile(path.join(lab, 'idea.md'), '# Idea\n\nSee [the paper](papers/p.md).\n');
  await writeFile(path.join(lab, 'papers', 'p.md'), '# Paper\n');
  const setup = new AgentSetup({
    ...deps,
    vaultMoveLinks: async () => ({ links: 1, incomplete: false }),
    moveToVault: async (scopeId, from, toScopeId, directory) => ({
      entry: (await files.moveAcross(scopeId, from, toScopeId, directory, async () => {})).entry,
    }),
    copyEntry: async (scopeId, from, toScopeId, directory) =>
      files.copyEntry(
        toScopeId,
        directory,
        await files.copySource(scopeId, from),
        path.posix.basename(from),
        { scopeId, path: from },
      ),
  });

  // Copy keeps the original; a second copy takes a free name.
  assert.match(
    await setup.run(['copy', 'Lab/papers/p.md', 'Notes/papers'], base),
    /^Copied papers\/p\.md of the vault "Lab" to papers\/p\.md in the vault "Notes"\./,
  );
  assert.match(await setup.run(['copy', 'Lab/papers/p.md', 'Notes/papers'], base), /to papers\/p/);
  assert.equal(await readFile(path.join(lab, 'papers', 'p.md'), 'utf8'), '# Paper\n');
  assert.equal((await readdir(path.join(notes, 'papers'))).length, 2);
  // Move into another vault's folder, or its root, keeping the name; within one vault as before.
  assert.match(
    await setup.run(['move', 'Lab/idea.md', 'Notes'], base),
    /^Moved idea\.md from the vault "Lab" to idea\.md in the vault "Notes"\.\n1 links/,
  );
  await assert.rejects(lstat(path.join(lab, 'idea.md')));
  assert.match(await readFile(path.join(notes, 'idea.md'), 'utf8'), /# Idea/);
  await assert.rejects(
    setup.run(['move', 'Notes/idea.md', 'Lab/nowhere.md'], base),
    /name a folder there/,
  );
  // A vault agent stays in its own vault.
  const notesId = files.list().find((space) => space.name === 'Notes')!.scopeId;
  await assert.rejects(
    setup.run(['copy', 'Notes/idea.md', 'Lab'], base, { vault: notesId }),
    /not yours/,
  );

  // A workspace renamed, grouped, ungrouped and deleted; its vaults stay.
  await setup.run(['workspace', 'Work', 'Lab', 'Notes'], base);
  assert.match(
    await setup.run(['workspace', 'Work', '--rename', 'Research'], base),
    /to "Research"/,
  );
  assert.match(
    await setup.run(['workspace', 'Research', 'Lab', 'Notes', '--group', 'Writing'], base),
    /groups its vaults as: Writing \(Lab, Notes\)/,
  );
  assert.match(
    await setup.run(['workspace', 'Research', 'Notes', '--ungroup'], base),
    /Writing \(Lab\)\./,
  );
  await setup.run(['workspace', 'Other', 'Lab'], base);
  await assert.rejects(
    setup.run(['workspace', 'Other', 'Notes', '--group', 'G'], base),
    /not in the workspace "Other"/,
  );
  assert.match(
    await setup.run(['workspace', 'Research', '--delete'], base),
    /Deleted the workspace/,
  );
  assert.deepEqual(
    (await workspaces.list()).map((item) => item.name),
    ['Other'],
  );
  assert.equal(files.list().length, 2);
  await assert.rejects(setup.run(['workspace', 'Gone', '--delete'], base), /no workspace named/);

  // An icon image from a file; anything but an image is refused.
  const png = path.join(base, 'icon.png');
  await writeFile(png, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]));
  assert.match(await setup.run(['set', 'Lab', '--icon-image', png], base), /icon an image/);
  const icon = files.list().find((space) => space.name === 'Lab')!.appearance?.icon;
  assert.equal(icon?.kind, 'image');
  assert.ok((await stat(path.join(lab, (icon as { path: string }).path))).isFile());
  await writeFile(path.join(base, 'not.png'), 'text');
  await assert.rejects(
    setup.run(['set', 'Lab', '--icon-image', path.join(base, 'not.png')], base),
    /PNG/,
  );
});

test('connection renames and locks a connected folder; strays are listed, adopted and removed', async (t) => {
  const { base, files, setup, deps } = await device(t);
  const root = path.join(base, 'Lab');
  await mkdir(root);
  await files.register(root, 'Lab');
  const drive = path.join(base, 'Drive');
  await mkdir(drive);
  await writeFile(path.join(drive, 'a.md'), 'a\n');
  await setup.run(['connect', 'Lab', drive], base);
  assert.match(
    await setup.run(['connection', 'Lab', 'Drive', '--name', 'Papers', '--read-only'], base),
    /shows it as contents\/Papers, read-only/,
  );
  const [connection] = await deps.cloud.connections(files.list()[0].scopeId);
  assert.equal(connection.name, 'Papers');
  assert.equal(connection.access, 'read-only');
  assert.equal(await readFile(path.join(root, 'contents', 'Papers', 'a.md'), 'utf8'), 'a\n');
  await assert.rejects(
    setup.run(['connection', 'Lab', 'Nope', '--editable'], base),
    /no connected folder/,
  );

  // A link made by hand and a folder put there: no connection names them.
  const other = path.join(base, 'Other');
  await mkdir(other);
  await symlink(other, path.join(root, 'contents', 'Other'));
  await mkdir(path.join(root, 'contents', 'loose'));
  const listed = await setup.run(['strays', 'Lab'], base);
  assert.match(listed, /contents\/Other \(a link to /);
  assert.match(listed, /contents\/loose \(a folder\)/);
  assert.match(
    await setup.run(['strays', 'Lab', '--adopt', 'Other'], base),
    /is a connected folder/,
  );
  assert.ok(
    (await deps.cloud.connections(files.list()[0].scopeId)).some((item) => item.name === 'Other'),
  );
  assert.match(
    await setup.run(['strays', 'Lab', '--remove', 'contents/loose'], base),
    /to the system trash/,
  );
  // The device's trash here keeps the folder; the adopted link is no stray now.
  assert.doesNotMatch(await setup.run(['strays', 'Lab'], base), /Other/);
});

test('stop ends a running routine, install prepares uv, skills adds and renews the standard ones', async (t) => {
  const { base, deps } = await device(t);
  const work = await deps.workspaces.list().then(() => deps.workspaces);
  const saved = await (work as WorkspaceService).save('Work', []);
  const stopped: string[] = [];
  let installs = 0;
  const you = new YourAiService(path.join(base, 'you-device'), path.join(base, 'you'));
  const created = await you.create();
  const asked: string[] = [];
  const setup = new AgentSetup({
    ...deps,
    routines: async () => [
      {
        name: 'Mail',
        owner: 'irori',
        ref: { owner: 'irori', folder: 'mail' },
        running: 'run-1',
        steps: [],
        review: 'reviewed',
      } as never,
    ],
    stopRoutine: async (ref) => {
      stopped.push(ref.folder);
    },
    installPython: async () => {
      installs++;
    },
    skills: you,
    confirm: async (command) => {
      asked.push(command);
      return true;
    },
  });
  assert.match(await setup.run(['stop', 'Mail'], base, { workspaceId: saved.id }), /^Stopped/);
  assert.deepEqual(stopped, ['mail']);
  await assert.rejects(setup.run(['stop', 'Mail'], base), /workspace/);
  assert.match(await setup.run(['install', 'python'], base), /uv is ready/);
  assert.equal(installs, 1);
  // A skill the person edited and one deleted: the deleted one comes back, the edit is named.
  const newVault = path.join(created.root, '.agents/skills/new-vault/SKILL.md');
  await writeFile(newVault, 'edited');
  await rm(path.join(created.root, '.agents/skills/add-vaults'), { recursive: true });
  const report = await setup.run(['skills'], base);
  assert.match(report, /Added the standard skills add-vaults\./);
  assert.match(report, /new-vault differ/);
  assert.equal(await readFile(newVault, 'utf8'), 'edited');
  assert.match(
    await setup.run(['skills', '--update'], base),
    /Wrote this irori's version of new-vault/,
  );
  assert.equal(await readFile(newVault, 'utf8'), iroriAgentSkills['new-vault']);
  assert.match(await setup.run(['skills'], base), /are those of this irori/);
  // Installing and renewing skills were asked; reading the skills was not.
  assert.deepEqual(asked, ['irori install python', 'irori skills --update']);
  // None of them is a vault agent's.
  for (const argv of [['stop', 'Mail'], ['install', 'python'], ['skills']])
    await assert.rejects(setup.run(argv, base, { vault: 'x' }), /irori agent's/);
});

test('create, add and clone take --layers for a vault irori declares, and ask for no category', async (t) => {
  const { base, files, setup } = await device(t);
  assert.deepEqual(parseIroriCommand(['create', 'Dev', '--layers', 'schema,contents']), {
    kind: 'create',
    folder: 'Dev',
    layers: ['contents'],
  });
  assert.deepEqual(parseIroriCommand(['add', '.', '--layers', 'knowledge']), {
    kind: 'add',
    folder: '.',
    layers: ['Knowledge_Base'],
  });
  assert.throws(
    () => parseIroriCommand(['clone', 'octo/app', '--layers', 'code']),
    /--layers lists/,
  );

  // A repository of code becomes a workspace vault in one step.
  const code = path.join(base, 'Code');
  await mkdir(path.join(code, 'src'), { recursive: true });
  await setup.run(['add', code, '--layers', 'schema,contents'], base);
  const added = files.list().find((space) => space.root.endsWith('Code'))!;
  assert.deepEqual(added.layers, ['contents']);
  // No category unless one is given: the list names none.
  assert.equal(added.category, undefined);
  const listed = await setup.run(['list'], base);
  assert.match(listed, /- Code: .*no Knowledge layer; own files in Contents/);
  assert.doesNotMatch(listed, /- Code: .*category/);

  // A folder that already holds a vault's declaration keeps its own layers.
  await setup.run(['remove', 'Code'], base);
  await setup.run(['add', code, '--name', 'Again', '--layers', 'schema,knowledge'], base);
  assert.deepEqual(files.list().find((space) => space.root.endsWith('Code'))!.layers, ['contents']);

  await setup.run(['create', 'Notes', '--parent', base, '--category', '研究室'], base);
  const notes = files.list().find((space) => space.name === 'Notes')!;
  assert.equal(notes.layers, undefined);
  assert.equal(notes.category, '研究室');
});

test('set --layers chooses the layers a vault has, and list says which it left out', async (t) => {
  const { base, files, setup } = await device(t);
  const vault = path.join(base, 'Dev');
  await mkdir(path.join(vault, 'scripts'), { recursive: true });
  await writeFile(path.join(vault, 'scripts', 'build.sh'), 'echo build\n');
  await setup.run(['add', vault, '--name', 'Dev'], base);
  const id = files.list().find((space) => space.name === 'Dev')!.scopeId;

  // A workspace for code: Schema and Contents, no notes.
  assert.match(
    await setup.run(['set', 'Dev', '--layers', 'schema,contents'], base),
    /^The vault is now "Dev", with the layers Schema, Contents \(a Container\), its own files in Contents\./,
  );
  assert.deepEqual(files.get(id).layers, ['contents']);
  const listed = await setup.run(['list'], base);
  assert.match(
    listed,
    /- Dev: .*container: no Knowledge layer; own files in Contents; contents "contents"/,
  );
  assert.doesNotMatch(listed, /- Dev: .*knowledge "/);
  await assert.rejects(
    setup.run(['layer', 'Dev', 'knowledge', 'wiki'], base),
    /has no Knowledge layer|Knowledge 層がありません/,
  );
  // Nothing moved, and the vault's own files are Contents now (ADR 071).
  assert.equal(await readFile(path.join(vault, 'scripts', 'build.sh'), 'utf8'), 'echo build\n');
  assert.equal(
    (await files.entries(id, '')).find((entry) => entry.path === 'scripts')?.layer,
    'contents',
  );

  // All three again: the declaration keeps no field for it.
  assert.match(
    await setup.run(['set', 'Dev', '--layers', 'schema,knowledge,contents'], base),
    /with the layers Schema, Knowledge, Contents \(a Vault\), its own files in Knowledge\./,
  );
  assert.equal(files.get(id).layers, undefined);
  // Both layers, with the vault's own files in Contents beside a named Knowledge folder.
  assert.match(
    await setup.run(['set', 'Dev', '--own', 'contents'], base),
    /its own files in Contents\./,
  );
  assert.equal(files.get(id).rootLayer, 'contents');
  await mkdir(path.join(vault, 'Knowledge_Base'));
  assert.equal(
    (await files.entries(id, '')).find((entry) => entry.path === 'scripts')?.layer,
    'contents',
  );
  assert.equal(
    (await files.entries(id, '')).find((entry) => entry.path === 'Knowledge_Base')?.layer,
    'Knowledge_Base',
  );
  await assert.rejects(
    setup.run(['layer', 'Dev', 'knowledge', '.'], base),
    /cannot be the Knowledge folder while|フォルダにできません/,
  );
  assert.match(
    await setup.run(['set', 'Dev', '--own', 'knowledge'], base),
    /own files in Knowledge/,
  );
  assert.equal(files.get(id).rootLayer, undefined);
  assert.throws(
    () => parseIroriCommand(['set', 'Dev', '--own', 'schema']),
    /--own is knowledge or contents/,
  );
  assert.match(await setup.run(['list'], base), /- Dev: .*knowledge "Knowledge_Base"; contents/);
});

test('set, layer, workspace, disconnect and remove change what irori holds, never the files', async (t) => {
  const { base, files, workspaces, setup, deps, announced } = await device(t);
  // An Obsidian-like vault: notes in wiki/, attachments beside them, code apart.
  const vault = path.join(base, 'Vault');
  for (const folder of ['.obsidian', 'wiki', 'attachments', 'code'])
    await mkdir(path.join(vault, folder), { recursive: true });
  await writeFile(path.join(vault, 'wiki', 'a.md'), '# A\n');
  const work = await workspaces.save('Work', []);
  const context = { workspaceId: work.id };
  await setup.run(['add', vault, '--name', 'Vault'], base, context);
  const id = files.list().find((space) => space.name === 'Vault')!.scopeId;

  // A folder the vault has becomes knowledge as it is; nothing moves.
  const knowledge = await setup.run(['layer', 'Vault', 'knowledge', 'wiki'], base, context);
  assert.match(knowledge, /knowledge folder of the vault "Vault" is now "wiki"; nothing was moved/);
  assert.equal(files.get(id).knowledge, 'wiki');
  assert.equal(await readFile(path.join(vault, 'wiki', 'a.md'), 'utf8'), '# A\n');
  // Contents beside the contents folder stays in place.
  assert.match(
    await setup.run(['layer', 'Vault', 'contents', 'attachments', '--also'], base, context),
    /"attachments" is contents of the vault "Vault" too/,
  );
  assert.deepEqual(files.get(id).contents, ['contents', 'attachments']);
  await assert.rejects(
    setup.run(['layer', 'Vault', 'contents', 'wiki', '--also'], base),
    /別の層と重なって|another layer's/,
  );
  await assert.rejects(
    setup.run(['layer', 'Vault', 'contents', 'missing', '--also'], base),
    /vault の中のフォルダではありません|is not a folder in the vault/,
  );
  await assert.rejects(
    setup.run(['layer', 'Vault', 'contents', '.obsidian', '--also'], base),
    /先頭に \. を|cannot start with a dot/,
  );
  // The contents folder renamed: it did not exist, so only the declaration changes.
  assert.match(
    await setup.run(['layer', 'Vault', 'contents', 'materials'], base),
    /contents folder of the vault "Vault" is now "materials"/,
  );
  assert.deepEqual(files.get(id).contents, ['materials', 'attachments']);
  const declared = JSON.parse(await readFile(path.join(vault, '.irori', 'scope.json'), 'utf8'));
  assert.equal(declared.knowledge, 'wiki');
  assert.deepEqual(declared.contents, ['materials', 'attachments']);

  assert.match(
    await setup.run(
      ['set', 'Vault', '--name', 'Research', '--category', '研究室', '--contents-label', '資料'],
      base,
    ),
    /^The vault is now "Research", category 研究室, with its layers shown as "Knowledge" and "資料"\./,
  );
  assert.equal(files.get(id).labels?.contents, '資料');

  // Workspaces by name: made, added to, left.
  const notes = path.join(base, 'Notes');
  await mkdir(notes);
  await setup.run(['add', notes], base);
  const made = await setup.run(['workspace', 'Lab', 'Research', 'Notes'], base, context);
  assert.match(made, /^Made the workspace "Lab" holds Research, Notes\./);
  assert.match(made, /from the start screen/);
  assert.match(
    await setup.run(['workspace', 'Lab', 'Notes', '--leave'], base),
    /^The workspace "Lab" holds Research\./,
  );
  assert.match(
    await setup.run(['workspace', 'Work', 'Notes'], base, context),
    /holds Research, Notes\.\nIt is the workspace this request came from/,
  );
  await assert.rejects(
    setup.run(['workspace', 'Nowhere', 'Notes', '--leave'], base),
    /no workspace/,
  );

  // A connected folder taken out; the folder itself stays.
  const drive = path.join(base, 'Drive');
  await mkdir(drive);
  await writeFile(path.join(drive, 'x.txt'), 'x');
  await setup.run(['connect', 'Research', drive, '--name', 'drive'], base);
  const listed = await setup.run(['list'], base, context);
  assert.match(
    listed,
    /- Research: folder .*, in this workspace; category 研究室; knowledge "wiki"; contents "materials", "attachments"; connected materials\/drive \(mounted\)/,
  );
  assert.match(listed, /^Workspaces:$/m);
  assert.match(listed, /^- Work: Research, Notes$/m);
  assert.match(listed, /^- Lab: Research$/m);
  assert.match(
    await setup.run(['disconnect', 'Research', 'materials/drive'], base),
    /^Took materials\/drive out of the vault "Research"/,
  );
  await assert.rejects(lstat(path.join(vault, 'materials', 'drive')));
  assert.equal(await readFile(path.join(drive, 'x.txt'), 'utf8'), 'x');
  await assert.rejects(setup.run(['disconnect', 'Research', 'drive'], base), /no connected folder/);

  // A vault whose own agent works keeps its folders and its place: removing it waits,
  // while its name and look change during the run (ADR 020 D5).
  const busy = new AgentSetup({ ...deps, running: () => true });
  await assert.rejects(busy.run(['remove', 'Research'], base), /own agent running/);
  await assert.rejects(
    busy.run(['layer', 'Research', 'contents', 'other'], base),
    /own agent running/,
  );
  const before = files.get(id).name;
  assert.match(await busy.run(['set', 'Research', '--name', 'Research X'], base), /Research X/);
  await busy.run(['set', 'Research X', '--name', before], base);

  // Removing keeps the folder and leaves every workspace; adding brings it back.
  const removed = await setup.run(['remove', 'Notes'], base, context);
  assert.match(removed, /^Removed the vault "Notes" from this computer/);
  assert.ok((await stat(notes)).isDirectory());
  assert.equal(files.list().length, 1);
  assert.deepEqual((await workspaces.list()).find((item) => item.id === work.id)?.scopeIds, [id]);
  assert.deepEqual(announced.at(-1)?.workspace?.scopeIds, [id]);
  await assert.rejects(
    setup.run(['remove', 'Research', '--trash'], base),
    /trash is not available/,
  );
  assert.equal(files.list().length, 1);
  assert.match(await setup.run(['add', notes], base), /^Registered the vault "Notes"/);
});

test('a vault agent’s command reaches its own vault alone, and notes and comments go through irori', async (t) => {
  const { base, files, workspaces, deps } = await device(t);
  const mine = path.join(base, 'Mine');
  const other = path.join(base, 'Other');
  for (const folder of [path.join(mine, 'Knowledge_Base', 'wiki'), other])
    await mkdir(folder, { recursive: true });
  await writeFile(path.join(mine, 'Knowledge_Base', 'a.md'), '# A\n');
  const own = await files.register(mine, 'Mine', 'personal');
  await files.register(other, 'Other', 'personal');
  const moved: string[][] = [];
  const indexed: string[] = [];
  const checked: string[] = [];
  const differing: Ontology = {
    declared: true,
    report: {
      types: [{ name: 'concept', required: ['type'], pages: 3 }],
      relations: [{ name: 'about', from: 'any', to: ['project'], uses: 1, findings: 1 }],
      avoid: [{ name: 'depends_on', use: 'uses' }],
      pages: 3,
      undeclaredTypes: [],
      undeclaredRelations: [{ name: 'depends_on', count: 1, use: 'uses' }],
      findings: [
        {
          path: 'Knowledge_Base/a.md',
          kind: 'relation-undeclared',
          name: 'depends_on',
          use: 'uses',
        },
        {
          path: 'Knowledge_Base/b.md',
          kind: 'relation-target-type',
          name: 'about',
          target: 'a.md',
          type: 'concept',
        },
      ],
      findingCount: 2,
    },
  };
  const setup = new AgentSetup({
    ...deps,
    running: () => true,
    moveNote: async (scopeId, from, to) => {
      moved.push([scopeId, from, to]);
      return { path: to, links: { notes: 1, links: 2, skipped: [] } };
    },
    trashNote: async (scopeId, notePath) => {
      moved.push([scopeId, notePath, 'trash']);
    },
    addComment: (scopeId, file, comment, by) =>
      addNoteComment(
        files,
        { userEmail: async () => 'person@example.invalid' },
        scopeId,
        file,
        comment,
        by,
      ),
    removeComment: (scopeId, file, id) => resolveNoteComment(files, scopeId, file, id),
    updateIndex: async (scopeId) => {
      indexed.push(scopeId);
      return { bundle: true, pages: 1, written: ['Knowledge_Base/index.md'] };
    },
    checkOntology: async (scopeId) => {
      checked.push(scopeId);
      return scopeId === own.scopeId ? differing : { declared: false };
    },
  });
  const context = { vault: own.scopeId, by: 'Codex (vault agent)' };
  const cwd = mine;

  // Forms that arrange vaults are the irori agent's.
  for (const argv of [
    ['add', other],
    ['workspace', 'Lab', 'Mine'],
    ['remove', 'Mine'],
    ['run', 'x'],
    ['clone', 'octo/kb'],
    ['call', 'vault-other', 'Tidy the inbox.'],
  ])
    await assert.rejects(setup.run(argv, cwd, context), /is the irori agent's/, argv[0]);
  // The irori agent's `irori call` comes here only from a request that hands no vault.
  await assert.rejects(
    setup.run(['call', 'vault-other', 'Tidy the inbox.'], cwd, { by: 'Codex (irori agent)' }),
    /this request hands none/,
  );
  // Another vault is out of reach, by name or by path.
  await assert.rejects(setup.run(['set', 'Other', '--name', 'X'], cwd, context), /is not yours/);
  await assert.rejects(
    setup.run(['comment', path.join(other, 'b.md'), 'hi'], cwd, context),
    /is not yours/,
  );
  assert.match(await setup.run(['help'], cwd, context), /You are a vault agent/);
  const listed = await setup.run(['list'], cwd, context);
  assert.match(listed, /^Your vault:\n- Mine: folder /);
  assert.doesNotMatch(listed, /Other|Workspaces|New vaults/);

  // Its own vault changes during its own run.
  assert.match(
    await setup.run(['set', '.', '--color', 'ai', '--icon', 'flask'], cwd, context),
    /color ai, icon flask\.$/,
  );
  assert.deepEqual(files.get(own.scopeId).appearance, {
    color: 'ai',
    icon: { kind: 'glyph', glyph: 'flask' },
  });
  await setup.run(['set', '.', '--icon', '🔥'], cwd, context);
  assert.equal(files.get(own.scopeId).appearance?.color, 'ai', 'an icon keeps the color');

  // A note moves through irori; a folder as destination keeps its name.
  assert.match(
    await setup.run(['move', 'Knowledge_Base/a.md', 'Knowledge_Base/wiki'], cwd, context),
    /^Moved Knowledge_Base\/a\.md to Knowledge_Base\/wiki\/a\.md in the vault "Mine", and rewrote 2 links in 1 notes\./,
  );
  assert.deepEqual(moved[0], [own.scopeId, 'Knowledge_Base/a.md', 'Knowledge_Base/wiki/a.md']);
  await assert.rejects(
    setup.run(['move', 'Knowledge_Base/a.md', path.join(other, 'a.md')], cwd, context),
    /is not yours/,
  );
  assert.match(await setup.run(['trash', 'Knowledge_Base/a.md'], cwd, context), /irori's trash/);

  // Comments are signed as the agent and resolved by id.
  const added = await setup.run(
    ['comment', 'Knowledge_Base/a.md', 'Source?', '--quote', '# A', '--line', '1'],
    cwd,
    context,
  );
  const id = /^Left comment ([0-9a-f]+) on Knowledge_Base\/a\.md; it has 1 comment now\.$/.exec(
    added,
  )![1];
  const saved = JSON.parse(
    await readFile(path.join(mine, '.irori/comments/Knowledge_Base/a.md.json'), 'utf8'),
  );
  assert.equal(saved.comments[0].by, 'Codex (vault agent)');
  assert.equal(saved.comments[0].quote, '# A');
  await assert.rejects(
    setup.run(['resolve', 'Knowledge_Base/a.md', 'nope'], cwd, context),
    /has no comment nope/,
  );
  assert.match(await setup.run(['resolve', 'Knowledge_Base/a.md', id], cwd, context), /0 left/);

  // Indexes: its own vault without a name.
  assert.match(
    await setup.run(['index'], cwd, context),
    /Wrote 1 index files for 1 pages in the vault "Mine"/,
  );
  assert.deepEqual(indexed, [own.scopeId]);
  // The irori agent names any vault, or the one it stands in.
  assert.match(await setup.run(['index', 'Other'], base, {}), /"Other"/);
  await assert.rejects(setup.run(['index'], base, {}), /Name the vault/);

  // The check: its own vault without a name, each difference on a line, and nothing written.
  assert.equal(
    await setup.run(['check'], cwd, context),
    'Checked 3 pages of the vault "Mine" against .property/property.json (1 types, 1 relations). 2 differ:\n' +
      '- Knowledge_Base/a.md: the relation "depends_on" is not declared; use "uses" instead.\n' +
      '- Knowledge_Base/b.md: the relation "about" points at "a.md", a page of type "concept", which it may not point at.\n' +
      'Change the page, not the declaration: .property/property.json changes only when the person agrees.',
  );
  assert.deepEqual(checked, [own.scopeId]);
  assert.match(await setup.run(['check', 'Other'], base, {}), /"Other" declares no ontology/);
  await assert.rejects(setup.run(['check'], base, {}), /Name the vault: "irori check <vault>"/);
  void workspaces;
});

/** Runs the `irori` command as a CLI's shell would: by name, from the run's PATH. */
function irori(env: NodeJS.ProcessEnv, args: string[], cwd: string) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile('irori', args, { env, cwd }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code) : 0, stdout, stderr }),
    );
  });
}

test(
  'the irori launcher passes its arguments and folder and prints the answer',
  posixOnly,
  async (t) => {
    const base = await temp(t);
    const asked: { argv: string[]; cwd: string }[] = [];
    const bridge = await iroriBridge(
      path.join(base, 'data'),
      async (request) => {
        asked.push(request);
        if (request.argv[0] === 'fail') throw Error('No such thing.');
        return 'done';
      },
      { PATH: process.env.PATH },
      process.execPath,
    );
    t.after(() => bridge.close());
    assert.ok(bridge.env.PATH!.startsWith(bridge.bin + path.delimiter));
    const ok = await irori(bridge.env, ['list', 'two words'], base);
    assert.deepEqual(ok, { code: 0, stdout: 'done\n', stderr: '' });
    assert.deepEqual(asked[0], { argv: ['list', 'two words'], cwd: await realpathOf(base) });
    const failed = await irori(bridge.env, ['fail'], base);
    assert.equal(failed.code, 1);
    assert.equal(failed.stderr, 'irori: No such thing.\n');
    const outside = await irori({ PATH: bridge.env.PATH }, ['list'], base);
    assert.match(outside.stderr, /only an agent run that irori started/);
    assert.notEqual(outside.code, 0);
  },
);

async function realpathOf(folder: string) {
  return (await import('node:fs/promises')).realpath(folder);
}

test(
  'the irori agent on the Antigravity CLI registers a folder with the irori command into its workspace (protocol fixture)',
  posixOnly,
  async (t) => {
    const base = await temp(t);
    const home = path.join(base, 'home');
    await mkdir(home);
    const bin = path.join(base, 'bin');
    await mkdir(bin);
    await writeFile(
      path.join(bin, 'agy'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
      { mode: 0o700 },
    );
    const previous = process.env.PATH;
    process.env.PATH = bin + path.delimiter + previous;
    t.after(() => {
      process.env.PATH = previous;
    });
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const you = new YourAiService(path.join(base, 'device'), home);
    const { id, root } = await you.create();
    const workspaces = new WorkspaceService(files);
    const work = await workspaces.save('Work', []);
    const announced: (WorkspaceProfile | undefined)[] = [];
    const setup = new AgentSetup({
      files,
      git: new GitService(files),
      workspaces,
      cloud: new CloudService(files, async () => {}),
      defaultParent: async () => path.dirname(root),
      announce: ({ workspace }) => announced.push(workspace),
    });
    const events: AgentEvent[] = [];
    let finished!: () => void;
    const done = new Promise<void>((resolve) => (finished = resolve));
    const service = new AgentService(
      files,
      (event) => {
        events.push(event);
        if (event.type === 'done') finished();
      },
      undefined,
      undefined,
      you,
    );
    service.setup = (argv, cwd, context) => setup.run(argv, cwd, context);
    t.after(() => service.cancel());
    const folder = path.join(base, 'Research');
    await mkdir(folder);
    const runId = await service.startAccepted({
      scopeId: id,
      agent: 'antigravity',
      prompt: `Register it.\nrun: irori add ${JSON.stringify(folder)} --name Research`,
      workspace: work.id,
    });
    await done;
    const mine = events.filter((event) => event.runId === runId);
    assert.equal(mine.at(-1)?.outcome, 'completed', JSON.stringify(mine));
    const calls = (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const prompt = calls.find((call) => call.type === 'prompt').message;
    assert.ok(prompt.includes(iroriCommandPreamble), prompt);
    assert.match(prompt.slice(0, prompt.indexOf(iroriCommandPreamble)), /# irori agent/);
    const scratch = path.join(
      await realpathOf(home),
      'irori',
      'workspaces',
      work.id,
      'work',
      '.irori-sessions',
      mine.find((e) => e.conversationId)!.conversationId!,
    );
    assert.ok(prompt.includes(JSON.stringify(scratch)), prompt);
    assert.ok((await stat(scratch)).isDirectory());
    const command = calls.find((call) => call.type === 'command');
    assert.equal(command.code, 0, command.stderr);
    assert.match(command.stdout, /^Registered the vault "Research"/);
    const research = files.list().find((space) => space.name === 'Research')!;
    assert.deepEqual((await workspaces.list())[0].scopeIds, [research.scopeId]);
    assert.deepEqual(announced.at(-1)?.scopeIds, [research.scopeId]);
    // Nothing for the command was written in the irori agent's folder.
    await assert.rejects(stat(path.join(root, 'irori')));
    // A vault's own agent gets no workspace.
    await assert.rejects(
      service.startAccepted({
        scopeId: research.scopeId,
        agent: 'antigravity',
        prompt: 'x',
        workspace: work.id,
      }),
      /Only the irori agent/,
    );
    // It has the command for its own vault alone (ADR 031).
    let ended!: () => void;
    const second = new Promise<void>((resolve) => (ended = resolve));
    finished = ended;
    const vaultRun = await service.startAccepted({
      scopeId: research.scopeId,
      agent: 'antigravity',
      prompt: 'Look.\nrun: irori list',
    });
    await second;
    const own = events.filter((event) => event.runId === vaultRun);
    assert.equal(own.at(-1)?.outcome, 'completed', JSON.stringify(own));
    const asked = (await readFile(path.join(folder, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    // Its introduction names the vault and ends with the command (ADR 039).
    const introduced = asked.find((call) => call.type === 'prompt').message as string;
    assert.ok(
      introduced.startsWith('irori: you are the agent of the "Research" vault'),
      introduced,
    );
    assert.ok(introduced.includes(`${vaultCommandPreamble}\n\nLook.`), introduced);
    const listed = asked.find((call) => call.type === 'command');
    assert.equal(listed.code, 0, listed.stderr);
    assert.match(listed.stdout, /^Your vault:\n- Research: folder /);
  },
);

test('irori sessions applies the same scope to list and read, including hand-offs and copies', async (t) => {
  const { base, deps, files, workspaces } = await device(t);
  const vault = async (name: string) => {
    const root = path.join(base, name);
    await mkdir(root);
    const { scopeId } = await files.register(root, name, 'personal');
    return { kind: 'vault', id: scopeId, name };
  };
  const member = await vault('Member');
  const other = await vault('Other');
  const outside = await vault('Outside');
  const workspace = await workspaces.save('Lab', [member.id, other.id]);
  const elsewhere = await workspaces.save('Company', [member.id, outside.id]);
  const folder = path.join(base, 'home', 'irori', 'sessions');
  await mkdir(folder, { recursive: true });
  // A conversation file: what it is on the first line, then its events.
  const header = {
    type: 'session',
    schemaVersion: 1,
    owner: { kind: 'irori-agent', id: randomUUID(), name: 'irori' },
    agent: 'codex',
    model: null,
    title: 'Codex で話したこと',
    titleSource: 'first-message',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:05:00.000Z',
    linkedNote: null,
    vaults: [],
    pinned: false,
    archived: false,
    forkedFrom: null,
    native: {
      [randomUUID()]: { handle: 'private-native-session', access: 'default', root: 'a'.repeat(64) },
    },
  };
  const said = {
    id: randomUUID(),
    runId: randomUUID(),
    at: '2026-12-01T10:00:00.000Z',
    role: 'user',
    type: 'status',
    text: 'ノートをまとめて',
  };
  const add = async (fields: Record<string, unknown>) => {
    const conversation = randomUUID();
    await writeFile(
      path.join(folder, `${conversation}.jsonl`),
      `${JSON.stringify({ ...header, ...fields, id: conversation })}\n${JSON.stringify(said)}\n`,
    );
    return conversation;
  };
  const local = await add({ workspace: workspace.id });
  const foreign = await add({ workspace: elsewhere.id });
  const unscoped = await add({});
  const ordinary = await add({ owner: member });
  const unhanded = await add({ owner: other });
  const out = await add({ owner: outside });
  const hand = (conversationId: string) => add({ owner: member, handedBy: { conversationId } });
  const localTask = await hand(local);
  const foreignTask = await hand(foreign);
  const orphan = await hand(randomUUID());
  const copy = (conversationId: string) =>
    add({ owner: member, forkedFrom: { conversationId, eventId: randomUUID() } });
  const localCopy = await copy(localTask);
  const foreignCopy = await copy(foreignTask);
  const all = [
    local,
    foreign,
    unscoped,
    ordinary,
    unhanded,
    out,
    localTask,
    foreignTask,
    orphan,
    localCopy,
    foreignCopy,
  ];
  await assert.rejects(new AgentSetup(deps).run(['sessions'], base), /not available here/);
  const setup = new AgentSetup({ ...deps, sessions: async () => folder });
  const check = async (context: Parameters<AgentSetup['run']>[2], visible: string[]) => {
    const list = await setup.run(['sessions'], base, context);
    assert.ok(!list.includes(folder));
    for (const id of all) {
      assert.equal(list.includes(id), visible.includes(id), id);
      const request = setup.run(['sessions', id], base, context);
      if (!visible.includes(id)) {
        await assert.rejects(request, /No session/);
        continue;
      }
      const shown = await request;
      assert.match(shown, /\] person: ノートをまとめて/);
      assert.ok(!shown.includes(folder));
      assert.doesNotMatch(shown, /private-native-session/);
    }
  };
  await check({ vault: member.id }, [
    ordinary,
    localTask,
    foreignTask,
    orphan,
    localCopy,
    foreignCopy,
  ]);
  await check({ workspaceId: workspace.id, handedScopes: [member.id, outside.id] }, [
    local,
    ordinary,
    localTask,
    localCopy,
  ]);
  await check({ workspaceId: workspace.id }, [local]);
  await check({ handedScopes: [member.id] }, [unscoped]);
  await assert.rejects(
    setup.run(['sessions'], base, { workspaceId: randomUUID() }),
    /not available here/,
  );
  assert.match(await setup.run(['help'], base, { vault: randomUUID() }), /irori sessions \[<id>\]/);
});
