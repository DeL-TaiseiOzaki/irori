import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { t, type Language } from '../domain/i18n';
import type {
  AgentAnswers,
  AgentEvent,
  AgentId,
  Category,
  Document,
  Entry,
  HostEvent,
  Space,
  StartRun,
} from '../domain/types';
import type { WorkFile } from '../agents/work-snapshot';
import type { DeviceDays, ResultPlace } from '../domain/task';
import type { KnowledgeSearch } from '../domain/search';
import {
  remoteHostInput,
  sshDestination,
  type RemoteFolders,
  type RemoteHost,
  type RemoteHostAbout,
  type RemoteHostInput,
  type RemoteHostQuestion,
  type RemoteHostState,
} from '../domain/remote-hosts';
import type {
  HandOff,
  HandOffResult,
  HandedTask,
  RemoteBrief,
  RemoteVault,
  RemoteVaults,
} from '../agents/remote-vaults';
import {
  hostArity,
  isByConversation,
  type ForwardedAgent,
  type ForwardedConnection,
  type ForwardedContents,
  type ForwardedGit,
  type ForwardedKnowledge,
  type ForwardedRead,
  type ForwardedSettings,
  type HandOffState,
  type NewVault,
  type VaultHostEvent,
} from '../remote/protocol';
import { waitingLogEntry, type SentLogEntry } from '../remote/log-outbox';
import type { CopiedTree, CopySource } from './copy-across';
import type { AttachmentRef } from '../domain/attachments';
import type { Conversation, ConversationRow } from '../domain/conversation';
import type { HomeSessions } from '../domain/home';
import { taskSummaries } from '../domain/task';
import { entryName, readableEntries, readRecord, writeLocalJson } from './local-json';
import { SerialQueue } from './serial-queue';
import type { NamedLayer } from '../domain/layers';
import {
  ConnectionEnded,
  LoginCancelled,
  RemoteLink,
  VaultHostBusy,
  type RemoteLauncher,
  type RemotePayload,
} from './remote-link';
import type { AskLogin, LoginQuestion, LoginSession } from './ssh-askpass';

/** A vault on a host as this device last saw it, so that it shows while the host is away. */
const vaultRecord = z
  .object({
    schemaVersion: z.literal(1),
    scopeId: z.uuid(),
    name: z.string().min(1),
    root: z.string().min(1),
    contents: z.array(z.string()),
  })
  .loose();
const hostRecord = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(60),
  destination: sshDestination,
  port: z.number().int().min(1).max(65535).optional(),
  vaults: z.array(vaultRecord).max(200).default([]),
});
type HostRecord = z.infer<typeof hostRecord>;

type Follow = {
  /** The vault the task was handed to. */
  scopeId: string;
  follow(event: AgentEvent): void;
  settle(result: HandOffResult): void;
  /** Requests already shown, so that one sent again after a reconnection is not shown twice. */
  seen: Set<string>;
};
type Live = {
  state: RemoteHostState;
  detail?: string;
  about?: RemoteHostAbout;
  link?: RemoteLink;
  opening?: Promise<RemoteLink>;
  /** When the last attempt failed, and with what: asked again at once, the same answer is given. */
  failed?: { at: number; error: Error };
  handOffs: Map<string, Follow>;
  /**
   * Runs of its vaults' agents this device has seen begin there and not end, with
   * what the window needs to close them should the host lose them.
   */
  runs: Map<string, Pick<AgentEvent, 'scopeId' | 'conversationId' | 'agent'>>;
  /** So for hooks in the background there (ADR 058): their conversations, each with its vault. */
  hooks: Map<string, string>;
  retry?: NodeJS.Timeout;
  retries: number;
  /** What `ssh` asks the person for this host's login, the first of them shown. */
  questions: (RemoteHostQuestion & { answer(value: string | undefined): void })[];
  /** The words of what the login under way has asked so far. */
  asked?: Set<string>;
  /**
   * Set once a login that asked the person failed or was given no answer: no
   * login asks again by itself, only when they connect.
   */
  hold?: Error;
  /** The facts for the work log are asked for one time after another, and a next time once. */
  log: SerialQueue;
  logNext?: Promise<void>;
};

/** How a question of `ssh` is answered: yes or no, nothing at all, or words to type. */
const questionKind = ({ text, hint }: LoginQuestion): RemoteHostQuestion['kind'] =>
  hint === 'none'
    ? 'notice'
    : hint === 'confirm' ||
        /\(yes\/no(\/\[fingerprint\])?\)\?\s*$/.test(text) ||
        /^Please type 'yes', 'no' or the fingerprint/.test(text)
      ? 'confirm'
      : 'secret';

/**
 * How long a host that could not be reached is left alone by what the window
 * reads by itself; the person's 接続 tries at once.
 */
const cooldown = 30_000;
const notYet = () =>
  t(
    'SSH ホストにある vault では、まだこの操作はできません。',
    'This is not available yet for a vault on an SSH host.',
  );

export interface RemoteHostsOptions {
  dataDir: string;
  /** `ssh` for a host. With a `session`, what it asks while signing in is asked through it. */
  launcher(host: { destination: string; port?: number }, session?: LoginSession): RemoteLauncher;
  /** Where the person can be asked what `ssh` asks; without it no login asks anything. */
  logins?: { session(ask: AskLogin): LoginSession | undefined };
  payload: RemotePayload;
  language(): Language;
  /** How many days a Sandbox is kept, on the hosts as on this device. */
  sandboxDays(): Promise<DeviceDays>;
  /** The ids of the vaults on this device: a vault is registered in one place only. */
  localScopes(): string[];
  emit(event: HostEvent): void;
  /** Shows the person what a host's vault host asks, and answers with their choice. */
  ask(host: RemoteHost, question: string, params: unknown): Promise<unknown>;
}

/**
 * The SSH hosts this device knows and the vaults on them (ADR 061). A host's
 * vaults are served by irori's vault host there, reached through `ssh`; this
 * keeps the connections, the list of those vaults, and what an agent run on this
 * device does with them.
 */
export class RemoteHosts implements RemoteVaults {
  private records: HostRecord[] = [];
  private live = new Map<string, Live>();
  /** Requests that runs on hosts wait on, by id, with the vault each run is in. */
  private asked = new Map<string, string>();
  /** The conversations of vault agents on hosts this device has seen, with the vault of each. */
  private conversations = new Map<string, string>();
  private queue = new SerialQueue();
  private closing = false;
  constructor(private options: RemoteHostsOptions) {}
  /**
   * Writes down a fact a host sent for the work log, which is on this device whichever
   * vault did the work (ADR 112 decision 9). Until it is set the facts wait on their hosts.
   */
  keepLog?: (fact: SentLogEntry) => Promise<void>;
  private get file() {
    return path.join(this.options.dataDir, 'remote-hosts.json');
  }
  async init() {
    // A host this version cannot read is left out and the file set aside with it, so the
    // next save writes the hosts that were read without losing the one that was not.
    this.records = await readRecord(this.file, [], (value) =>
      readableEntries(value, hostRecord, entryName),
    );
  }
  private save() {
    return writeLocalJson(this.file, this.records);
  }
  private record(id: string) {
    const found = this.records.find((item) => item.id === id);
    if (!found) throw Error(t('SSH ホストが見つかりません。', 'The SSH host was not found.'));
    return found;
  }
  private state(id: string) {
    let live = this.live.get(id);
    if (!live)
      this.live.set(
        id,
        (live = {
          state: 'offline',
          handOffs: new Map(),
          runs: new Map(),
          hooks: new Map(),
          retries: 0,
          questions: [],
          log: new SerialQueue(),
        }),
      );
    return live;
  }
  private shown(record: HostRecord): RemoteHost {
    const { state, detail, about, questions } = this.state(record.id);
    const [asking] = questions;
    return {
      id: record.id,
      name: record.name,
      destination: record.destination,
      ...(record.port && { port: record.port }),
      state,
      ...(asking
        ? { detail: t('入力を待っています', 'Waiting for your answer') }
        : detail && { detail }),
      ...(asking && {
        asking: {
          id: asking.id,
          text: asking.text,
          kind: asking.kind,
          ...(asking.again && { again: true }),
        },
      }),
      ...(about && { about }),
      vaults: record.vaults.length,
    };
  }
  private set(id: string, state: RemoteHostState, detail?: string) {
    const live = this.state(id);
    if (live.state === state && live.detail === detail) return;
    live.state = state;
    live.detail = detail;
    this.options.emit({ type: 'hosts' });
  }

  hosts(): RemoteHost[] {
    return this.records.map((record) => this.shown(record));
  }
  /** The vaults on SSH hosts, each with its host. */
  list(): RemoteVault[] {
    return this.records.flatMap((record) =>
      record.vaults.map((vault) => ({
        ...(vault as unknown as Space),
        host: { id: record.id, name: record.name },
      })),
    );
  }
  /** Whether a vault with this id lives on an SSH host. */
  has(scopeId: unknown): scopeId is string {
    return (
      typeof scopeId === 'string' &&
      this.records.some((record) => record.vaults.some((vault) => vault.scopeId === scopeId))
    );
  }
  /** Whether a vault is one of this host's: what a host says of another's is not heard. */
  private serves(id: string, scopeId: unknown) {
    return this.has(scopeId) && this.hostOf(scopeId).id === id;
  }
  /** Whether a vault's host is connected now: what is shown unasked is read only then. */
  connected(scopeId: string) {
    return this.has(scopeId) && !!this.state(this.hostOf(scopeId).id).link?.connected;
  }
  /** Where a vault on a host is: the host as `ssh` reaches it, and the folder there. */
  where(scopeId: string) {
    if (!this.has(scopeId)) return undefined;
    const record = this.hostOf(scopeId);
    const vault = record.vaults.find((item) => item.scopeId === scopeId)!;
    return {
      name: record.name,
      destination: record.destination,
      ...(record.port && { port: record.port }),
      root: vault.root,
    };
  }
  private hostOf(scopeId: string) {
    const record = this.records.find((item) =>
      item.vaults.some((vault) => vault.scopeId === scopeId),
    );
    if (!record) throw Error(t('vault が見つかりません。', 'The vault was not found.'));
    return record;
  }

  /** Adds a host, or changes one's name, destination or port. */
  saveHost(input: RemoteHostInput) {
    return this.queue.run(async () => {
      const value = remoteHostInput.parse(input);
      const taken = this.records.find((item) => item.name === value.name && item.id !== value.id);
      if (taken)
        throw Error(t('同じ名前の SSH ホストがあります。', 'An SSH host with that name exists.'));
      const previous = value.id ? this.record(value.id) : undefined;
      const next: HostRecord = {
        id: previous?.id ?? randomUUID(),
        name: value.name,
        destination: value.destination,
        ...(value.port && { port: value.port }),
        vaults: previous?.vaults ?? [],
      };
      const moved =
        previous && (previous.destination !== next.destination || previous.port !== next.port);
      this.records = previous
        ? this.records.map((item) => (item.id === next.id ? next : item))
        : [...this.records, next];
      await this.save();
      // Another destination is another connection.
      if (moved) this.drop(next.id);
      this.options.emit({ type: 'hosts' });
      return this.shown(next);
    });
  }
  /** Forgets a host. Its vaults go off this device's list first, one by one. */
  removeHost(id: string) {
    return this.queue.run(async () => {
      const record = this.record(id);
      if (record.vaults.length)
        throw Error(
          t(
            'この SSH ホストの vault を一覧から外してから削除してください。',
            "Take this SSH host's vaults off the list before removing it.",
          ),
        );
      this.drop(id);
      this.live.delete(id);
      this.records = this.records.filter((item) => item.id !== id);
      await this.save();
      this.options.emit({ type: 'hosts' });
    });
  }
  private drop(id: string) {
    const live = this.state(id);
    clearTimeout(live.retry);
    live.retry = undefined;
    live.link?.close();
    live.link = undefined;
    live.failed = undefined;
    live.hold = undefined;
    for (const question of [...live.questions]) question.answer(undefined);
    this.set(id, 'offline');
  }

  /** Shows the person what `ssh` asks for a host's login, and resolves with their answer. */
  private question(id: string, asked: LoginQuestion, gone: AbortSignal) {
    const live = this.state(id);
    return new Promise<string | undefined>((resolve) => {
      const question = {
        id: randomUUID(),
        text: asked.text,
        kind: questionKind(asked),
        // `ssh` says only on its error output that an answer was wrong; it asks again in the same words.
        again: live.asked?.has(asked.text) ?? false,
        answer: (value: string | undefined) => {
          const at = live.questions.indexOf(question);
          if (at < 0) return;
          live.questions.splice(at, 1);
          this.options.emit({ type: 'hosts' });
          resolve(value);
        },
      };
      (live.asked ??= new Set()).add(asked.text);
      live.questions.push(question);
      // The login that ended, or the program that asked going away, takes the question back.
      gone.addEventListener('abort', () => question.answer(undefined), { once: true });
      this.options.emit({ type: 'hosts' });
    });
  }
  /** The person's answer to a question of `ssh`; `null` gives none, which ends that login. */
  answer(hostId: string, questionId: string, value: string | null) {
    const question = this.state(hostId).questions.find((item) => item.id === questionId);
    if (!question)
      throw Error(t('この質問はもう終わっています。', 'This question has already ended.'));
    question.answer(value ?? undefined);
  }

  /**
   * The open connection to a host, opened first when there is none. `quiet` is a
   * login nobody asked for at this moment (a retry on a timer): it asks the person nothing.
   */
  private link(id: string, quiet = false): Promise<RemoteLink> {
    const record = this.record(id);
    const live = this.state(id);
    if (live.link?.connected) return Promise.resolve(live.link);
    if (live.opening) return live.opening;
    if (live.hold && !quiet) return Promise.reject(live.hold);
    if (live.failed && Date.now() - live.failed.at < cooldown)
      return Promise.reject(live.failed.error);
    let asked = false;
    live.asked = undefined;
    const session = quiet
      ? undefined
      : this.options.logins?.session((question, gone) => {
          asked = true;
          return this.question(id, question, gone);
        });
    const link = new RemoteLink({
      launcher: this.options.launcher(record, session),
      payload: this.options.payload,
      language: this.options.language,
      sandboxDays: this.options.sandboxDays,
      onEvent: (event) => this.event(id, event),
      ask: (question, params) => this.options.ask(this.shown(this.record(id)), question, params),
      onProgress: (detail) => this.set(id, 'connecting', detail),
      onClosed: () => this.closed(id, link),
    });
    // What the last connection had received carries over, so that nothing between is missed.
    link.seq = live.link?.seq;
    this.set(id, 'connecting');
    live.opening = link
      .connect()
      .then(
        async (reply) => {
          live.link = link;
          live.about = reply.about;
          live.failed = undefined;
          live.hold = undefined;
          live.retries = 0;
          this.set(id, 'connected');
          await this.refresh(id, link).catch(() => {});
          await this.resume(id, link).catch(() => {});
          void this.collectLog(id);
          // The events missed while away came before the answer to that request; a run
          // still open after them, on a host where nothing runs, ended unseen.
          if (!reply.running) this.lost(id);
          return link;
        },
        (error: Error) => {
          live.failed = { at: Date.now(), error };
          // The person was asked and it did not work, or they gave no answer: what the
          // window reads by itself does not ask them again.
          if (asked || error instanceof LoginCancelled) live.hold = error;
          this.set(id, 'error', error.message);
          throw error;
        },
      )
      .finally(() => {
        live.opening = undefined;
      });
    return live.opening;
  }
  /**
   * Connects to a host now, as the person asks to: a failure a moment ago is tried
   * again, and what `ssh` asks is asked again.
   */
  async connect(id: string) {
    const live = this.state(id);
    live.failed = undefined;
    live.hold = undefined;
    await this.link(id);
    return this.shown(this.record(id));
  }
  /**
   * Connects to a vault's host for someone who is not at this computer: what `ssh`
   * asks is not asked, and a host that needs an answer refuses.
   */
  async reach(scopeId: string) {
    await this.link(this.hostOf(scopeId).id, true);
  }
  private closed(id: string, link: RemoteLink) {
    const live = this.state(id);
    if (live.link !== link) return;
    if (this.closing) return;
    this.set(id, 'offline');
    // A run goes on there; this device comes back for its report, and for the rest of what it shows.
    if (this.awaited(live)) this.retry(id);
  }
  /** Whether this device waits on something running on a host: a hand-off, a vault agent's run or its hook. */
  private awaited(live: Live) {
    return live.handOffs.size > 0 || live.runs.size > 0 || live.hooks.size > 0;
  }
  /**
   * Tries a host again after a while, for the hand-offs and runs waiting on it;
   * one attempt is scheduled at a time.
   */
  private retry(id: string) {
    const live = this.state(id);
    if (this.closing || !this.awaited(live) || live.retry) return;
    const wait = Math.min(60_000, 2000 * 2 ** Math.min(live.retries++, 5));
    live.retry = setTimeout(() => {
      live.retry = undefined;
      live.failed = undefined;
      // Nobody is asked for a retry of irori's own: a host that needs an answer waits for the person.
      this.link(id, true).catch(() => this.retry(id));
    }, wait);
  }
  /** After a reconnection: where each hand-off stands, and what it still asks. */
  private async resume(id: string, link: RemoteLink) {
    const live = this.state(id);
    for (const [runId, entry] of [...live.handOffs]) {
      const state = await link
        .request<HandOffState>('handOffState', [runId])
        .catch(() => undefined);
      if (!state) continue;
      if (state.state === 'unknown') {
        live.handOffs.delete(runId);
        entry.settle({
          outcome: 'failed',
          report: '',
          error: 'The SSH host no longer knows this hand-off; its vault host was restarted.',
        });
      } else if (state.state === 'running')
        for (const event of state.pending) this.followed(id, entry, event);
    }
  }
  /** Brings this device's record of a host's vaults up to date with the host. */
  private async refresh(id: string, link: RemoteLink) {
    const there = z.array(vaultRecord).parse(await link.request('spaces', []));
    await this.queue.run(async () => {
      const record = this.record(id);
      const next = record.vaults.map(
        (vault) => there.find((item) => item.scopeId === vault.scopeId) ?? vault,
      );
      if (JSON.stringify(next) === JSON.stringify(record.vaults)) return;
      record.vaults = next;
      await this.save();
      this.options.emit({ type: 'vaults' });
    });
  }
  /**
   * Brings what a host has for the work log here, of the vaults this device lists there,
   * and then lets the host forget it. What could not be written down waits on the host
   * for the next time: a fact, or a connection.
   */
  private collectLog(id: string) {
    const live = this.state(id);
    const keep = this.keepLog;
    if (!keep) return Promise.resolve();
    return (live.logNext ??= live.log.run(async () => {
      live.logNext = undefined;
      try {
        // A host that goes on naming what it was told to forget is not asked without end.
        const taken = new Set<string>();
        for (;;) {
          const vaults = this.record(id).vaults.map((vault) => vault.scopeId);
          if (!live.link?.connected || !vaults.length) return;
          const { link } = live;
          const facts = z.array(waitingLogEntry).parse(await link.request('waitingLog', [vaults]));
          if (facts.every((fact) => taken.has(fact.id))) return;
          for (const { id: _, ...fact } of facts) {
            // A host speaks for its own vaults alone.
            const { entry, scopeId } = fact;
            if (
              !vaults.includes(scopeId) ||
              (entry.type === 'run' && entry.session.owner.id !== scopeId)
            )
              throw Error('A fact of another vault');
            await keep(fact);
          }
          const ids = facts.map((fact) => fact.id);
          await link.request('takenLog', [ids]);
          for (const id of ids) taken.add(id);
        }
      } catch (error) {
        if (!(error instanceof ConnectionEnded) && !this.closing)
          console.warn('The work log of an SSH host could not be read', String(error));
      }
    }));
  }
  private event(id: string, event: VaultHostEvent) {
    if (!event || typeof event !== 'object') return;
    if (event.type === 'log') return void this.collectLog(id);
    if (event.type === 'files') {
      if (this.serves(id, event.scopeId)) this.options.emit(event);
    } else if (event.type === 'hooks') {
      const { scopeId, conversationId } = event;
      if (!this.serves(id, scopeId) || typeof conversationId !== 'string') return;
      const { hooks } = this.state(id);
      if (event.running) hooks.set(conversationId, scopeId);
      else hooks.delete(conversationId);
      this.options.emit(event);
    } else if (event.type === 'agent' && event.event && typeof event.event === 'object') {
      const entry = this.state(id).handOffs.get(event.event.runId);
      if (entry) this.followed(id, entry, event.event);
      this.relay(id, event.event);
    }
  }
  /**
   * A run of a vault's agent there is shown here as one of this device is (ADR 061,
   * amended 0.2.79): its events go to the windows, and what it asks is answered here.
   */
  private relay(id: string, event: AgentEvent) {
    if (
      typeof event.scopeId !== 'string' ||
      typeof event.runId !== 'string' ||
      !this.serves(id, event.scopeId) ||
      this.elsewhere(id, event)
    )
      return;
    // Nor is a local hand-off's conversation the host's.
    const holderIds = new Set([...this.live.values()].flatMap((live) => [...live.handOffs.keys()]));
    if (
      typeof event.conversationId === 'string' &&
      event.conversationId &&
      !holderIds.has(event.conversationId)
    )
      this.keep(this.conversations, event.conversationId, id, event.scopeId);
    if (
      (event.type === 'permission' || event.type === 'question') &&
      typeof event.requestId === 'string' &&
      event.requestId
    )
      this.keep(this.asked, event.requestId, id, event.scopeId);
    else if (event.type === 'status' && event.resolved) this.asked.delete(event.resolved);
    const runs = this.state(id).runs;
    if (event.type === 'done') runs.delete(event.runId);
    else if (!runs.has(event.runId))
      runs.set(event.runId, {
        scopeId: event.scopeId,
        conversationId: event.conversationId,
        agent: event.agent,
      });
    this.options.emit({ type: 'agent', event });
  }
  /**
   * A conversation or a request stays its first host's: another that names its id is not
   * given the person's answer, a rename or a deletion. Both go with their vault.
   */
  private keep(ids: Map<string, string>, key: string, id: string, scopeId: string) {
    const known = ids.get(key);
    if (!this.has(known) || this.serves(id, known)) ids.set(key, scopeId);
  }
  /**
   * Whether a host names a request of another host's, as its own or as over. That is not
   * shown: the person would answer the one they know by this host's words.
   */
  private elsewhere(id: string, { requestId, resolved }: AgentEvent) {
    return [requestId, resolved].some((key) => {
      const known = key && this.asked.get(key);
      return this.has(known) && !this.serves(id, known);
    });
  }
  /**
   * With nothing running on a host: ends, in the windows, the runs and the hooks it no
   * longer has (its vault host was restarted), and forgets what they asked.
   */
  private lost(id: string) {
    for (const [requestId, scopeId] of [...this.asked])
      if (this.serves(id, scopeId)) this.asked.delete(requestId);
    const { runs, hooks } = this.state(id);
    for (const [conversationId, scopeId] of [...hooks]) {
      hooks.delete(conversationId);
      this.options.emit({ type: 'hooks', scopeId, conversationId, running: false });
    }
    for (const [runId, run] of [...runs]) {
      runs.delete(runId);
      const base = { ...run, runId };
      this.options.emit({
        type: 'agent',
        event: {
          ...base,
          type: 'error',
          text: t(
            'SSH ホストでこの実行が見つからなくなりました（vault host が再起動されました）。',
            'The SSH host no longer has this run; its vault host was restarted.',
          ),
        },
      });
      this.options.emit({
        type: 'agent',
        event: { ...base, type: 'done', text: '', outcome: 'failed' },
      });
    }
  }
  private followed(id: string, entry: Follow, event: AgentEvent) {
    if (this.elsewhere(id, event)) return;
    if (event.type === 'permission' || event.type === 'question') {
      if (!event.requestId || entry.seen.has(event.requestId)) return;
      entry.seen.add(event.requestId);
      this.keep(this.asked, event.requestId, id, entry.scopeId);
    } else if (event.type === 'status' && event.resolved) this.asked.delete(event.resolved);
    entry.follow(event);
  }

  /** The folders in a folder of a host, its home when none is named. */
  async folders(hostId: string, folder?: string): Promise<RemoteFolders> {
    return (await this.link(hostId)).request('folders', folder ? [folder] : []);
  }
  /** Registers a folder of a host as a vault; one whose id is already on this device or another host is refused. */
  async register(
    hostId: string,
    root: string,
    name: string,
    category?: Category,
    layers?: NamedLayer[],
  ) {
    const link = await this.link(hostId);
    const known = await this.registeredThere(link);
    let vault: z.infer<typeof vaultRecord>;
    try {
      vault = vaultRecord.parse(
        await link.request('registerVault', [root, name, category ?? null, layers ?? null]),
      );
    } catch (error) {
      // Registered there already, by this device before or by another of the person's.
      const there = z.array(vaultRecord).parse(await link.request('spaces', []));
      const folders = await this.folders(hostId, root).catch(() => undefined);
      const found = folders && there.find((item) => item.root === folders.path);
      if (!found) throw error;
      vault = found;
    }
    return this.adopt(hostId, link, vault, known);
  }
  /**
   * Makes a new vault on a host, as `irori create` or `irori clone` does here
   * (ADR 074): a new folder there, made a Git repository with its first commit
   * or cloned from GitHub, and registered on the host and on this device.
   */
  async create(hostId: string, input: NewVault) {
    const link = await this.link(hostId);
    const known = await this.registeredThere(link);
    const made = z
      .object({ space: vaultRecord, notice: z.string().optional() })
      .parse(await link.request('newVault', [input]));
    return {
      vault: await this.adopt(hostId, link, made.space, known),
      ...(made.notice && { notice: made.notice }),
    };
  }
  private async registeredThere(link: RemoteLink) {
    return new Set(
      z
        .array(vaultRecord)
        .parse(await link.request('spaces', []))
        .map((v) => v.scopeId),
    );
  }
  /** Puts a vault registered on its host on this device's list, unless it is registered elsewhere. */
  private adopt(
    hostId: string,
    link: RemoteLink,
    vault: z.infer<typeof vaultRecord>,
    known: Set<string>,
  ) {
    return this.queue.run(async () => {
      const record = this.record(hostId);
      if (record.vaults.some((item) => item.scopeId === vault.scopeId))
        return { ...(vault as unknown as Space), host: { id: record.id, name: record.name } };
      if (this.options.localScopes().includes(vault.scopeId) || this.has(vault.scopeId)) {
        // Left as it was found: a vault this call registered there is taken off again.
        if (!known.has(vault.scopeId))
          await link.request('unregisterVault', [vault.scopeId]).catch(() => {});
        throw Error(
          t(
            'この vault は、このコンピューターか別の SSH ホストにすでに登録されています。同じ vault を登録できるのは 1 か所だけです。',
            'This vault is already registered on this computer or on another SSH host. One vault is registered in one place only.',
          ),
        );
      }
      record.vaults = [...record.vaults, vault];
      await this.save();
      void this.collectLog(hostId);
      this.options.emit({ type: 'hosts' });
      this.options.emit({ type: 'vaults' });
      return { ...(vault as unknown as Space), host: { id: record.id, name: record.name } };
    });
  }
  /**
   * Takes a vault on a host off this device's list. Its folder stays as it is;
   * the host forgets it too when it can be reached, and its refusal is thrown.
   */
  async unregister(scopeId: string) {
    const host = this.hostOf(scopeId);
    const live = this.state(host.id);
    const running = () =>
      Error(
        t(
          'この SSH ホストでの実行が終わってから外してください。',
          'Take it off after the run on this SSH host finishes.',
        ),
      );
    if (live.handOffs.size || [...live.runs.values()].some((run) => run.scopeId === scopeId))
      throw running();
    // A run that kept the host busy a moment ago may have ended: it is asked again.
    if (live.failed?.error instanceof VaultHostBusy) live.failed = live.hold = undefined;
    const link = await this.link(host.id).catch((error: unknown) => {
      // It was reached, and goes on with a run this device would no longer see.
      if (error instanceof VaultHostBusy) throw running();
      return undefined;
    });
    // What its runs did is written down here before the vault is one of nobody's.
    if (link) await this.collectLog(host.id);
    await link?.request('unregisterVault', [scopeId]).catch(async (error: unknown) => {
      // One whose connection ends now is one that cannot be reached.
      if (error instanceof ConnectionEnded) return;
      // It stays listed while the host keeps it: a run there is seen and answered from here.
      if ((await this.registeredThere(link)).has(scopeId)) throw error;
    });
    for (const [id, of] of [...live.hooks]) if (of === scopeId) live.hooks.delete(id);
    await this.queue.run(async () => {
      const record = this.record(host.id);
      record.vaults = record.vaults.filter((vault) => vault.scopeId !== scopeId);
      await this.save();
      this.options.emit({ type: 'hosts' });
      this.options.emit({ type: 'vaults' });
    });
  }

  /** Asks the host of a vault. */
  private async request<T>(scopeId: string, method: string, args: unknown[]): Promise<T> {
    return (await this.link(this.hostOf(scopeId).id)).request<T>(method, args);
  }
  /** One of the HostAPI's reads, or an operation on its connected folders, answered by the vault's host. */
  forward<T>(
    scopeId: string,
    method:
      | ForwardedRead
      | ForwardedConnection
      | ForwardedContents
      | ForwardedKnowledge
      | ForwardedSettings
      | ForwardedGit,
    args: unknown[],
  ): Promise<T> {
    // A line of the protocol is JSON, where an argument left out would arrive as null.
    const sent = [...args];
    while (sent.length && sent.at(-1) === undefined) sent.pop();
    return this.request<T>(scopeId, method, sent);
  }
  /**
   * Brings this device's record of a vault on a host up to date with the host, after
   * its settings changed there (ADR 086), and returns the vault as this device lists it.
   */
  async reload(scopeId: string): Promise<RemoteVault> {
    const id = this.hostOf(scopeId).id;
    await this.refresh(id, await this.link(id));
    return this.list().find((vault) => vault.scopeId === scopeId)!;
  }
  /** Whether two vaults on hosts are on the same one. */
  together(scopeId: string, other: string) {
    return this.hostOf(scopeId).id === this.hostOf(other).id;
  }
  /** A file or folder of a vault on a host, read from there for a copy elsewhere (ADR 084). */
  async copySource(scopeId: string, from: string): Promise<CopySource> {
    return {
      tree: await this.request<CopiedTree>(scopeId, 'copyTree', [scopeId, from]),
      piece: (inner, offset, length) =>
        this.request<Uint8Array>(scopeId, 'copyPiece', [scopeId, from, inner, offset, length]),
    };
  }
  /** What a vault on a host refuses for now, in the words the window shows. */
  static notYet = notYet;

  /** Whether a conversation is one of a vault agent's on a host. */
  keeps(conversationId: unknown): conversationId is string {
    return typeof conversationId === 'string' && this.has(this.conversations.get(conversationId));
  }
  /** Whether a request waiting for an answer was asked by a run on a host. */
  asks(requestId: unknown): requestId is string {
    return typeof requestId === 'string' && this.has(this.asked.get(requestId));
  }
  /**
   * One of the HostAPI's operations on a vault's own agent, answered by its host
   * (ADR 061, amended 0.2.79): the operations that name a vault go to its host, and
   * those that name a conversation to the host of the vault it was seen in.
   */
  async agent<T>(method: ForwardedAgent, args: unknown[]): Promise<T> {
    const [first] = args;
    let scopeId: string;
    if (isByConversation(method)) {
      if (!this.keeps(first))
        throw Error(t('会話が見つかりません。', 'The conversation was not found.'));
      scopeId = this.conversations.get(first)!;
    } else
      scopeId = (
        first && typeof first === 'object' && 'scopeId' in first ? first.scopeId : first
      ) as string;
    const { id } = this.hostOf(scopeId);
    const sent = args.slice(0, hostArity[method] ?? args.length);
    while (sent.length && sent.at(-1) === undefined) sent.pop();
    const value = await (await this.link(id)).request<T>(method, sent);
    this.learn(id, scopeId, method, args, value);
    return value;
  }
  /**
   * Remembers which vault keeps the conversations, and asks the requests, an answer names,
   * and takes out of it what is another host's.
   */
  private learn(
    id: string,
    scopeId: string,
    method: ForwardedAgent,
    args: unknown[],
    value: unknown,
  ) {
    if (method === 'agentConversations')
      for (const row of value as ConversationRow[])
        this.keep(this.conversations, row.id, id, scopeId);
    else if (method === 'homeSessions')
      for (const row of (value as HomeSessions).sessions)
        this.keep(this.conversations, row.id, id, scopeId);
    else if (method === 'agentTasks') {
      // A session seen only in a task's row is renamed and archived on its host as well.
      for (const task of taskSummaries.safeParse(value).data ?? [])
        for (const session of task.sessions) this.keep(this.conversations, session.id, id, scopeId);
    } else if (method === 'queueAgentMessage' || method === 'start') {
      const { conversationId } = args[0] as StartRun;
      if (conversationId) this.keep(this.conversations, conversationId, id, scopeId);
    } else if (method === 'agentConversation') {
      const conversation = value as Conversation;
      const own = (event: AgentEvent) => !this.elsewhere(id, event);
      conversation.events = conversation.events.filter(own);
      conversation.requests &&= conversation.requests.filter(own);
      if (conversation.id) this.keep(this.conversations, conversation.id, id, scopeId);
      for (const request of conversation.requests ?? [])
        if (request.requestId) this.keep(this.asked, request.requestId, id, scopeId);
    } else if (
      method === 'createConversation' ||
      method === 'createTaskConversation' ||
      method === 'forkConversation'
    )
      this.keep(this.conversations, value as string, id, scopeId);
    else if (method === 'deleteConversation') this.conversations.delete(args[0] as string);
  }
  /** A picture kept on a vault's host, when that host is connected. */
  async attachmentImage(scopeId: string, id: string) {
    return this.connected(scopeId)
      ? this.request<Uint8Array | null>(scopeId, 'attachmentImage', [id])
      : null;
  }
  /** Puts a file the person attached here on a vault's host, under the same id. */
  async attach(scopeId: string, ref: AttachmentRef, bytes: Uint8Array) {
    await this.request(scopeId, 'attach', [ref, bytes]);
  }

  brief(scopeId: string, agent: AgentId): Promise<RemoteBrief> {
    return this.request(scopeId, 'brief', [scopeId, agent]);
  }
  entries(scopeId: string, folder: string): Promise<Entry[]> {
    return this.forward(scopeId, 'entries', [scopeId, folder]);
  }
  read(scopeId: string, file: string): Promise<Document> {
    return this.forward(scopeId, 'read', [scopeId, file]);
  }
  locateAgentPath(scopeId: string, written: string): Promise<string[]> {
    return this.request(scopeId, 'locateAgentPath', [scopeId, written]);
  }
  search(scopeId: string, query: string): Promise<KnowledgeSearch> {
    return this.forward(scopeId, 'search', [scopeId, query]);
  }
  send(scopeId: string, name: string, bytes: Uint8Array, conversationId: string): Promise<string> {
    return this.request(scopeId, 'sendFile', [scopeId, name, bytes, conversationId]);
  }
  checkResults(scopeId: string, paths: string[]): ReturnType<RemoteVaults['checkResults']> {
    return this.request(scopeId, 'checkResults', [scopeId, paths]);
  }
  openWork(scopeId: string, conversationId: string): ReturnType<RemoteVaults['openWork']> {
    return this.request(scopeId, 'openWork', [scopeId, conversationId]);
  }
  closeWork(scopeId: string, token: string, files?: WorkFile[]): Promise<void> {
    return this.request(scopeId, 'closeWork', [scopeId, token, files ?? null]);
  }
  /** Tells the connected hosts how many days a Sandbox is kept; the others hear as they connect. */
  async keepSandboxes() {
    const chosen = await this.options.sandboxDays();
    await Promise.allSettled(
      [...this.live.values()].map(async ({ link }) => {
        if (link?.connected) await link.request('chooseSandboxDays', [chosen]);
      }),
    );
  }
  /** What of a Sandbox on its host was saved on another computer leaves it. */
  tookOut(
    scopeId: string,
    task: string,
    file: string,
    to: ResultPlace,
    saved: string,
  ): Promise<void> {
    return this.request(scopeId, 'tookOut', [scopeId, task, file, to, saved]);
  }
  removeWork(scopeId: string, conversationId: string): Promise<void> {
    return this.request(scopeId, 'removeWork', [scopeId, conversationId]);
  }
  async handOff(
    task: HandedTask,
    from: string | undefined,
    follow: (event: AgentEvent) => void,
  ): Promise<HandOff> {
    const id = this.hostOf(task.scopeId).id;
    const live = this.state(id);
    const link = await this.link(id);
    let settle!: (result: HandOffResult) => void;
    const result = new Promise<HandOffResult>((resolve) => {
      settle = resolve;
    });
    const entry: Follow = { scopeId: task.scopeId, follow, settle, seen: new Set() };
    const { runId } = await link.request<{ runId: string }>(
      'handOff',
      from ? [task, from] : [task],
      // Listening before the run's first event, which may arrive with this answer.
      (started) => live.handOffs.set(started.runId, entry),
    );
    void this.collect(id, runId, entry);
    return {
      cancel: async () => {
        await (await this.link(id)).request('cancelHandOff', [runId]);
      },
      result,
    };
  }
  /** Waits for a hand-off's end on its host, across reconnections, and settles it. */
  private async collect(id: string, runId: string, entry: Follow) {
    const live = this.state(id);
    const done = (result: HandOffResult) => {
      live.handOffs.delete(runId);
      entry.settle(result);
    };
    while (live.handOffs.get(runId) === entry && !this.closing) {
      try {
        const link = await this.link(id, true);
        const ended = await link.request<HandOffResult>('awaitHandOff', [runId]);
        void link.request('forgetHandOff', [runId]).catch(() => {});
        return done(ended);
      } catch (error) {
        if (error instanceof ConnectionEnded || !this.state(id).link?.connected) {
          // The run goes on there; this waits for the connection to come back.
          this.retry(id);
          await new Promise((resolve) => setTimeout(resolve, 1000));
          continue;
        }
        return done({
          outcome: 'failed',
          report: '',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  async respond(requestId: string, allow: boolean, answers?: AgentAnswers) {
    if (!this.asks(requestId))
      throw Error(t('この確認はもう終わっています。', 'This request has already ended'));
    await this.request(
      this.asked.get(requestId)!,
      'respond',
      answers ? [requestId, allow, answers] : [requestId, allow],
    );
  }
  /** Ends every connection. The vault hosts go on by themselves while an agent works there. */
  close() {
    this.closing = true;
    for (const live of this.live.values()) {
      clearTimeout(live.retry);
      for (const question of [...live.questions]) question.answer(undefined);
      live.link?.close();
    }
  }
}
