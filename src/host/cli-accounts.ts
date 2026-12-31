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
});
/** A further account as this device keeps it: its CLI, irori's name for its folder, the person's name for it. */
export type CliAccount = z.infer<typeof record>['accounts'][number];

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
  private file: string;
  private root: string;
  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'cli-accounts.json');
    this.root = path.join(dataDir, 'cli-accounts');
  }

  private async read(): Promise<CliAccount[]> {
    const parsed = record.safeParse(
      await readLocalJson(this.file, { schemaVersion: 1, accounts: [] }),
    );
    // A list that cannot be read is not replaced by an empty one: its folders hold sign-ins.
    if (!parsed.success)
      throw Error(
        t(
          `CLI のアカウントの一覧（${this.file}）を読めません。`,
          `The list of CLI accounts (${this.file}) cannot be read.`,
        ),
      );
    return parsed.data.accounts;
  }
  private write(accounts: CliAccount[]) {
    return writeLocalJson(this.file, { schemaVersion: 1, accounts });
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
    if (!(await this.of(agent)).some((account) => account.id === id)) return {};
    const folder = this.folder(id);
    // Codex takes only a folder that is there.
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    return { [accountFolderVariables[agent]]: folder };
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
      const accounts = await this.read();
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
      await this.write([...accounts, account]);
      return account;
    });
  }
  rename(agent: AgentId, id: string, name: string) {
    return this.queue.run(async () => {
      const cli = this.taking(agent);
      const accounts = await this.read();
      const account = accounts.find((one) => one.agent === cli && one.id === id);
      if (!account) throw this.missing();
      account.name = this.named(accounts, cli, name, id);
      await this.write(accounts);
    });
  }
  /**
   * Removes an account with its folder: the CLI's sign-in for it, and the sessions it
   * kept there. The list is written first, so a folder that could not be removed is
   * no account any more.
   */
  remove(agent: AgentId, id: string) {
    return this.queue.run(async () => {
      const cli = this.taking(agent);
      const accounts = await this.read();
      if (!accounts.some((one) => one.agent === cli && one.id === id)) throw this.missing();
      await this.write(accounts.filter((one) => one.id !== id));
      await fs.rm(this.folder(id), { recursive: true, force: true });
    });
  }
  private missing() {
    return Error(t('このアカウントはもうありません。', 'This account is no longer there.'));
  }
}
