import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  draftKey,
  draftValue,
  draftRevision,
  type DraftKey,
  type DraftValue,
  type DraftRecord,
} from '../domain/drafts';
import { FileService, hash } from './files';
import { textFileByteLimit } from '../domain/viewers';
import { SerialQueue } from './serial-queue';
import { isMissing, writeLocalJson } from './local-json';
import { t } from '../domain/i18n';

const storedDraft = draftValue
  .extend({
    schemaVersion: z.literal(1),
    identity: z.string().regex(/^[a-f0-9]{64}$/),
    revision: z.uuid(),
    updatedAt: z.iso.datetime(),
  })
  .strict();
const maxRecordBytes = 13 * 1024 * 1024; // JSON may escape every character; text itself is bounded to 2 MiB.

export class DraftService {
  private queue = new SerialQueue();
  /**
   * What stands for the folder of a vault that is not on this device (ADR 061):
   * its drafts are kept here all the same, under its host and its folder there.
   */
  elsewhere: (scopeId: string) => string | undefined = () => undefined;
  /** A draft was saved: every window showing it reads it again (#877). */
  onWrite: (key: DraftKey, revision: string) => void = () => {};
  constructor(private files: Pick<FileService, 'dataDir' | 'get'>) {}
  idle() {
    return this.queue.idle();
  }
  private async target(raw: DraftKey) {
    const key = draftKey.parse(raw);
    // The irori agent's words are its workspace's, whatever folder it works in, and the
    // home's box is its own. A Schema's are its owner's: a vault, the irori agent or the
    // shared Schema, which is no vault.
    const root =
      key.kind === 'irori-composer'
        ? key.workspace
        : key.kind === 'schema' || key.kind === 'home'
          ? (this.elsewhere(key.scopeId) ?? key.scopeId)
          : (this.elsewhere(key.scopeId) ?? (await fs.realpath(this.files.get(key.scopeId).root)));
    const identity = hash(
      JSON.stringify([
        root,
        key.scopeId,
        key.kind,
        key.kind === 'composer' ? key.agent : key.kind === 'git-resolution' ? key.path : '',
        // The first column's drafts keep the identity they had before columns existed.
        ...((key.kind === 'composer' || key.kind === 'irori-composer') && key.column
          ? [key.column]
          : []),
        ...(key.kind === 'composer' && key.fresh ? ['new'] : []),
        // The vault's own commit message keeps the identity it had before submodules.
        ...((key.kind === 'git-commit' || key.kind === 'git-review') && key.repository
          ? [key.repository]
          : []),
      ]),
    );
    const directory = path.join(this.files.dataDir, 'drafts');
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(directory)).isDirectory())
      throw Error(
        t(
          '下書きの保存先が通常のフォルダではありません。',
          'Draft storage must be an ordinary directory',
        ),
      );
    return { key, identity, filename: path.join(directory, `${identity}.json`) };
  }
  private async readTarget(
    target: Awaited<ReturnType<DraftService['target']>>,
  ): Promise<DraftRecord | null> {
    try {
      const stat = await fs.lstat(target.filename);
      if (!stat.isFile() || stat.size > maxRecordBytes)
        throw Error(t('下書きの記録が正しくありません。', 'Invalid draft record'));
      const text = await fs.readFile(target.filename, 'utf8');
      let record: z.infer<typeof storedDraft>;
      try {
        record = storedDraft.parse(JSON.parse(text));
      } catch (cause) {
        throw Error(t('下書きの記録が正しくありません。', 'Invalid draft record'), { cause });
      }
      if (record.identity !== target.identity)
        throw Error(t('下書きの記録が別の下書きのものです。', 'Draft identity mismatch'));
      if (record.text !== null && Buffer.byteLength(record.text) > textFileByteLimit)
        throw Error(t('下書きが 2 MiB を超えています。', 'Draft is too large'));
      if (target.key.kind === 'git-resolution' && record.text !== null && !record.baseVersion)
        throw Error(
          t('競合の下書きに、元の Git の版がありません。', 'Conflict draft has no base version'),
        );
      return {
        text: record.text,
        baseVersion: record.baseVersion,
        revision: record.revision,
        updatedAt: record.updatedAt,
      };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
  read(key: DraftKey) {
    return this.queue.run(async () => this.readTarget(await this.target(key)));
  }
  write(rawKey: DraftKey, rawValue: DraftValue, expectedRevision: string | null) {
    return this.queue.run(async () => {
      const target = await this.target(rawKey);
      const value = draftValue.parse(rawValue);
      draftRevision.parse(expectedRevision);
      if (value.text !== null && Buffer.byteLength(value.text) > textFileByteLimit)
        throw Error(t('下書きが 2 MiB を超えています。', 'Draft is too large'));
      if (target.key.kind === 'git-resolution' && value.text !== null && !value.baseVersion)
        throw Error(
          t(
            '競合の下書きには、元の Git の版が必要です。',
            'Conflict draft requires its base version',
          ),
        );
      const existing = await this.readTarget(target);
      if ((existing?.revision ?? null) !== expectedRevision)
        throw Error(
          t(
            '別のウィンドウか操作で下書きが変更されました。再試行すると、ここに表示している文で置き換えます。',
            'Another window or action changed the draft. Retry replaces it with the text shown here.',
          ),
        );
      const record: DraftRecord = {
        ...value,
        revision: randomUUID(),
        updatedAt: new Date().toISOString(),
      };
      await writeLocalJson(target.filename, {
        schemaVersion: 1,
        identity: target.identity,
        ...record,
      });
      this.onWrite(target.key, record.revision);
      return record;
    });
  }
}
