import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SshConfigHost } from '../src/domain/remote-hosts';
import { readSshConfigHosts, systemSshConfig } from '../src/host/ssh-config';

/** A home folder with an ssh configuration, and no system file unless one is named. */
async function home(t: TestContext, files: Record<string, string>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'irori ssh config '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  return dir;
}
const read = (dir: string, system: string | null = null) =>
  readSshConfigHosts({ home: dir, system });

test('the names of Host lines are the hosts offered: no pattern, nothing twice, and nothing ssh could read as an option', async (t) => {
  const cases: { says: string; config: string; listed: SshConfigHost[] }[] = [
    {
      says: 'each name of a line, with what its block says of it',
      config:
        '# my machines\nHost gpu1\n  HostName gpu1.lab.example.com\n  User taro\n  Port 2222\n\n' +
        'Host box-a box-b\n    hostname %h.internal\n    user=hanako\nHost bare\n',
      listed: [
        { alias: 'gpu1', hostName: 'gpu1.lab.example.com', user: 'taro', port: 2222 },
        { alias: 'box-a', hostName: 'box-a.internal', user: 'hanako' },
        { alias: 'box-b', hostName: 'box-b.internal', user: 'hanako' },
        { alias: 'bare' },
      ],
    },
    {
      says: 'a name among patterns, and neither a wildcard nor a negation',
      config: 'Host *.example.com !bad.example.com jump\n  User jumper\nHost node?\n',
      listed: [{ alias: 'jump', user: 'jumper' }],
    },
    { says: 'no name its own line refuses', config: 'Host gone !gone\n', listed: [] },
    {
      says: 'a name of two lines once, where it stands first',
      config: 'Host twice\n  User first\nHost other twice\n  User second\n',
      listed: [
        { alias: 'twice', user: 'first' },
        { alias: 'other', user: 'second' },
      ],
    },
    {
      says: 'no name that ssh would read as an option',
      config: 'Host -oProxyCommand=evil ok\n',
      listed: [{ alias: 'ok' }],
    },
    {
      says: 'no name that is not one plain word',
      config: 'Host "has space"\nHost a;b\n',
      listed: [],
    },
    {
      says: 'no port that ssh would refuse',
      config: 'Host one\n  Port notaport\n  Port 70000\n',
      listed: [{ alias: 'one' }],
    },
  ];
  for (const { says, config, listed } of cases)
    assert.deepEqual(await read(await home(t, { '.ssh/config': config })), listed, says);
});

test(
  'a pattern with many stars is matched at once, however it fails',
  { timeout: 20000 },
  async (t) => {
    // A matcher that goes back over every star would take minutes for this one.
    const name = 'a'.repeat(40);
    const dir = await home(t, {
      '.ssh/config': `Host ${name}\n  User ok\nHost ${'*a'.repeat(20)}b\n  Port 2222\n`,
    });
    assert.deepEqual(await read(dir), [{ alias: name, user: 'ok' }]);
  },
);

test('what is shown of each host is what ssh itself would use for it', async (t) => {
  // `ssh -F` still looks in the real ~/.ssh for a file named without a folder, so each is
  // named in full, in a folder without a space.
  const dir = await mkdtemp(path.join(tmpdir(), 'irori-ssh-g-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const at = (name: string) => path.join(dir, '.ssh', name);
  const files: Record<string, string> = {
    config: [
      `Include ${at('first')}`,
      'Host last',
      `  Include ${at('inside')}`,
      '  User outer',
      'Host *.lab !old.lab',
      `  Include ${at('lab')}`,
      '  Port 2200',
      'Host an?',
      '  Port 2024',
      'Host a.lab old.lab jump',
      '  User later',
      'Match all',
      `  Include ${at('shared')}`,
      'Host other',
      // Included a second time, it adds nothing.
      `  Include ${at('shared')}`,
      'Host *',
      `  Include ${at('everyone')}`,
      '  User everyone',
      '  HostName %h.example.com',
      '  Port 2022',
      'Host after',
      '  User too-late',
    ].join('\n'),
    first: 'Host one two\n  HostName=10.0.0.%h\nHost two\n  User "second"\n',
    // Before its own first Host line an included file speaks of the block it stands in.
    inside:
      'Port 2222\nHost within\n  User inner\nHost last\n  HostName last.example.com\nHost *\n  User inner-star\n',
    lab: 'Host gpu.lab\n  User labber\nHost old.lab elsewhere\n  User unreached\n',
    shared: 'Host shared\n  Port 2023\n',
    everyone: 'Host any\n  HostName any.host.example.com\n',
  };
  // ssh refuses an included file that others may write, which a umask of 002 would make it.
  await mkdir(path.join(dir, '.ssh'), { mode: 0o700 });
  for (const [name, text] of Object.entries(files))
    await writeFile(at(name), `${text}\n`, { mode: 0o600 });
  const everyone = (alias: string) => ({
    alias,
    hostName: `${alias}.example.com`,
    user: 'everyone',
    port: 2022,
  });
  // `within`, `old.lab` of the file `lab` and `elsewhere` stand where ssh never reads for them.
  const shown: SshConfigHost[] = [
    { ...everyone('one'), hostName: '10.0.0.one' },
    { ...everyone('two'), hostName: '10.0.0.two', user: 'second' },
    { alias: 'last', hostName: 'last.example.com', user: 'inner-star', port: 2222 },
    { ...everyone('gpu.lab'), user: 'labber', port: 2200 },
    { ...everyone('a.lab'), user: 'later', port: 2200 },
    { ...everyone('old.lab'), user: 'later' },
    { ...everyone('jump'), user: 'later' },
    { ...everyone('shared'), port: 2023 },
    everyone('other'),
    { ...everyone('any'), hostName: 'any.host.example.com', port: 2024 },
    everyone('after'),
  ];
  assert.deepEqual(await read(dir), shown);
  // Said before any Host line, a value is every host's.
  const top = await home(t, { '.ssh/config': 'Port 2022\nHost one\n  Port 22\nHost two\n' });
  assert.deepEqual(await read(top), [
    { alias: 'one', port: 2022 },
    { alias: 'two', port: 2022 },
  ]);
  // `ssh` is the judge of the list above, where there is one that answers.
  if (spawnSync('ssh', ['-G', 'localhost'], { encoding: 'utf8' }).status !== 0)
    return t.diagnostic('not compared with ssh: none here answers -G');
  for (const host of shown) {
    const said = spawnSync('ssh', ['-G', '-F', at('config'), '--', host.alias], {
      encoding: 'utf8',
    });
    assert.equal(said.status, 0, said.stderr);
    const value = (key: string) =>
      new RegExp(`^${key} (.*)$`, 'm').exec(said.stdout)?.[1] ?? assert.fail(`no ${key}`);
    assert.deepEqual(host, {
      alias: host.alias,
      hostName: value('hostname'),
      user: value('user'),
      port: Number(value('port')),
    });
  }
});

test('a configuration written on Windows reads the same: a byte-order mark, CRLF, quotes and =', async (t) => {
  const dir = await home(t, {
    '.ssh/config':
      '\uFEFFHost "quoted"\r\n  HostName = "host.example.com"\r\n  USER\tme # trailing words\r\n\r\nHost=eq\r\n  Port=22022\r\n',
  });
  assert.deepEqual(await read(dir), [
    { alias: 'quoted', hostName: 'host.example.com', user: 'me' },
    { alias: 'eq', port: 22022 },
  ]);
});

test('what a Match may or may not set is not shown, and Match all is every host’s', async (t) => {
  const dir = await home(t, {
    '.ssh/config': [
      'Host a',
      '  HostName a.example.com',
      'Match host a.example.com exec "true"',
      '  User conditional',
      '  Include matched',
      'Match final all',
      '  Port 2200',
      'Host b',
      '  User bee',
      '  HostName b.example.com',
    ].join('\n'),
    '.ssh/matched': 'Host inner\n  HostName inner.example.com\n',
  });
  // The Match names no host of its own. Whether its user or a later one is used cannot be
  // told here, so none is shown; the address of `inner` hangs on the same Match.
  assert.deepEqual(await read(dir), [
    { alias: 'a', hostName: 'a.example.com', port: 2200 },
    { alias: 'inner', port: 2200 },
    { alias: 'b', hostName: 'b.example.com', port: 2200 },
  ]);
});

test('included files are read where ssh looks for them, in order, and reading ends whatever they name', async (t) => {
  const dir = await home(t, {
    '.ssh/config': [
      'Include config.d/*.conf',
      'Include ~/.ssh/extra "spaced name"',
      'Include missing-file nowhere/* a-folder',
      'Host plain',
    ].join('\n'),
    '.ssh/config.d/20-work.conf': 'Host work\n  HostName work.example.com\n',
    // A file named without a folder is in ~/.ssh, whichever file names it.
    '.ssh/config.d/10-home.conf': 'Include nested\nHost home\n',
    '.ssh/config.d/ignored.txt': 'Host not-read\n',
    '.ssh/config.d/.hidden.conf': 'Host hidden\n',
    // It includes the file that includes it, and itself.
    '.ssh/nested': 'Include config nested\nHost deep\n',
    '.ssh/extra': 'Host extra\n',
    '.ssh/spaced name': 'Host spaced\n',
    '.ssh/a-folder/placeholder': 'Host not-a-file\n',
  });
  assert.deepEqual(await read(dir), [
    { alias: 'deep' },
    { alias: 'home' },
    { alias: 'work', hostName: 'work.example.com' },
    { alias: 'extra' },
    { alias: 'spaced' },
    { alias: 'plain' },
  ]);
  assert.deepEqual(await read(await home(t, {})), [], 'no configuration');
  const folder = await home(t, { '.ssh/config/placeholder': '' });
  assert.deepEqual(await read(folder), [], 'a folder in its place');
});

test("the system's file is read after the person's, and its hosts come after theirs", async (t) => {
  const dir = await home(t, {
    '.ssh/config': 'Host mine\n  User me\n',
    'etc/ssh_config': 'Include ssh_config.d/*\nHost shared mine\n  User system\n',
    'etc/ssh_config.d/site': 'Host site\n',
  });
  assert.deepEqual(await read(dir, path.join(dir, 'etc', 'ssh_config')), [
    { alias: 'mine', user: 'me' },
    { alias: 'site' },
    { alias: 'shared', user: 'system' },
  ]);
  assert.equal(systemSshConfig('linux'), '/etc/ssh/ssh_config');
  assert.equal(
    systemSshConfig('win32', { ProgramData: 'D:\\Data' }),
    path.join('D:\\Data', 'ssh', 'ssh_config'),
  );
});
