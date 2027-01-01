import test from 'node:test';
import assert from 'node:assert/strict';
import { agentEnv } from '../src/agents/process';

test('GUI launches without a locale give shells and agents UTF-8', () => {
  assert.equal(agentEnv({}, 'linux').LANG, 'C.UTF-8');
  assert.equal(agentEnv({ LANG: '' }, 'darwin').LANG, 'en_US.UTF-8');
  assert.equal(agentEnv({ LANG: 'ja_JP.UTF-8' }, 'linux').LANG, 'ja_JP.UTF-8');
  assert.equal(agentEnv({ LC_CTYPE: 'C' }, 'linux').LANG, undefined);
  assert.equal(agentEnv({ LC_ALL: 'C' }, 'darwin').LANG, undefined);
  assert.equal(agentEnv({}, 'win32').LANG, undefined);
});

test('a CLI gets the person’s own configuration and Windows Path as they are, and none of irori’s Google client secrets', () => {
  const source = {
    Path: 'C:\\Program Files\\Git\\cmd;C:\\Users\\User\\bin',
    NATIVE_PROVIDER_SETTING: 'synthetic-preserved',
    IRORI_BUILD_GOOGLE_CLIENT_ID: 'synthetic-distributor-config',
    IRORI_BUILD_GOOGLE_CLIENT_SECRET: 'synthetic-distributor-config',
    IRORI_GOOGLE_CLIENT_ID: 'synthetic-development-config',
    IRORI_GOOGLE_CLIENT_SECRET: 'synthetic-development-config',
  };
  const result = agentEnv(source, 'win32');
  assert.equal(result.Path, source.Path);
  assert.equal(result.PATH, undefined, 'do not introduce a shadowing uppercase key');
  assert.equal(result.NATIVE_PROVIDER_SETTING, source.NATIVE_PROVIDER_SETTING);
  for (const platform of ['win32', 'linux'] as const)
    assert.deepEqual(
      Object.keys(agentEnv(source, platform)).filter((name) => name.includes('GOOGLE')),
      [],
      platform,
    );
  assert.equal(source.IRORI_GOOGLE_CLIENT_SECRET, 'synthetic-development-config');
  assert.equal(agentEnv({ PATH: 'C:\\Native' }, 'win32').PATH, 'C:\\Native');
  assert(agentEnv({ PATH: '/custom/bin' }, 'linux').PATH?.startsWith('/custom/bin:'));
});

test('what another irori told the run that started this one is not passed on to what this one starts', () => {
  // As when a test, or an agent in a session, starts irori: the session's own work folder,
  // Schema root and command are that session's alone.
  const told = {
    IRORI_SESSION_WORK: '/elsewhere/work/.irori-sessions/x',
    IRORI_SCHEMA_ROOT: '/elsewhere',
    IRORI_COMMAND: 'http://127.0.0.1:1/x',
    IRORI_WORK: '/elsewhere/routine/work',
    IRORI_STATE: '/elsewhere/routine/state',
    IRORI_ROUTINE: '/elsewhere/routine',
    IRORI_SECRETS_OUT: '/elsewhere/out',
    IRORI_HOOK_CLI: 'codex',
  };
  for (const platform of ['win32', 'linux', 'darwin'] as const) {
    const result = agentEnv({ ...told, IRORI_DATA_DIR: '/data', HOME: '/home/me' }, platform);
    assert.deepEqual(
      Object.keys(result).filter((name) => name in told),
      [],
      platform,
    );
    // What says where irori itself keeps its data is irori's, and stays.
    assert.equal(result.IRORI_DATA_DIR, '/data', platform);
    assert.equal(result.HOME, '/home/me', platform);
  }
});

test('Windows looks last in the person’s .local\\bin, where Claude Code’s installer puts it', () => {
  const home = 'C:\\Users\\User';
  assert.equal(
    agentEnv({ Path: 'C:\\Windows\\System32', USERPROFILE: home }, 'win32').Path,
    'C:\\Windows\\System32;C:\\Users\\User\\.local\\bin',
  );
  // Already there, however it is written: nothing is repeated or moved.
  const there = 'c:\\users\\user\\.LOCAL\\bin\\;C:\\Windows\\System32';
  assert.equal(agentEnv({ Path: there, UserProfile: home }, 'win32').Path, there);
  // No home folder, or one that is no place: the Path as it is, and none where there was none.
  assert.equal(agentEnv({ Path: 'C:\\bin', USERPROFILE: 'Users' }, 'win32').Path, 'C:\\bin');
  assert.equal(agentEnv({ USERPROFILE: home }, 'win32').Path, undefined);
});

test('a bare command is found on the search path alone, never in the working folder', async (t) => {
  const { mkdtemp, mkdir, writeFile, chmod, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { onSearchPath } = await import('../src/agents/process');
  const base = await mkdtemp(path.join(tmpdir(), 'irori-path-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const bin = path.join(base, 'bin');
  const vault = path.join(base, 'vault');
  await mkdir(bin);
  await mkdir(vault);
  await writeFile(path.join(bin, 'tool'), '#!/bin/sh\n');
  await chmod(path.join(bin, 'tool'), 0o755);
  await writeFile(path.join(vault, 'other'), '#!/bin/sh\n');
  await chmod(path.join(vault, 'other'), 0o755);
  const env = { PATH: `:.:${bin}` };
  assert.equal(onSearchPath('tool', env, 'linux'), path.join(bin, 'tool'));
  // Empty and relative entries, which mean the working folder, are not searched or kept.
  assert.equal(onSearchPath('other', env, 'linux'), undefined);
  assert.ok(
    !agentEnv(env, 'linux')
      .PATH?.split(':')
      .some((dir) => !path.isAbsolute(dir)),
  );
  assert.equal(agentEnv({ Path: 'C:\\Git\\cmd;.;;C:\\bin' }, 'win32').Path, 'C:\\Git\\cmd;C:\\bin');
});

test('a CLI or shell cmd.exe would run is not started in a network folder on Windows', async () => {
  const { cannotStartIn } = await import('../src/agents/process');
  const share = '\\\\nas\\share\\Vault';
  // cmd.exe goes on in the Windows folder instead: an npm-installed CLI is a .cmd script.
  assert.match(
    cannotStartIn('C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd', share, 'win32') ?? '',
    /claude\.cmd/,
  );
  assert.match(cannotStartIn('C:\\Windows\\System32\\cmd.exe', share, 'win32') ?? '', /PowerShell/);
  assert.ok(cannotStartIn('C:\\tools\\run.bat', '//nas/share/Vault', 'win32'));
  // A program starts there itself; a drive of this computer suits cmd.exe too.
  assert.equal(cannotStartIn('C:\\Users\\me\\.local\\bin\\claude.exe', share, 'win32'), undefined);
  assert.equal(cannotStartIn('C:\\npm\\claude.cmd', 'D:\\Vault', 'win32'), undefined);
  assert.equal(cannotStartIn('/usr/local/bin/claude', '//nas/share/Vault', 'darwin'), undefined);
});

test("a folder Windows' Path gained since irori started is added after irori's own", async () => {
  const { withNewFolders } = await import('../src/agents/process');
  // As the system's and the person's Path read again: one folder new, the rest known.
  const fresh =
    'C:\\WINDOWS\\system32;c:\\users\\me\\bin\\\r\nC:\\Program Files\\Git\\cmd;;relative\r\n';
  assert.equal(
    withNewFolders('C:\\Windows\\System32;C:\\Users\\me\\bin', fresh),
    'C:\\Windows\\System32;C:\\Users\\me\\bin;C:\\Program Files\\Git\\cmd',
  );
  assert.equal(withNewFolders('', 'C:\\Git\\cmd;C:\\Git\\cmd'), 'C:\\Git\\cmd');
});
