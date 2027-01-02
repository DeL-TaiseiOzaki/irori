import './fixtures/own-git-config';
import type { Ontology } from '../src/domain/ontology';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  githubRepositoryURL,
  parseIroriCommand,
  type IroriCommand,
} from '../src/domain/irori-command';
import { vaultCommandPreamble, iroriAgentSkills, iroriCommandPreamble } from '../prompts';
import { parseSkill } from '../src/host/skills';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { YourAiService } from '../src/host/you';
import { WorkLog } from '../src/agents/work-log';
import { AgentSetup } from '../src/host/agent-setup';
import { addNoteComment, resolveNoteComment } from '../src/host/comments';
import { AgentService } from '../src/agents/service';
import { CloudService } from '../src/cloud/service';
import { RepositoryGit } from '../src/cloud/repositories';
import { WorkFolders } from '../src/host/work-folders';
import { GitService } from '../src/git/service';
import { GitProcess } from '../src/git/process';
import type { AgentEvent, WorkspaceProfile } from '../src/domain/types';
import { fullDisk } from './fixtures/full-disk';

const posixOnly = {
  skip: process.platform === 'win32' && 'POSIX launcher and executable fixtures',
  timeout: 60000,
};

async function temp(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori command 日本語 '));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

const repository = 'https://github.com/octo/app.git';
/**
 * Each form of the command: the words it takes with what they mean, and those it refuses.
 * `Record` over the kinds makes a form without a row an error of the types.
 */
const forms: Record<
  IroriCommand['kind'],
  { reads: [words: string[], read: object][]; refuses?: [words: string[], why: RegExp][] }
> = {
  help: { reads: [[[], {}]] },
  list: { reads: [[[], {}]], refuses: [[['x'], /"irori list" takes no arguments/]] },
  routines: { reads: [[[], {}]], refuses: [[['x'], /"irori routines" takes no arguments/]] },
  hosts: {
    reads: [
      [[], {}],
      [['gpu', '/data'], { host: 'gpu', folder: '/data' }],
      [
        ['--add', 'me@gpu', '--name', 'GPU', '--port', '2222'],
        { add: { destination: 'me@gpu', name: 'GPU', port: 2222 } },
      ],
    ],
    refuses: [
      [['gpu', 'a', 'b'], /at most an SSH host/],
      [['gpu', '--name', 'x'], /go with --add/],
      [['--add', 'me@gpu', '--port', '0'], /--port is a number/],
    ],
  },
  clone: {
    reads: [
      [
        ['octo/notes', '--name', 'Notes', '--folder=n'],
        { url: 'https://github.com/octo/notes.git', name: 'Notes', folder: 'n' },
      ],
      [
        ['octo/notes', '--branch', 'drafts/2026', '--host', 'gpu'],
        { url: 'https://github.com/octo/notes.git', branch: 'drafts/2026', host: 'gpu' },
      ],
    ],
    refuses: [
      [['octo/notes', '--branch=main..dev'], /--branch is not a branch name/],
      [['octo/a', '--name'], /--name needs a value/],
      [['octo/a', '--name', '--folder', 'x'], /--name needs a value/],
      [['octo/app', '--layers', 'code'], /--layers lists/],
    ],
  },
  create: {
    reads: [
      [['Thesis', '--category', 'team'], { folder: 'Thesis', category: 'team' }],
      [['Lab', '--host=gpu', '--parent', '/data'], { folder: 'Lab', parent: '/data', host: 'gpu' }],
      [['Dev', '--layers', 'schema,contents'], { folder: 'Dev', layers: ['contents'] }],
    ],
  },
  add: {
    reads: [
      // A preset's name in either language is the preset; any other name is the vault's own.
      [['a', '--category', 'チーム'], { folder: 'a', category: 'team' }],
      [['a', '--category', ' 研究室  '], { folder: 'a', category: '研究室' }],
      [['~/lab', '--host', 'gpu'], { folder: '~/lab', host: 'gpu' }],
      [['.', '--layers', 'knowledge'], { folder: '.', layers: ['Knowledge_Base'] }],
    ],
    refuses: [
      [['a', 'b'], /takes one folder/],
      [['a', '--parent', 'b'], /has no --parent/],
      [['a', '--category', 'x'.repeat(41)], /at most 40 characters/],
      [['a', '--name', 'x', '--name', 'y'], /twice/],
    ],
  },
  connect: {
    reads: [
      [['Notes', '~/Drive'], { vault: 'Notes', folder: '~/Drive', readOnly: false }],
      [['Notes', '~/Drive', '--read-only'], { vault: 'Notes', folder: '~/Drive', readOnly: true }],
      // A GitHub URL connects a repository, read-only unless --editable (ADR 046).
      [
        ['Notes', repository, '--into', '~/Code', '--branch', 'dev'],
        {
          vault: 'Notes',
          folder: repository,
          readOnly: true,
          repository: { into: '~/Code', branch: 'dev' },
        },
      ],
      [
        ['Notes', repository, '--existing', '~/app', '--editable'],
        {
          vault: 'Notes',
          folder: repository,
          readOnly: false,
          repository: { existing: '~/app' },
        },
      ],
    ],
    refuses: [
      [['a'], /a vault and a folder/],
      [['a', 'b', '--read-only=yes'], /no value/],
      [['a', '~/Drive', '--into', 'x'], /--into is for a GitHub repository/],
      [['a', repository, '--read-only'], /--editable/],
      [['a', repository, '--into', 'x', '--existing', 'y'], /not both/],
      [['a', repository, '--into', 'x', '--branch', '-x'], /not a branch name/],
    ],
  },
  disconnect: { reads: [[['Notes', 'drive'], { vault: 'Notes', name: 'drive' }]] },
  connection: {
    reads: [
      [
        ['Lab', 'Drive', '--name', 'Papers', '--read-only'],
        { vault: 'Lab', name: 'Drive', rename: 'Papers', access: 'read-only' },
      ],
    ],
    refuses: [[['Lab', 'Drive'], /needs --name/]],
  },
  strays: {
    reads: [[['Lab', '--adopt', 'Other'], { vault: 'Lab', adopt: 'Other' }]],
    refuses: [
      [['Lab', '--folder', 'x'], /goes with --adopt/],
      [['Lab', '--adopt', 'x', '--remove', 'y'], /not both/],
    ],
  },
  set: {
    reads: [
      [
        ['Notes', '--category', '研究室', '--knowledge-label', '知識'],
        { vault: 'Notes', category: '研究室', labels: { Knowledge_Base: '知識' } },
      ],
      [
        ['.', '--color', 'ai', '--icon', 'flask'],
        { vault: '.', look: { color: 'ai', icon: { kind: 'glyph', glyph: 'flask' } } },
      ],
      [['.', '--icon', '🔥'], { vault: '.', look: { icon: { kind: 'text', text: '🔥' } } }],
      // Schema is always there, so naming it says nothing.
      [['Dev', '--layers', 'schema,contents'], { vault: 'Dev', layers: ['contents'] }],
      [
        ['Dev', '--layers', 'Contents, Knowledge'],
        { vault: 'Dev', layers: ['Knowledge_Base', 'contents'] },
      ],
    ],
    refuses: [
      [['Notes'], /needs --name, --category/],
      [['Notes', '--contents-label', 'x'.repeat(41)], /--contents-label is one line/],
      [['.', '--color', 'pink'], /--color is one of/],
      [['.', '--icon', 'abc'], /--icon is one of/],
      [['Lab', '--icon', 'leaf', '--icon-image', 'a.png'], /not both/],
      // Schema alone is no vault (ADR 078).
      [['Dev', '--layers', 'schema'], /--layers names knowledge, contents or both/],
      [['Dev', '--layers', 'notes'], /--layers lists the layers the vault has/],
      [['Dev', '--own', 'schema'], /--own is knowledge or contents/],
      [['x', '--host', 'gpu'], /has no --host/],
    ],
  },
  layer: {
    reads: [
      [
        ['Notes', 'contents', 'attachments', '--also'],
        { vault: 'Notes', layer: 'contents', folder: 'attachments', also: true },
      ],
      [
        ['Notes', 'knowledge', 'wiki'],
        { vault: 'Notes', layer: 'Knowledge_Base', folder: 'wiki', also: false },
      ],
    ],
    refuses: [
      [['Notes', 'x'], /a vault, knowledge or contents/],
      [['Notes', 'schema', 'x'], /knowledge or contents/],
      [['Notes', 'toString', 'x'], /knowledge or contents/],
      [['Notes', 'knowledge', 'x', '--also'], /contents only/],
    ],
  },
  work: {
    reads: [
      [['Notes', 'Scratch'], { vault: 'Notes', folder: 'Scratch' }],
      [['Notes', '--default'], { vault: 'Notes' }],
    ],
    refuses: [
      [['Notes'], /a vault and a folder, or a vault and --default/],
      [['Notes', 'Scratch', '--default'], /a vault and a folder, or a vault and --default/],
    ],
  },
  workspace: {
    reads: [
      [['Lab', 'Notes', 'Thesis'], { name: 'Lab', vaults: ['Notes', 'Thesis'], leave: false }],
      [['Work', '--rename', 'Lab'], { name: 'Work', vaults: [], leave: false, rename: 'Lab' }],
      [['Work', '--delete'], { name: 'Work', vaults: [], leave: false, delete: true }],
      [['Work', 'A', '--ungroup'], { name: 'Work', vaults: ['A'], leave: false, group: null }],
    ],
    refuses: [
      [[], /a workspace name/],
      [['Work', 'A', '--delete'], /names no vaults/],
      [['Work', '--group', 'G'], /needs the vaults/],
      [['Work', 'A', '--group', 'G', '--leave'], /not several/],
    ],
  },
  remove: {
    reads: [
      [['Notes'], { vault: 'Notes', trash: false }],
      [['Notes', '--trash'], { vault: 'Notes', trash: true }],
    ],
  },
  run: {
    reads: [
      [['Daily mail'], { routine: 'Daily mail' }],
      [['post', '--vault=Product'], { routine: 'post', vault: 'Product' }],
    ],
    refuses: [[[], /"irori run" takes one routine/]],
  },
  stop: { reads: [[['Mail', '--vault', 'Lab'], { routine: 'Mail', vault: 'Lab' }]] },
  skills: {
    reads: [
      [[], { update: false }],
      [['--update'], { update: true }],
    ],
    refuses: [[['x'], /takes no words/]],
  },
  install: {
    reads: [[['Python'], { what: 'python' }]],
    refuses: [[['node'], /installs python/]],
  },
  move: { reads: [[['a.md', 'wiki/'], { note: 'a.md', destination: 'wiki/' }]] },
  copy: { reads: [[['a.md', 'b'], { source: 'a.md', destination: 'b' }]] },
  trash: { reads: [[['a.md'], { note: 'a.md' }]] },
  comment: {
    reads: [
      [
        ['a.md', ' Check this ', '--quote', 'x', '--line', '3'],
        { file: 'a.md', body: 'Check this', quote: 'x', line: 3 },
      ],
    ],
    refuses: [
      [['a.md', 'x', '--line', '3'], /goes with --quote/],
      [['a.md', ' '], /1 to 4000 characters/],
    ],
  },
  resolve: { reads: [[['a.md', 'abc'], { file: 'a.md', id: 'abc' }]] },
  index: {
    reads: [
      [[], {}],
      [['Notes'], { vault: 'Notes' }],
    ],
    refuses: [[['a', 'b'], /at most one vault/]],
  },
  check: {
    reads: [
      [[], {}],
      [['Notes'], { vault: 'Notes' }],
    ],
    refuses: [[['a', 'b'], /at most one vault/]],
  },
  sessions: {
    reads: [
      [[], {}],
      [['0b9c'], { id: '0b9c' }],
    ],
    refuses: [
      [['a', 'b'], /at most one session id/],
      [['--all'], /has no --all/],
    ],
  },
  log: {
    reads: [
      [[], {}],
      [['0b9c'], { id: '0b9c' }],
    ],
    refuses: [[['a', 'b'], /at most one task's id/]],
  },
};

test('each form of the irori command reads its words and options, and refuses what it does not know', () => {
  for (const [kind, { reads, refuses = [] }] of Object.entries(forms)) {
    for (const [words, read] of reads)
      assert.deepEqual(
        parseIroriCommand([kind, ...words]),
        { kind, ...read },
        [kind, ...words].join(' '),
      );
    for (const [words, why] of refuses)
      assert.throws(() => parseIroriCommand([kind, ...words]), why, [kind, ...words].join(' '));
  }
  assert.deepEqual(parseIroriCommand([]), { kind: 'help' });
  assert.deepEqual(parseIroriCommand(['--help']), { kind: 'help' });
  for (const word of ['delete', 'toString'])
    assert.throws(() => parseIroriCommand([word, 'x']), RegExp(`Unknown command "${word}"`));
  for (const argv of ['list', ['list', 'x'.repeat(5000)], Array(21).fill('list')])
    assert.throws(() => parseIroriCommand(argv), /could not be read/);
});

test('a GitHub repository is read from the ways a person writes it, and nothing else becomes an address', () => {
  for (const [written, url] of [
    ['octo/kb', 'https://github.com/octo/kb.git'],
    ['octo/kb.git', 'https://github.com/octo/kb.git'],
    // As a browser's address bar or `git clone` has it, without the scheme or the user.
    ['github.com/octo/kb', 'https://github.com/octo/kb.git'],
    ['www.GitHub.com/octo/kb/', 'https://github.com/octo/kb.git'],
    ['github.com:octo/kb.git', 'git@github.com:octo/kb.git'],
  ])
    assert.equal(githubRepositoryURL(written), url);
  // Passed on as written, for the host to check: a URL, and any other host, option,
  // query or deeper path.
  for (const other of [
    'git@github.com:octo/kb.git',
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
});

test('each standard skill is a package a CLI reads, and names only forms the command has', () => {
  for (const [name, text] of Object.entries(iroriAgentSkills)) {
    assert.equal(parseSkill(name, text).name, name);
    for (const [, form] of text.matchAll(/`irori ([a-z]+)/g))
      // `irori call` hands work over, and is answered before the other forms are read.
      assert.ok(form === 'call' || form in forms, `${name}: irori ${form}`);
  }
  // The guide names the forms that arrange vaults, so the agent knows what it can do.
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
  await assert.rejects(other.addStandardSkills(), /の中にあるフォルダではありません/);
  await assert.rejects(lstat(path.join(outside, 'skills')));
  // A folder not set up has nothing to add to.
  const fresh = new YourAiService(path.join(base, 'fresh-device'), path.join(base, 'fresh'));
  await assert.rejects(
    fresh.addStandardSkills(),
    /irori agent を用意してください|Set up the irori agent first/,
  );
});

test('a standard skill the disk cannot finish is among the missing ones, and one written over stays as it was', async (t) => {
  const base = await temp(t);
  const you = new YourAiService(path.join(base, 'device'), base);
  const { root } = await you.load();
  const names = Object.keys(iroriAgentSkills);
  const skills = path.join(root, '.agents/skills');
  const written = async () =>
    Object.fromEntries(
      await Promise.all(
        (await readdir(skills)).map(async (name) => [
          name,
          await readFile(path.join(skills, name, 'SKILL.md'), 'utf8'),
        ]),
      ),
    );
  const fullAt = (name: string) =>
    fullDisk(t, (file) => path.dirname(file) === path.join(skills, name));
  let room = fullAt(names[1]);
  await assert.rejects(you.create(), { code: 'ENOSPC' });
  room();
  assert.deepEqual((await you.status()).missingSkills, names.slice(1));
  assert.deepEqual((await you.addStandardSkills()).missingSkills, []);
  assert.deepEqual(await written(), iroriAgentSkills);

  const edited = path.join(skills, names[0], 'SKILL.md');
  await writeFile(edited, 'edited');
  room = fullAt(names[0]);
  await assert.rejects(you.replaceStandardSkills([names[0]]), { code: 'ENOSPC' });
  room();
  assert.equal(await readFile(edited, 'utf8'), 'edited');
  await you.replaceStandardSkills([names[0]]);
  assert.deepEqual(await written(), iroriAgentSkills);
});

/** A device whose Git clones `https://github.com/octo/kb.git` from here, once `seed` made it. */
async function device(t: TestContext) {
  // Removed last, after the connections that link into it are closed.
  const base = await mkdtemp(path.join(tmpdir(), 'irori command 日本語 '));
  const remote = path.join(base, 'remote.git');
  const global = path.join(base, 'gitconfig');
  await writeFile(
    global,
    `[user]\n\tname = Git fixture\n\temail = fixture@example.invalid\n[commit]\n\tgpgsign = false\n` +
      // Git for Windows brings a system configuration that would clone with CRLF.
      `[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n` +
      // Git reads `\` in its configuration as an escape, and takes `/` on every system.
      `[url "${remote.replaceAll('\\', '/')}"]\n\tinsteadOf = https://github.com/octo/kb.git\n`,
  );
  const previous = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = global;
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previous;
  });
  const seed = async () => {
    const from = path.join(base, 'seed');
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd });
    await mkdir(from);
    git(from, 'init', '-q');
    await writeFile(path.join(from, 'README.md'), '# KB\n');
    git(from, 'add', '.');
    git(from, 'commit', '-qm', 'seed');
    git(base, 'clone', '-q', '--bare', from, remote);
  };
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  /** What was moved to the system trash. */
  const trashed: string[] = [];
  const cloud = new CloudService(files, async (filename) => {
    trashed.push(filename);
    await rm(filename, { recursive: true });
  });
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
  return { base, files, workspaces, cloud, setup, deps, announced, trashed, parent, seed };
}

test('clone, create and add register a vault once and join it to the request’s workspace, never over a folder already there', async (t) => {
  const { base, files, workspaces, setup, announced, parent, seed } = await device(t);
  await seed();
  const work = await workspaces.save('Work', []);
  const context = { workspaceId: work.id };
  const cloned = await setup.run(['clone', 'octo/kb', '--name', 'Team KB'], base, context);
  assert.match(cloned, /^Registered the vault "Team KB" at .*\(GitHub octo\/kb\)\./);
  assert.match(cloned, /Added it to this workspace/);
  const kb = files.list().find((space) => space.name === 'Team KB')!;
  assert.equal(kb.root, path.join(parent, 'kb'));
  assert.equal(await readFile(path.join(kb.root, 'README.md'), 'utf8'), '# KB\n');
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
  // A new vault, relative to the agent's working folder, with its first commit.
  const created = await setup.run(['create', 'Notes', '--parent', 'mine'], base, context);
  assert.match(created, /^Registered the vault "Notes" at /);
  const notes = files.list().find((space) => space.name === 'Notes')!;
  assert.equal(notes.root, path.join(base, 'mine', 'Notes'));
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
  const added = files.list().find((space) => space.name === 'Plain')!;
  const joined = Object.fromEntries((await workspaces.list()).map((w) => [w.name, w.scopeIds]));
  assert.deepEqual(joined, {
    Work: [kb.scopeId, notes.scopeId, added.scopeId],
    Thesis: [kb.scopeId],
  });
  // A folder taken by something else is not cloned over.
  const taken = path.join(parent, 'taken');
  await mkdir(taken);
  await writeFile(path.join(taken, 'mine.md'), 'mine');
  await rm(kb.root, { recursive: true });
  await assert.rejects(
    setup.run(['clone', 'octo/kb', '--folder', 'taken'], base, context),
    /already exists/,
  );
  assert.deepEqual(await readdir(taken), ['mine.md']);
  await assert.rejects(setup.run(['clone', 'https://gitlab.com/a/b.git'], base), /not a GitHub/);
  assert.equal(files.list().length, 3);
});

test('a new vault whose declaration the disk cannot finish leaves no folder, so the next try takes its name', async (t) => {
  const { base, files, setup, parent } = await device(t);
  const room = fullDisk(t, (file) => path.basename(file) === 'scope.json');
  await assert.rejects(setup.run(['create', 'Notes'], base), { code: 'ENOSPC' });
  room();
  assert.deepEqual(await readdir(parent), []);
  assert.match(await setup.run(['create', 'Notes'], base), /^Registered the vault "Notes" at /);
  assert.deepEqual(
    files.list().map((space) => space.root),
    [path.join(parent, 'Notes')],
  );
});

test('nothing in a session’s work folder, which expires, becomes a vault, a connected folder or a work folder', async (t) => {
  const { base, files, workspaces, cloud, setup } = await device(t);
  const root = path.join(base, 'Notes');
  await mkdir(path.join(root, 'contents'), { recursive: true });
  const notes = await files.register(root, 'Notes', 'personal');
  const scratch = path.join(base, '.irori-sessions', 'one');
  await mkdir(scratch, { recursive: true });
  await symlink(path.join(base, 'Gone'), path.join(root, 'contents', 'lost'));
  for (const argv of [
    ['create', 'Expires', '--parent', 'drafts'],
    ['clone', 'octo/kb', '--parent', '.'],
    ['add', '.'],
    ['connect', 'Notes', '.'],
    ['connect', 'Notes', repository, '--into', '.'],
    ['strays', 'Notes', '--adopt', 'lost', '--folder', '.'],
    ['work', 'Notes', '.'],
  ])
    await assert.rejects(setup.run(argv, scratch), /session work folder expires/, argv.join(' '));
  assert.deepEqual(await readdir(scratch), []);
  assert.deepEqual(
    files.list().map((space) => space.name),
    ['Notes'],
  );
  assert.deepEqual(await cloud.connections(notes.scopeId), []);
  assert.deepEqual(await workspaces.list(), []);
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

test('each form that adds, removes or starts something waits for the person to allow it, and changes nothing when they do not', async (t) => {
  const { base, files, workspaces, cloud, deps, trashed } = await device(t);
  const root = path.join(base, 'Notes');
  const drive = path.join(base, 'Drive');
  await mkdir(path.join(root, 'contents', 'loose'), { recursive: true });
  await mkdir(drive);
  const notes = await files.register(root, 'Notes', 'personal');
  await workspaces.save('Work', [notes.scopeId]);
  const asked: string[] = [];
  const refusing = new AgentSetup({
    ...deps,
    routines: async () => [],
    sessions: async () => path.join(base, 'sessions'),
    skills: {
      standardSkillState: async () => ({ missing: [], changed: [] }),
      addStandardSkills: async () => assert.fail('no skill is added'),
      replaceStandardSkills: async () => assert.fail('no skill is replaced'),
    },
    remote: { hosts: () => [], list: () => [] } as never,
    confirm: async (command, by) => {
      asked.push(`${by}: ${command}`);
      return false;
    },
  });
  const state = async () => ({
    vaults: files.list(),
    workspaces: await workspaces.list(),
    connections: await cloud.connections(notes.scopeId),
    folders: (await readdir(base, { recursive: true })).sort(),
    trashed: [...trashed],
  });
  const before = await state();
  const by = 'Claude Code (irori agent)';
  for (const [argv, where] of [
    // The person is shown the folder a relative path starts from.
    [['clone', 'octo/kb', '--parent', 'mine'], ` (in ${drive})`],
    [['clone', 'octo/kb'], ''],
    [['create', 'Thesis', '--parent', '/data'], ''],
    [['add', '.'], ` (in ${drive})`],
    [['add', '~/Plain'], ''],
    [['connect', 'Notes', '.'], ` (in ${drive})`],
    [['connect', 'Notes', drive], ''],
    [['work', 'Notes', 'Scratch'], ` (in ${drive})`],
    [['remove', 'Notes', '--trash'], ''],
    [['run', 'Mail'], ''],
    [['install', 'python'], ''],
    [['hosts', '--add', 'me@gpu'], ''],
    [['workspace', 'Work', '--delete'], ''],
    [['strays', 'Notes', '--remove', 'loose'], ''],
    [['skills', '--update'], ''],
  ] as [string[], string][]) {
    await assert.rejects(
      refusing.run(argv, drive, { by }),
      new RegExp(`did not allow "irori ${argv[0]}"`),
      argv.join(' '),
    );
    assert.equal(asked.pop(), `${by}: irori ${argv.join(' ')}${where}`);
  }
  assert.deepEqual(await state(), before);
  // What only reads, or changes how irori shows what it has, needs no answer.
  for (const argv of [
    ['list'],
    ['routines'],
    ['sessions'],
    ['hosts'],
    ['strays', 'Notes'],
    ['skills'],
    ['set', 'Notes', '--name', 'Papers'],
    ['workspace', 'Work', '--rename', 'Lab'],
  ])
    await refusing.run(argv, base, { by });
  assert.deepEqual(asked, []);
});

test('connect clones a GitHub repository into contents, and clones it again for its record elsewhere', async (t) => {
  const { base, files, setup, deps, seed } = await device(t);
  await seed();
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
  // A junction on Windows may name its folder with a final `\`.
  const leads = async () => path.resolve(path.dirname(link), await readlink(link));
  assert.equal(await leads(), path.join(code, 'kb'));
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
  assert.equal(await leads(), path.join(elsewhere, 'kb'));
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
  // A connected folder whose drive is not mounted yet waits rather than failing.
  const drive = path.join(base, 'Drive');
  await mkdir(drive);
  await setup.run(['connect', 'Notes', drive, '--name', 'Later'], base);
  await rm(drive, { recursive: true });
  assert.match(await setup.run(['list'], base), /contents\/Later \(waiting for its folder\)/);
});

test('list goes on past a vault whose folder is gone', async (t) => {
  const { base, files, setup } = await device(t);
  for (const name of ['Gone', 'Notes']) {
    await mkdir(path.join(base, name));
    await files.register(path.join(base, name), name);
  }
  await rm(path.join(base, 'Gone'), { recursive: true });
  const listed = await setup.run(['list'], base);
  for (const name of ['Gone', 'Notes'])
    assert.match(listed, new RegExp(`^- ${name}: folder `, 'm'));
});

test('workspace makes, fills, renames, groups and deletes a workspace, and its vaults stay', async (t) => {
  const { base, files, workspaces, setup } = await device(t);
  for (const name of ['Lab', 'Notes']) {
    await mkdir(path.join(base, name));
    await files.register(path.join(base, name), name);
  }
  const { id: workspaceId } = await workspaces.save('Work', []);
  const context = { workspaceId };
  const made = await setup.run(['workspace', 'Thesis', 'Lab', 'Notes'], base, context);
  assert.match(made, /^Made the workspace "Thesis" holds Lab, Notes\./);
  assert.match(made, /from the start screen/);
  for (const [argv, said] of [
    [['workspace', 'Thesis', 'Notes', '--leave'], /^The workspace "Thesis" holds Lab\./],
    [
      ['workspace', 'Work', 'Lab', 'Notes'],
      /holds Lab, Notes\.\nIt is the workspace this request came from/,
    ],
    [['workspace', 'Work', '--rename', 'Research'], /to "Research"/],
    [
      ['workspace', 'Research', 'Lab', 'Notes', '--group', 'Writing'],
      /groups its vaults as: Writing \(Lab, Notes\)/,
    ],
    [['workspace', 'Research', 'Notes', '--ungroup'], /Writing \(Lab\)\./],
  ] as [string[], RegExp][])
    assert.match(await setup.run(argv, base, context), said, argv.join(' '));
  const listed = await setup.run(['list'], base, context);
  assert.match(listed, /^Workspaces:$/m);
  assert.match(listed, /^- Research: Lab, Notes$/m);
  assert.match(listed, /^- Thesis: Lab$/m);
  assert.match(listed, /This request came from the workspace "Research"\./);
  for (const [argv, why] of [
    [['workspace', 'Thesis', 'Notes', '--group', 'G'], /not in the workspace "Thesis"/],
    [['workspace', 'Nowhere', 'Notes', '--leave'], /no workspace/],
    [['workspace', 'Nowhere', '--delete'], /no workspace named/],
  ] as [string[], RegExp][])
    await assert.rejects(setup.run(argv, base), why, argv.join(' '));
  assert.match(
    await setup.run(['workspace', 'Research', '--delete'], base),
    /Deleted the workspace/,
  );
  assert.deepEqual(
    (await workspaces.list()).map((item) => item.name),
    ['Thesis'],
  );
  assert.equal(files.list().length, 2);
});

test('move and copy take a file into another vault’s folder, and a move says how many links it breaks', async (t) => {
  const { base, files, deps } = await device(t);
  const [lab, notes] = ['Lab', 'Notes'].map((name) => path.join(base, name));
  for (const root of [lab, notes]) {
    await mkdir(path.join(root, 'papers'), { recursive: true });
    await files.register(root, path.basename(root));
  }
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
  await setup.run(['copy', 'Lab/papers/p.md', 'Notes/papers'], base);
  assert.equal(await readFile(path.join(lab, 'papers', 'p.md'), 'utf8'), '# Paper\n');
  assert.equal((await readdir(path.join(notes, 'papers'))).length, 2);
  // Into another vault's folder, or its root, a move keeps the name.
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
});

test('connection renames a connected folder and makes it read-only; strays lists what no connection names, adopts it or moves it to the trash', async (t) => {
  const { base, files, setup, deps, trashed } = await device(t);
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
  assert.deepEqual(trashed, [path.join(root, 'contents', 'loose')]);
  // The adopted link is no stray now, and what it leads to is where it was.
  assert.doesNotMatch(await setup.run(['strays', 'Lab'], base), /Other|loose/);
  assert.ok((await lstat(other)).isDirectory());
});

test('stop ends a running routine, install prepares uv, and skills adds the missing standard skills, over the person’s edits only with --update', async (t) => {
  const { base, workspaces, deps } = await device(t);
  const saved = await workspaces.save('Work', []);
  const stopped: string[] = [];
  let installs = 0;
  const you = new YourAiService(path.join(base, 'you-device'), path.join(base, 'you'));
  const created = await you.create();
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
});

test('add declares the layers chosen for a vault, and one already declared keeps its own', async (t) => {
  const { base, files, setup } = await device(t);
  // A repository of code becomes a workspace vault in one step.
  const code = path.join(base, 'Code');
  await mkdir(path.join(code, 'src'), { recursive: true });
  await setup.run(['add', code, '--layers', 'schema,contents'], base);
  assert.deepEqual(files.list()[0].layers, ['contents']);
  // No category unless one is given: the list names none.
  const listed = await setup.run(['list'], base);
  assert.match(listed, /- Code: .*no Knowledge layer; own files in Contents/);
  assert.doesNotMatch(listed, /- Code: .*category/);
  await setup.run(['remove', 'Code'], base);
  await setup.run(['add', code, '--layers', 'schema,knowledge'], base);
  assert.deepEqual(
    files.list().map(({ name, layers }) => [name, layers]),
    [['Code', ['contents']]],
  );
});

test('set and layer change what a vault declares; files stay, but for a knowledge folder that moves with its links', async (t) => {
  const { base, files, setup } = await device(t);
  // An Obsidian-like vault: notes in wiki/, attachments beside them, code apart.
  const vault = path.join(base, 'Vault');
  for (const folder of ['wiki', 'attachments', 'code', '.obsidian'])
    await mkdir(path.join(vault, folder), { recursive: true });
  await writeFile(path.join(vault, 'wiki', 'a.md'), '# A\n');
  await writeFile(path.join(vault, 'AGENTS.md'), 'See [A](wiki/a.md).\n');
  await setup.run(['add', vault], base);
  const { scopeId } = files.list()[0];
  const declared = async () =>
    JSON.parse(await readFile(path.join(vault, '.irori', 'scope.json'), 'utf8'));
  const steps = async (cases: [argv: string[], said: RegExp][]) => {
    for (const [argv, said] of cases)
      assert.match(await setup.run(argv, base), said, argv.join(' '));
  };
  await steps([
    // A folder the vault has becomes knowledge as it is, and contents beside the contents
    // folder stays in place; the contents folder is not there yet, so it is only named.
    [
      ['layer', 'Vault', 'knowledge', 'wiki'],
      /knowledge folder of the vault "Vault" is now "wiki"; nothing was moved/,
    ],
    [
      ['layer', 'Vault', 'contents', 'attachments', '--also'],
      /"attachments" is contents of the vault "Vault" too/,
    ],
    [
      ['layer', 'Vault', 'contents', 'materials'],
      /contents folder of the vault "Vault" is now "materials"/,
    ],
    [
      ['set', 'Vault', '--name', 'Research', '--category', '研究室', '--contents-label', '資料'],
      /^The vault is now "Research", category 研究室, with its layers shown as "Knowledge" and "資料"\./,
    ],
    [
      ['list'],
      /- Research: .*category 研究室; knowledge "wiki"; contents "materials", "attachments"/,
    ],
  ]);
  // What cannot be contents of its own leaves the declaration as it was.
  const refused: [folder: string, reason: RegExp][] = [
    ['wiki', /別の層と重なって|another layer's/],
    ['missing', /vault の中のフォルダではありません|is not a folder in the vault/],
    ['.obsidian', /先頭に \. を|cannot start with a dot/],
  ];
  for (const [folder, reason] of refused)
    await assert.rejects(
      setup.run(['layer', 'Research', 'contents', folder, '--also'], base),
      reason,
      folder,
    );
  const first = await declared();
  assert.equal(first.knowledge, 'wiki');
  assert.deepEqual(first.contents, ['materials', 'attachments']);
  assert.equal(files.get(scopeId).labels?.contents, '資料');
  assert.equal(await readFile(path.join(vault, 'wiki', 'a.md'), 'utf8'), '# A\n');

  // The vault's own files are Contents in a vault without Knowledge, or by choice (ADR 071).
  const layerOf = async (name: string) =>
    (await files.entries(scopeId, '')).find((entry) => entry.path === name)?.layer;
  await steps([
    [
      ['set', 'Research', '--layers', 'schema,contents'],
      /with the layers Schema, Contents \(a Container\), its own files in Contents\./,
    ],
    [['list'], /- Research: .*container: no Knowledge layer; own files in Contents/],
  ]);
  assert.deepEqual((await declared()).layers, ['contents']);
  assert.equal(await layerOf('code'), 'contents');
  await assert.rejects(
    setup.run(['layer', 'Research', 'knowledge', 'wiki'], base),
    /has no Knowledge layer|Knowledge 層がありません/,
  );
  await steps([
    [
      ['set', 'Research', '--layers', 'schema,knowledge,contents'],
      /with the layers Schema, Knowledge, Contents \(a Vault\), its own files in Knowledge\./,
    ],
    [['set', 'Research', '--own', 'contents'], /its own files in Contents\./],
  ]);
  // All three layers again: the declaration keeps no field for it.
  assert.equal((await declared()).layers, undefined);
  assert.equal(files.get(scopeId).rootLayer, 'contents');
  assert.equal(await layerOf('code'), 'contents');
  assert.equal(await layerOf('wiki'), 'Knowledge_Base');
  await steps([[['set', 'Research', '--own', 'knowledge'], /own files in Knowledge/]]);
  assert.equal(files.get(scopeId).rootLayer, undefined);

  // A knowledge folder there is moves to one that is not, or to the root, with its links.
  assert.equal(
    await setup.run(['layer', 'Research', 'knowledge', 'notes'], base),
    'Renamed the knowledge folder of the vault "Research" from "wiki" to "notes", and rewrote 1 links in 1 files.',
  );
  assert.equal(await readFile(path.join(vault, 'AGENTS.md'), 'utf8'), 'See [A](notes/a.md).\n');
  assert.equal(await readFile(path.join(vault, 'notes', 'a.md'), 'utf8'), '# A\n');
  await steps([
    [
      ['layer', 'Research', 'knowledge', '.'],
      /from "notes" to the vault's root, and rewrote 1 links/,
    ],
    [
      ['layer', 'Research', 'knowledge', '.'],
      /knowledge folder of the vault "Research" is the vault's root already/,
    ],
  ]);

  // An image becomes the vault's icon; anything else does not.
  const png = path.join(base, 'icon.png');
  await writeFile(png, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]));
  await steps([[['set', 'Research', '--icon-image', png], /icon an image/]]);
  const icon = files.get(scopeId).appearance?.icon;
  assert.ok(icon?.kind === 'image');
  assert.ok((await stat(path.join(vault, icon.path))).isFile());
  await writeFile(path.join(base, 'not.png'), 'text');
  await assert.rejects(
    setup.run(['set', 'Research', '--icon-image', path.join(base, 'not.png')], base),
    /PNG/,
  );
});

test('disconnect and remove take a folder or a vault out of irori and leave its files; only --trash sends the vault’s to the trash', async (t) => {
  const { base, files, workspaces, setup, deps, announced } = await device(t);
  const vault = path.join(base, 'Lab');
  const drive = path.join(base, 'Drive');
  await mkdir(vault);
  await mkdir(drive);
  await writeFile(path.join(vault, 'a.md'), '# A\n');
  await writeFile(path.join(drive, 'x.txt'), 'x');
  const lab = await files.register(vault, 'Lab');
  const work = await workspaces.save('Work', [lab.scopeId]);
  await workspaces.save('Thesis', [lab.scopeId]);
  const context = { workspaceId: work.id };
  await setup.run(['connect', 'Lab', drive, '--name', 'drive'], base);
  assert.match(await setup.run(['list'], base), /connected contents\/drive \(mounted\)/);
  assert.match(
    await setup.run(['disconnect', 'Lab', 'contents/drive'], base),
    /^Took contents\/drive out of the vault "Lab"/,
  );
  await assert.rejects(lstat(path.join(vault, 'contents', 'drive')), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(drive, 'x.txt'), 'utf8'), 'x');
  await assert.rejects(setup.run(['disconnect', 'Lab', 'drive'], base), /no connected folder/);

  // A device without a trash takes nothing out for --trash.
  await assert.rejects(setup.run(['remove', 'Lab', '--trash'], base), /trash is not available/);
  assert.equal(files.list().length, 1);
  const removed = await setup.run(['remove', 'Lab'], base, context);
  assert.match(removed, /^Removed the vault "Lab" from this computer/);
  assert.equal(await readFile(path.join(vault, 'a.md'), 'utf8'), '# A\n');
  assert.deepEqual(files.list(), []);
  assert.deepEqual(
    (await workspaces.list()).map((item) => item.scopeIds),
    [[], []],
  );
  assert.deepEqual(announced.at(-1)?.workspace?.scopeIds, []);
  // Adding brings it back.
  assert.match(await setup.run(['add', vault], base), /^Registered the vault "Lab"/);

  // The host moves a vault's folder to the trash, and hears of it only from the flag.
  const taken: boolean[] = [];
  const host = new AgentSetup({
    ...deps,
    remove: async (_scopeId, trash) => void taken.push(trash),
  });
  await host.run(['remove', 'Lab'], base);
  await host.run(['remove', 'Lab', '--trash'], base);
  assert.deepEqual(taken, [false, true]);
});

test('what moves or sorts a vault’s files waits while its own agent runs; its name does not', async (t) => {
  const { base, files, cloud, setup, deps } = await device(t);
  const vault = path.join(base, 'Lab');
  await mkdir(path.join(vault, 'contents', 'loose'), { recursive: true });
  const { scopeId } = await files.register(vault, 'Lab');
  await mkdir(path.join(base, 'Drive'));
  await setup.run(['connect', 'Lab', 'Drive'], base);
  const busy = new AgentSetup({ ...deps, running: (id) => id === scopeId });
  const state = async () => ({
    vault: files.get(scopeId),
    connections: await cloud.connections(scopeId),
    contents: (await readdir(path.join(vault, 'contents'))).sort(),
  });
  const before = await state();
  for (const argv of [
    ['remove', 'Lab'],
    ['layer', 'Lab', 'contents', 'other'],
    ['set', 'Lab', '--layers', 'contents'],
    ['set', 'Lab', '--own', 'contents'],
    ['disconnect', 'Lab', 'Drive'],
    ['connection', 'Lab', 'Drive', '--read-only'],
    ['strays', 'Lab', '--remove', 'loose'],
  ])
    await assert.rejects(busy.run(argv, base), /own agent running/, argv.join(' '));
  assert.deepEqual(await state(), before);
  // ADR 020 D5.
  assert.match(await busy.run(['set', 'Lab', '--name', 'Research'], base), /"Research"/);
});

/** Two vaults, and a host that records what reached a note, a comment or an index of them. */
async function twoVaults(t: TestContext) {
  const made = await device(t);
  const { base, files, deps } = made;
  const mine = path.join(base, 'Mine');
  const other = path.join(base, 'Other');
  for (const root of [mine, other]) {
    await mkdir(path.join(root, 'Knowledge_Base', 'wiki'), { recursive: true });
    await writeFile(path.join(root, 'Knowledge_Base', 'a.md'), '# A\n');
  }
  const own = await files.register(mine, 'Mine', 'personal');
  await files.register(other, 'Other', 'personal');
  const reached: string[][] = [];
  const setup = new AgentSetup({
    ...deps,
    running: () => true,
    moveNote: async (scopeId, from, to) => {
      reached.push(['move', scopeId, from, to]);
      return { path: to, links: { notes: 1, links: 2, skipped: [] } };
    },
    copyEntry: async (scopeId, from) => {
      reached.push(['copy', scopeId, from]);
      return {} as never;
    },
    trashNote: async (scopeId, notePath) => void reached.push(['trash', scopeId, notePath]),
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
      reached.push(['index', scopeId]);
      return { bundle: true, pages: 1, written: ['Knowledge_Base/index.md'] };
    },
    checkOntology: async (scopeId) => {
      reached.push(['check', scopeId]);
      return scopeId === own.scopeId ? differing : { declared: false };
    },
  });
  return { ...made, mine, other, own, setup, reached };
}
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

test('a vault agent’s command reaches its own vault alone, and the irori agent’s only the vaults handed to its request', async (t) => {
  const { base, files, setup, mine, other, own, reached } = await twoVaults(t);
  const vault = { vault: own.scopeId };
  // Forms that arrange vaults, start routines or hand work over are the irori agent's.
  for (const argv of [
    ['clone', 'octo/kb'],
    ['create', 'New'],
    ['add', other],
    ['hosts'],
    ['workspace', 'Lab', 'Mine'],
    ['remove', 'Mine'],
    ['run', 'x'],
    ['stop', 'x'],
    ['skills'],
    ['install', 'python'],
    ['call', 'vault-other', 'Tidy the inbox.'],
  ])
    await assert.rejects(setup.run(argv, mine, vault), /is the irori agent's/, argv[0]);
  // The irori agent's `irori call` comes here only from a request that hands no vault.
  await assert.rejects(
    setup.run(['call', 'vault-other', 'Tidy the inbox.'], mine),
    /this request hands none/,
  );

  // Another vault, by its name or by a path in it.
  const [here, there] = [mine, other].map((root) => path.join(root, 'Knowledge_Base', 'a.md'));
  const before = files.list();
  for (const argv of [
    ['set', 'Other', '--name', 'X'],
    ['layer', 'Other', 'knowledge', 'wiki'],
    ['work', 'Other', '--default'],
    ['connect', 'Other', base],
    ['disconnect', 'Other', 'x'],
    ['connection', 'Other', 'x', '--read-only'],
    ['strays', 'Other'],
    ['index', 'Other'],
    ['check', 'Other'],
    ['move', there, 'b.md'],
    ['move', here, path.join(other, 'b.md')],
    ['copy', there, mine],
    ['copy', here, other],
    ['trash', there],
    ['comment', there, 'hi'],
    ['resolve', there, 'x'],
  ]) {
    await assert.rejects(setup.run(argv, mine, vault), /is not yours/, argv.join(' '));
    await assert.rejects(
      setup.run(argv, mine, { handedScopes: [own.scopeId] }),
      /was not handed to this request/,
      argv.join(' '),
    );
  }
  assert.deepEqual(files.list(), before);
  assert.deepEqual(reached, []);

  assert.match(await setup.run(['help'], mine, vault), /You are a vault agent/);
  const listed = await setup.run(['list'], mine, vault);
  assert.match(listed, /^Your vault:\n- Mine: folder /);
  assert.doesNotMatch(listed, /Other|Workspaces|New vaults/);
});

test('a vault agent moves, trashes, comments on, indexes and checks its own notes through irori, during its own run', async (t) => {
  const { base, files, setup, mine, own, reached } = await twoVaults(t);
  const context = { vault: own.scopeId, by: 'Codex (vault agent)' };
  const run = (...argv: string[]) => setup.run(argv, mine, context);
  // Its own look changes too, and an icon keeps the color.
  assert.match(
    await run('set', '.', '--color', 'ai', '--icon', 'flask'),
    /color ai, icon flask\.$/,
  );
  await run('set', '.', '--icon', '🔥');
  assert.deepEqual(files.get(own.scopeId).appearance, {
    color: 'ai',
    icon: { kind: 'text', text: '🔥' },
  });

  // A folder as destination keeps the note's name.
  assert.match(
    await run('move', 'Knowledge_Base/a.md', 'Knowledge_Base/wiki'),
    /^Moved Knowledge_Base\/a\.md to Knowledge_Base\/wiki\/a\.md in the vault "Mine", and rewrote 2 links in 1 notes\./,
  );
  assert.match(await run('trash', 'Knowledge_Base/a.md'), /irori's trash/);

  // Comments are signed as the agent and resolved by id.
  const added = await run(
    'comment',
    'Knowledge_Base/a.md',
    'Source?',
    '--quote',
    '# A',
    '--line',
    '1',
  );
  const id = /^Left comment ([0-9a-f]+) on Knowledge_Base\/a\.md; it has 1 comment now\.$/.exec(
    added,
  )![1];
  const saved = JSON.parse(
    await readFile(path.join(mine, '.irori/comments/Knowledge_Base/a.md.json'), 'utf8'),
  );
  assert.equal(saved.comments[0].by, 'Codex (vault agent)');
  assert.equal(saved.comments[0].quote, '# A');
  await assert.rejects(run('resolve', 'Knowledge_Base/a.md', 'nope'), /has no comment nope/);
  assert.match(await run('resolve', 'Knowledge_Base/a.md', id), /0 left/);

  // Without a name, the index and the check are its own vault's.
  assert.match(await run('index'), /Wrote 1 index files for 1 pages in the vault "Mine"/);
  assert.equal(
    await run('check'),
    'Checked 3 pages of the vault "Mine" against .property/property.json (1 types, 1 relations). 2 differ:\n' +
      '- Knowledge_Base/a.md: the relation "depends_on" is not declared; use "uses" instead.\n' +
      '- Knowledge_Base/b.md: the relation "about" points at "a.md", a page of type "concept", which it may not point at.\n' +
      'Change the page, not the declaration: .property/property.json changes only when the person agrees.',
  );
  assert.deepEqual(reached, [
    ['move', own.scopeId, 'Knowledge_Base/a.md', 'Knowledge_Base/wiki/a.md'],
    ['trash', own.scopeId, 'Knowledge_Base/a.md'],
    ['index', own.scopeId],
    ['check', own.scopeId],
  ]);
  // The irori agent names any vault, or stands in it.
  assert.match(await setup.run(['index', 'Other'], base), /"Other"/);
  assert.match(await setup.run(['check', 'Other'], base), /"Other" declares no ontology/);
  assert.match(await setup.run(['index'], mine), /"Mine"/);
  for (const form of ['index', 'check'])
    await assert.rejects(setup.run([form], base), /Name the vault: "irori \w+ <vault>"/);
});

test(
  'an agent’s CLI has the irori command: the irori agent’s for its workspace, a vault agent’s for its own vault (protocol fixture)',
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
    const scratch = path.join(
      await realpath(home),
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
    // It is told of the command (ADR 039).
    const introduced = asked.find((call) => call.type === 'prompt').message as string;
    assert.ok(introduced.includes(vaultCommandPreamble), introduced);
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
  // The log of each, as a task begun in that conversation alone.
  const logs = new WorkLog(path.join(base, 'home', 'irori', 'logs'));
  const run = (id: string, request: string) => ({
    type: 'run' as const,
    at: '2026-12-01T10:05:00.000Z',
    runId: randomUUID(),
    session: {
      id,
      title: 'Codex で話したこと',
      agent: 'codex' as const,
      model: null,
      owner: { kind: 'irori-agent' as const, id: randomUUID(), name: 'irori' },
    },
    request,
    outcome: 'completed' as const,
    changes: [],
  });
  for (const id of all) await logs.append(id, run(id, 'まとめる'));
  await assert.rejects(new AgentSetup(deps).run(['sessions'], base), /not available here/);
  await assert.rejects(new AgentSetup(deps).run(['log'], base), /not available here/);
  const setup = new AgentSetup({ ...deps, sessions: async () => folder, logs: () => logs });
  const check = async (context: Parameters<AgentSetup['run']>[2], visible: string[]) => {
    const list = await setup.run(['sessions'], base, context);
    assert.ok(!list.includes(folder));
    const logged = await setup.run(['log'], base, context);
    for (const id of all) {
      assert.equal(list.includes(id), visible.includes(id), id);
      assert.equal(logged.includes(id), visible.includes(id), id);
      const log = setup.run(['log', id], base, context);
      if (visible.includes(id)) assert.match(await log, /· run\n[^]*> まとめる/);
      else await assert.rejects(log, /No work log/);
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
  // A task with sessions of two places is read as far as its sessions are.
  await logs.append(foreign, run(local, '手伝う'));
  await logs.append(foreign, { type: 'closed', at: '2026-12-01T10:06:00.000Z' });
  const shared = await setup.run(['log', foreign], base, { workspaceId: workspace.id });
  assert.match(shared, /> 手伝う/);
  assert.doesNotMatch(shared, /まとめる|closed/);
  await assert.rejects(setup.run(['log', '../x'], base, { workspaceId: workspace.id }), /No work/);
  await writeFile(path.join(logs.folder, `${foreign}.md`), '');
  await check({ handedScopes: [member.id] }, [unscoped]);
  await assert.rejects(
    setup.run(['sessions'], base, { workspaceId: randomUUID() }),
    /not available here/,
  );
  assert.match(await setup.run(['help'], base, { vault: randomUUID() }), /irori sessions \[<id>\]/);
});
