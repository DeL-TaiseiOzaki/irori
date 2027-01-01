import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oneShutDown, type RunningIrori } from '../src/host/shut-down';
import { setLanguage } from '../src/domain/i18n';

// Messages are matched in English.
setLanguage('en');

type Save = 'first window' | 'second window' | 'drafts' | 'settings' | 'conversations' | 'jobs';
type Work = 'git' | 'agents' | 'hooks' | 'terminals' | 'routines' | 'providers';
/** What an update that did not happen leaves as it was. */
const connections = [
  'terminals',
  'remote control',
  'SSH hosts',
  'SSH questions',
  'GitHub sign-in',
  'CLI setup',
  'Git author',
  'Git',
  'cloud',
  'vault list',
  'vault folders',
];

/** irori with two windows and everything open, `busy` at work and `unsaved` failing to save. */
function iroriWith({
  busy = [],
  unsaved,
  answer = 1,
}: {
  busy?: Work[];
  unsaved?: Save;
  answer?: number;
} = {}) {
  /** What was saved, asked and switched, in order. */
  const done: string[] = [];
  const open = new Set([...connections, 'external access']);
  const close = async (name: string) => void open.delete(name);
  const save = async (name: Save) => {
    if (name === unsaved) throw Error(`${name} on a full disk`);
    done.push(name);
  };
  const at = (name: Work) => busy.includes(name);
  const irori: RunningIrori<Save> = {
    windows: new Set<Save>(['first window', 'second window']),
    flushDraft: (window) =>
      save(window).then(
        () => true,
        () => false,
      ),
    ask: async ({ message }) => {
      done.push(message);
      return { response: answer };
    },
    git: { busy: at('git'), close: () => close('Git') },
    agents: {
      anyBusy: at('agents'),
      hooksRunning: at('hooks'),
      cancel: async () => {},
      flush: () => save('conversations'),
    },
    terminals: { busy: at('terminals'), closeAll: () => close('terminals') },
    routines: { busy: at('routines'), stopAll: async () => {} },
    providers: { busy: at('providers'), close: () => close('CLI setup') },
    drafts: { idle: () => save('drafts') },
    settings: { idle: () => save('settings') },
    externalAccess: {
      close: async () => {
        await save('jobs');
        open.delete('external access');
      },
    },
    startExternalAccess: async () => void open.add('external access'),
    remoteControl: { close: () => close('remote control') },
    remote: { close: () => void open.delete('SSH hosts') },
    askpass: { close: () => close('SSH questions') },
    githubSignIn: { cancel: () => close('GitHub sign-in') },
    author: { close: () => close('Git author') },
    cloud: { close: () => close('cloud') },
    stopWatchingRegistrations: () => void open.delete('vault list'),
    closeWatchers: () => close('vault folders'),
  };
  return { done, open, stop: oneShutDown(irori) };
}

test('an update restarts irori only once every draft is saved and the person agreed, and is otherwise left for later', async () => {
  const agents = 'Stop the running agents, routines and terminals and restart?';
  const clis = 'Stop installing or updating the CLI and restart?';
  const git = 'Restart after the Git operation finishes.';
  const jobs = 'Could not save external jobs. Check their local storage and try again.';
  const history = 'Could not save the conversation history.';
  for (const [what, given, told] of [
    ['Git at work', { busy: ['git'] }, [git]],
    ['the draft of a window is not saved', { unsaved: 'second window' }, []],
    ['going back with an agent at work', { busy: ['agents'], answer: 0 }, [agents]],
    ['going back with a hook still at work', { busy: ['hooks'], answer: 0 }, [agents]],
    ['going back with a terminal at work', { busy: ['terminals'], answer: 0 }, [agents]],
    ['going back with a routine at work', { busy: ['routines'], answer: 0 }, [agents]],
    ['going back while a CLI is installed', { busy: ['providers'], answer: 0 }, [clis]],
    ['the jobs of external tools are not saved', { unsaved: 'jobs' }, [jobs]],
    ['a draft is not on the disk', { unsaved: 'drafts' }, [history]],
    ['a setting is not on the disk', { unsaved: 'settings' }, [history]],
    ['a conversation is not on the disk', { unsaved: 'conversations' }, [history]],
  ] satisfies [string, Parameters<typeof iroriWith>[0], string[]][]) {
    const irori = iroriWith(given);
    const restarted = await irori.stop(async () => void irori.done.push('restart'));
    assert.equal(restarted, false, what);
    assert.ok(!irori.done.includes('restart'), `${what}: irori restarted`);
    assert.deepEqual(
      irori.done.filter((step) => /[.?]$/.test(step)),
      told,
      what,
    );
    for (const name of connections) assert.ok(irori.open.has(name), `${what}: ${name} closed`);
  }

  const saved = ['conversations', 'drafts', 'first window', 'jobs', 'second window', 'settings'];
  for (const [what, busy, asked] of [
    ['nothing at work', [], []],
    ['a terminal at work', ['terminals'], [agents]],
  ] satisfies [string, Work[], string[]][]) {
    const irori = iroriWith({ busy });
    let atRestart: string[] = [];
    const restarted = await irori.stop(async () => void (atRestart = [...irori.done]));
    assert.equal(restarted, true, what);
    assert.deepEqual(atRestart.sort(), [...asked, ...saved].sort(), what);
    assert.deepEqual([...irori.open], [], what);
  }
});

// Agents and routines are stopped before the switch, so they are not among what stays.
test('an update whose restart fails leaves terminals, connections and external access open, and can be tried again', async () => {
  const irori = iroriWith();
  const before = [...irori.open].sort();
  let tries = 0;
  const restart = async () => {
    tries++;
    assert.ok(irori.open.has('terminals'), 'the terminals wait for the switch');
    if (tries === 1) throw Error('The installer could not be started.');
  };
  await assert.rejects(irori.stop(restart), /The installer could not be started\./);
  assert.deepEqual([...irori.open].sort(), before);
  assert.equal(await irori.stop(restart), true);
  assert.equal(tries, 2);
  assert.deepEqual([...irori.open], []);
});
