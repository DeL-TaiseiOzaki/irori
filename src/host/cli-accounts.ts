import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { t } from '../domain/i18n';
import {
  accountFolderVariables,
  accountId,
  accountLimit,
  accountName,
  takesAccounts,
  type AccountAgent,
} from '../domain/providers';
import type { AgentId } from '../domain/types';
import { readLocalJson, writeLocalJson } from './local-json';
import { SerialQueue } from './serial-queue';

const record = z.object({
  schemaVersion: z.literal(1),
  accounts: z.array(
    z.object({
      id: accountId,
      agent: z.enum(Object.keys(accountFolderVariables) as [AccountAgent, ...AccountAgent[]]),
      name: accountName,
    }),
  ),
  /** The accounts the person removed whose folders have not been seen gone yet. */
  removed: z.array(accountId).optional(),
});
/** A further account as this device keeps it: its CLI, irori's name for its folder, the person's name for it. */
export type CliAccount = z.infer<typeof record>['accounts'][number];
/** The list as it is kept: the accounts, and the removed ones whose folders are still to go. */
type Kept = { accounts: CliAccount[]; removed: string[] };
/** By place (a vault, or the irori agent in a workspace) and CLI: the further account last used there. */
const uses = z.object({
  schemaVersion: z.literal(1),
  last: z.record(z.string(), z.record(z.string(), accountId)),
});
type Uses = z.infer<typeof uses>['last'];

/**
 * The further accounts of the CLIs on this device (ADR 115). Each is a folder in
 * irori's data that its CLI is given as its configuration folder, so what the CLI
 * keeps for an account (its sign-in, its sessions, its own settings) stays apart
 * from the CLI's own folder, which a terminal uses. irori keeps the name the person
 * gave, and nothing of the account. The folder starts empty: irori puts nothing of
 * the person's own CLI setup in it.
 */
export class CliAccounts {
  private queue = new SerialQueue();
  /** The last accounts have a turn of their own: reading them does not wait for a folder to go. */
  private usesQueue = new SerialQueue();
  private file: string;
  private root: string;
  private usesFile: string;
  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'cli-accounts.json');
    this.root = path.join(dataDir, 'cli-accounts');
    this.usesFile = path.join(dataDir, 'cli-account-uses.json');
  }

  /**
   * Which account each place was last used with is a convenience, kept apart from the
   * list: what cannot be read of it is as none, and never keeps a run from starting.
   */
  private async readUses(): Promise<Uses> {
    const parsed = uses.safeParse(
      await readLocalJson(this.usesFile, { schemaVersion: 1, last: {} }).catch(() => undefined),
    );
    return parsed.success ? parsed.data.last : {};
  }
  /**
   * The further account a CLI was last used with in a place; none when that was its
   * own. It may be one this device no longer has.
   */
  async lastIn(place: string, agent: AgentId) {
    if (!takesAccounts(agent)) return undefined;
    return this.usesQueue.run(async () => (await this.readUses())[place]?.[agent]);
  }
  /** A person's run began in a place with this account of the CLI, or with its own. */
  async usedIn(place: string, agent: AgentId, id: string | undefined) {
    if (!takesAccounts(agent)) return;
    return this.usesQueue.run(async () => {
      const last = await this.readUses();
      if (last[place]?.[agent] === id) return;
      const { [agent]: _before, ...others } = last[place] ?? {};
      const there = { ...others, ...(id && { [agent]: id }) };
      const { [place]: _place, ...rest } = last;
      await writeLocalJson(this.usesFile, {
        schemaVersion: 1,
        last: { ...rest, ...(Object.keys(there).length > 0 && { [place]: there }) },
      });
    });
  }

  /** The ids last read or written, for what cannot wait for the file. */
  private ids?: Set<string>;
  /** How many times the list was written: a reading begun before a write is older than it. */
  private written = 0;
  /** Whether this device has the account, by the list as last read; undefined before any reading. */
  known(id: string) {
    return this.ids?.has(id);
  }
  private async read(): Promise<CliAccount[]> {
    return (await this.load()).accounts;
  }
  private async load(): Promise<Kept> {
    const written = this.written;
    const parsed = record.safeParse(
      // What is no JSON at all is as unreadable as what is not a list.
      await readLocalJson(this.file, { schemaVersion: 1, accounts: [] }).catch(() => undefined),
    );
    // A list that cannot be read is not replaced by an empty one: its folders hold sign-ins.
    if (!parsed.success)
      throw Error(
        t(
          `CLI のアカウントの一覧（${this.file}）を読めません。`,
          `The list of CLI accounts (${this.file}) cannot be read.`,
        ),
      );
    if (written === this.written)
      this.ids = new Set(parsed.data.accounts.map((account) => account.id));
    return { accounts: parsed.data.accounts, removed: parsed.data.removed ?? [] };
  }
  private async write({ accounts, removed }: Kept) {
    await writeLocalJson(this.file, {
      schemaVersion: 1,
      accounts,
      ...(removed.length && { removed }),
    });
    this.written++;
    this.ids = new Set(accounts.map((account) => account.id));
  }

  /** The further accounts of one CLI, in the order they were added. */
  async of(agent: AgentId): Promise<CliAccount[]> {
    if (!takesAccounts(agent)) return [];
    return (await this.read()).filter((account) => account.agent === agent);
  }
  /** The folder of an account. */
  folder(id: string) {
    return path.join(this.root, accountId.parse(id));
  }
  /**
   * What a CLI is started with to use an account: the variable that names its folder.
   * Nothing for the CLI's own account, nor for one this device does not have, as one
   * chosen on another device or since removed.
   */
  async env(agent: AgentId, id: string | undefined): Promise<Record<string, string>> {
    if (!id || !takesAccounts(agent)) return {};
    // In its turn among the changes: a folder is never made again for an account just removed.
    return this.queue.run(async () => {
      if (!(await this.read()).some((account) => account.agent === agent && account.id === id))
        return {};
      const folder = this.folder(id);
      // Codex takes only a folder that is there.
      await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      return { [accountFolderVariables[agent]]: folder };
    });
  }
  /** Whether this device has the account. */
  async has(agent: AgentId, id: string | undefined) {
    return !!id && (await this.of(agent)).some((account) => account.id === id);
  }

  private named(accounts: CliAccount[], agent: AccountAgent, name: string, but?: string) {
    const given = accountName.safeParse(name);
    if (!given.success)
      throw Error(
        t(
          'アカウントの名前は 1〜40 文字で入力してください。',
          'Give the account a name of 1 to 40 characters.',
        ),
      );
    const same = (other: string) => other.toLocaleLowerCase() === given.data.toLocaleLowerCase();
    if (accounts.some((one) => one.agent === agent && one.id !== but && same(one.name)))
      throw Error(
        t(
          `「${given.data}」という名前のアカウントはすでにあります。`,
          `An account named "${given.data}" is already there.`,
        ),
      );
    return given.data;
  }
  private taking(agent: AgentId): AccountAgent {
    if (!takesAccounts(agent))
      throw Error(t('この CLI のアカウントは 1 つです。', 'This CLI has one account.'));
    return agent;
  }

  /** A new account with an empty folder, to be signed in to. */
  add(agent: AgentId, name: string) {
    return this.queue.run(async () => {
      const cli = this.taking(agent);
      const kept = await this.load();
      const { accounts } = kept;
      if (accounts.filter((one) => one.agent === cli).length >= accountLimit)
        throw Error(
          t(
            `アカウントは CLI ごとに ${accountLimit} 個まで追加できます。`,
            `A CLI can have ${accountLimit} added accounts at most.`,
          ),
        );
      const account: CliAccount = {
        id: randomUUID(),
        agent: cli,
        name: this.named(accounts, cli, name),
      };
      await fs.mkdir(this.folder(account.id), { recursive: true, mode: 0o700 });
      await this.write({ ...kept, accounts: [...accounts, account] });
      return account;
    });
  }
  rename(agent: AgentId, id: string, name: string) {
    return this.queue.run(async () => {
      const cli = this.taking(agent);
      const kept = await this.load();
      const account = kept.accounts.find((one) => one.agent === cli && one.id === id);
      if (!account) throw this.missing();
      account.name = this.named(kept.accounts, cli, name, id);
      await this.write(kept);
    });
  }
  /**
   * Removes an account with its folder: the CLI's sign-in for it, and the sessions it
   * kept there. The list is written first, with the account off it and written down as
   * removed, so a folder that could not go now is no account any more and `sweep`
   * removes it when irori next starts.
   */
  remove(agent: AgentId, id: string) {
    return this.queue.run(async () => {
      const cli = this.taking(agent);
      const kept = await this.load();
      if (!kept.accounts.some((one) => one.agent === cli && one.id === id)) throw this.missing();
      await this.write({
        accounts: kept.accounts.filter((one) => one.id !== id),
        removed: [...new Set([...kept.removed, id])],
      });
      await this.discard(this.folder(id));
      await this.forget(id);
    });
  }
  /** No place is said to have been last used with an account that is gone. */
  private forget(id: string) {
    return this.usesQueue
      .run(async () => {
        const last = await this.readUses();
        const still = Object.fromEntries(
          Object.entries(last)
            .map(([place, there]) => [
              place,
              Object.fromEntries(Object.entries(there).filter(([, used]) => used !== id)),
            ])
            .filter(([, there]) => Object.keys(there).length > 0),
        );
        if (JSON.stringify(still) !== JSON.stringify(last))
          await writeLocalJson(this.usesFile, { schemaVersion: 1, last: still });
      })
      .catch((error) => console.warn('The last accounts could not be written', String(error)));
  }
  /**
   * Removes the folders of the accounts the person removed: one a program holding a
   * file open kept from going, or one a CLI wrote again as its account went. Only what
   * the list names as removed is deleted. A folder the list does not know, as after
   * the list was taken away and begun again, may hold a sign-in and stays; so does
   * every folder with a list that cannot be read.
   */
  sweep() {
    return this.queue.run(async () => {
      const kept = await this.load();
      if (!kept.removed.length) return;
      const left: string[] = [];
      for (const id of kept.removed) {
        // An id the list names both ways is an account: its folder is not touched.
        if (kept.accounts.some((account) => account.id === id)) continue;
        const folder = this.folder(id);
        await this.discard(folder);
        if (await fs.stat(folder).catch(() => undefined)) left.push(id);
      }
      await this.write({ accounts: kept.accounts, removed: left });
    });
  }
  /** A folder that cannot go now, as with a file held open on Windows, is left for `sweep`. */
  private discard(folder: string) {
    return fs
      .rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      .catch((error) => console.warn('An account folder could not be removed', String(error)));
  }
  private missing() {
    return Error(t('このアカウントはもうありません。', 'This account is no longer there.'));
  }
}
