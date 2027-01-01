import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { SessionWork } from '../agents/session-work';
import {
  readWorkSnapshot,
  workRevision,
  writeWorkSnapshot,
  type WorkFile,
} from '../agents/work-snapshot';
import { SerialQueue } from '../host/serial-queue';
import type { WorkFolders } from '../host/work-folders';
import { t } from '../domain/i18n';

type Lease = {
  scopeId: string;
  conversationId: string;
  path: string;
  session: Awaited<ReturnType<SessionWork['acquire']>>;
  inode: bigint;
  revision: string;
};

async function child(folder: string, name: string) {
  const dir = path.join(folder, name);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  if ((await fs.realpath(dir)) !== dir || !(await fs.lstat(dir)).isDirectory())
    throw Error('Invalid session work directory');
  return dir;
}

/**
 * The folder is the copy of a Sandbox whose sessions are on the person's device (ADR
 * 112): no agent of the host works in it. One an earlier version made is such a copy too.
 */
const hosted = { place: 'hosted', legacy: async () => 'hosted' };

/** The host keeps both scratch and incoming hand-off files under the same retention rules. */
export class HostedWork {
  private work: SessionWork;
  private leases = new Map<string, Lease>();
  private queue = new SerialQueue();

  constructor(
    dataDir: string,
    private folders: WorkFolders,
  ) {
    this.work = new SessionWork(dataDir);
  }

  async send(scopeId: string, conversationId: string, name: string, bytes: Uint8Array) {
    const session = await this.work.acquire(
      await this.folders.prepare(scopeId),
      conversationId,
      hosted,
    );
    try {
      // Sending to the current center must survive the end-of-turn snapshot replacement.
      const dir = await child(session.path, 'incoming');
      const { name: stem, ext } = path.parse(name);
      for (let count = 1; count < 1000; count++) {
        const target = path.join(dir, count === 1 ? name : `${stem} ${count}${ext}`);
        try {
          await fs.writeFile(target, bytes, { flag: 'wx', mode: 0o600 });
          return target;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      throw Error('No free name was found in the work folder.');
    } finally {
      await session.release();
    }
  }

  open(scopeId: string, conversationId: string) {
    return this.queue.run(async () => {
      const session = await this.work.acquire(
        await this.folders.prepare(scopeId),
        conversationId,
        hosted,
      );
      try {
        const folder = await child(session.path, 'center');
        const files = await readWorkSnapshot(folder);
        // Reopening after a connection loss invalidates the old token. A delayed
        // upload from the previous device cannot overwrite the new turn.
        for (const [token, existing] of this.leases) {
          if (existing.scopeId === scopeId && existing.conversationId === conversationId) {
            this.leases.delete(token);
            await existing.session.release();
          }
        }
        const token = randomUUID();
        this.leases.set(token, {
          scopeId,
          conversationId,
          path: folder,
          session,
          revision: workRevision(files),
          inode: (await fs.lstat(folder, { bigint: true })).ino,
        });
        return { token, path: folder, files, protected: session.protected };
      } catch (error) {
        await session.release();
        throw error;
      }
    });
  }

  close(scopeId: string, token: string, files?: WorkFile[], protect?: boolean) {
    return this.queue.run(async () => {
      const lease = this.leases.get(token);
      if (!lease || lease.scopeId !== scopeId) throw Error('Invalid session work lease');
      this.leases.delete(token);
      try {
        if (files) {
          // Recheck the session's identity and configured base after the remote turn.
          const current = await this.work.acquire(
            await this.folders.prepare(scopeId),
            lease.conversationId,
            hosted,
          );
          try {
            if (
              path.join(current.path, 'center') !== lease.path ||
              (await fs.lstat(lease.path, { bigint: true })).ino !== lease.inode
            )
              throw Error(
                t('SSH ホスト側のセッションの作業フォルダが変わりました。', 'Session work moved'),
              );
            await writeWorkSnapshot(lease.path, files, lease.revision);
          } finally {
            await current.release();
          }
        }
        if (protect === true) await lease.session.protect();
        if (protect === false) await lease.session.unprotect();
      } catch (error) {
        await lease.session.protect();
        throw error;
      } finally {
        await lease.session.release();
      }
    });
  }

  dispose() {
    return this.queue.run(async () => {
      await Promise.allSettled([...this.leases.values()].map((lease) => lease.session.release()));
      this.leases.clear();
    });
  }
}
