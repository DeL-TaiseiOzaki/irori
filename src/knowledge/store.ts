import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { hash } from '../host/files';
import { readLocalJson, writeLocalFile, writeLocalJson } from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';
import {
  sourceRef,
  sourceDestination,
  sourceVersion,
  runRecord,
  artifactRecord,
  type SourceRef,
  type SourceVersion,
  type RunRecord,
  type ArtifactRecord,
  type KnowledgeHistory,
  type SourceLocation,
} from '../domain/knowledge';
import { runOutcomes, type StartRun } from '../domain/types';
import { runChange, runChangeLimit } from '../domain/run-changes';
import { t } from '../domain/i18n';
import { movedPath, type LayerMove } from '../domain/layers';

/** The largest file kept as a material. */
const materialLimit = 64 * 1024 * 1024;

const ended = z.object({
  outcome: z.enum(runOutcomes),
  changes: z.array(runChange).max(runChangeLimit).optional(),
});

/** Keeps disk work bounded even when an immutable record directory has years of runs. */
async function parallel<T, R>(items: T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  let failure: { error: unknown } | undefined;
  await Promise.all(
    Array.from({ length: Math.min(8, items.length) }, async () => {
      for (;;) {
        const index = next++;
        if (index >= items.length || failure) return;
        try {
          results[index] = await read(items[index]);
        } catch (error) {
          failure ??= { error };
          return;
        }
      }
    }),
  );
  if (failure) throw failure.error;
  return results;
}

interface RememberedRecord {
  size: number;
  mtime: number;
  at: string;
  value?: RunRecord | ArtifactRecord;
}

/** Private immutable bytes and observations. No transcripts or cross-KB metadata are published. */
export class KnowledgeStore {
  readonly directory: string;
  private queue = new SerialQueue();
  private records = new Map<string, RememberedRecord>();
  private outcomes = new Map<
    string,
    { size: number; mtime: number; ended: Pick<RunRecord, 'outcome' | 'changes'> }
  >();
  private histories = new Map<string, Promise<KnowledgeHistory>>();
  constructor(
    dataDir: string,
    private resolve: (ref: SourceRef) => Promise<string>,
  ) {
    this.directory = path.join(dataDir, 'knowledge');
  }
  blobPath(digest: string) {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid source version');
    return path.join(this.directory, 'blobs', digest);
  }
  async bytes(version: SourceVersion) {
    const file = this.blobPath(version.hash);
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size !== version.size || stat.size > materialLimit)
      throw Error(
        t(
          '保持した資料の整合性を確認できません。',
          'Could not verify the integrity of the kept material.',
        ),
      );
    const bytes = await fs.readFile(file);
    if (bytes.length !== version.size || hash(bytes) !== version.hash)
      throw Error(
        t(
          '保持した資料の整合性を確認できません。',
          'Could not verify the integrity of the kept material.',
        ),
      );
    return bytes;
  }
  capture(ref: SourceRef): Promise<SourceVersion> {
    return this.queue.run(async () => {
      sourceRef.parse(ref);
      const filename = await this.resolve(ref);
      const stat = await fs.stat(filename);
      if (!stat.isFile() || stat.size > materialLimit)
        throw Error(
          t(
            '保持できる資料は 64 MiB 以下のファイルです。',
            'Only files of 64 MiB or less can be kept as materials.',
          ),
        );
      const bytes = await fs.readFile(filename);
      if (bytes.length > materialLimit)
        throw Error(t('資料のサイズ上限を超えています。', 'The material exceeds the size limit.'));
      const digest = hash(bytes);
      // Re-read to reject a file that changed while being observed (no filesystem snapshot claim).
      if (hash(await fs.readFile(filename)) !== digest)
        throw Error(t('資料が変更中です。', 'The material is changing.'));
      const { filename: indexFile, entries: index } = await this.index(ref.scopeId);
      const known = Object.hasOwn(index, ref.path);
      const id = known ? index[ref.path] : randomUUID();
      if (!known) {
        index[ref.path] = id;
        await writeLocalJson(indexFile, index);
      }
      const blob = this.blobPath(digest);
      try {
        if (hash(await fs.readFile(blob)) !== digest)
          throw Error(t('保持した資料が破損しています。', 'The kept material is corrupted.'));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        await writeLocalFile(blob, bytes);
      }
      return { ...ref, id, hash: digest, size: bytes.length, capturedAt: new Date().toISOString() };
    });
  }
  async begin(id: string, input: StartRun, request?: string) {
    const references = [
      ...(input.sources ?? []),
      ...(input.notePath ? [{ scopeId: input.scopeId, path: input.notePath }] : []),
    ];
    const unique = references.filter(
      (ref, i) =>
        references.findIndex(
          (other) => other.scopeId === ref.scopeId && other.path === ref.path,
        ) === i,
    );
    const sources: SourceVersion[] = [];
    for (const ref of unique) sources.push(await this.capture(ref));
    const record = runRecord.parse({
      id,
      scopeId: input.scopeId,
      agent: input.agent,
      createdAt: new Date().toISOString(),
      sources,
      request,
    });
    await this.immutable(path.join(this.directory, 'runs', input.scopeId, `${id}.json`), record);
    return record;
  }
  /** Where a space's runs record their outcomes, one file per run. */
  private outcomesFolder(scopeId: string) {
    return path.join(this.directory, 'outcomes', scopeId);
  }
  private outcomeFile(scopeId: string, runId: string) {
    return path.join(this.outcomesFolder(scopeId), `${runId}.json`);
  }
  async finish(
    record: RunRecord,
    outcome: NonNullable<RunRecord['outcome']>,
    changes?: RunRecord['changes'],
  ) {
    // A file's changed lines are kept while the record stays small; past that it opens whole.
    let room = 256 * 1024;
    await this.immutable(this.outcomeFile(record.scopeId, record.id), {
      outcome,
      ...(changes?.length && {
        changes: changes.map(({ diff, ...file }) =>
          diff && (room -= JSON.stringify(diff).length) >= 0 ? { ...file, diff } : file,
        ),
      }),
    });
  }
  private async immutable(filename: string, record: unknown) {
    try {
      await fs.access(filename);
      throw Error('An immutable record already exists');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await writeLocalJson(filename, record);
  }
  async history(scopeId: string): Promise<KnowledgeHistory> {
    z.uuid().parse(scopeId);
    const pending = this.histories.get(scopeId);
    if (pending) return pending.then((history) => structuredClone(history));
    const next = this.readHistory(scopeId).finally(() => this.histories.delete(scopeId));
    this.histories.set(scopeId, next);
    return next.then((history) => structuredClone(history));
  }
  private async latest<T extends RunRecord | ArtifactRecord>(
    scopeId: string,
    kind: string,
    parse: (value: unknown) => T,
    date: (value: T) => string,
  ): Promise<T[]> {
    const dir = path.join(this.directory, kind, scopeId);
    const names = await fs.readdir(dir).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
      return [];
    });
    const filenames = names
      .filter((name) => /^[a-f0-9-]{36}\.json$/.test(name))
      .map((name) => path.join(dir, name));
    const present = new Set(filenames);
    for (const file of this.records.keys())
      if (path.dirname(file) === dir && !present.has(file)) this.records.delete(file);
    const retained: RememberedRecord[] = [];
    const records = await parallel(filenames, async (file) => {
      const stat = await fs.stat(file);
      let record = this.records.get(file);
      if (!record || record.size !== stat.size || record.mtime !== stat.mtimeMs) {
        const value = parse(await readLocalJson(file, null));
        record = { size: stat.size, mtime: stat.mtimeMs, at: date(value), value };
        this.records.set(file, record);
      }
      if (record.value) {
        retained.push(record);
        if (retained.length > 100) {
          let oldest = 0;
          for (let i = 1; i < retained.length; i++)
            if (retained[i].at.localeCompare(retained[oldest].at) < 0) oldest = i;
          retained.splice(oldest, 1)[0].value = undefined;
        }
      }
      return { file, record };
    });
    // UUID filenames and mtimes do not order createdAt. The first pass must
    // validate every record; later passes keep just its date and file stamp.
    records.sort((a, b) => b.record.at.localeCompare(a.record.at));
    for (const { record } of records.slice(100)) record.value = undefined;
    return parallel(records.slice(0, 100), async ({ file, record }) => {
      record.value ??= parse(await readLocalJson(file, null));
      return structuredClone(record.value) as T;
    });
  }
  private async readHistory(scopeId: string): Promise<KnowledgeHistory> {
    const runs = await this.latest(
      scopeId,
      'runs',
      (value) => runRecord.parse(value),
      (run) => run.createdAt,
    );
    const enriched = await parallel(runs, async (run) => {
      const file = this.outcomeFile(scopeId, run.id);
      const stat = await fs.stat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      let cached = this.outcomes.get(file);
      if (!stat) {
        this.outcomes.delete(file);
        cached = undefined;
      } else if (!cached || cached.size !== stat.size || cached.mtime !== stat.mtimeMs) {
        const state = await readLocalJson(file, null);
        cached = {
          size: stat.size,
          mtime: stat.mtimeMs,
          ended: state ? ended.parse(state) : {},
        };
        this.outcomes.set(file, cached);
      }
      return { ...run, ...cached?.ended };
    });
    const selected = new Set(runs.map((run) => this.outcomeFile(scopeId, run.id)));
    const outcomes = this.outcomesFolder(scopeId);
    for (const file of this.outcomes.keys())
      if (path.dirname(file) === outcomes && !selected.has(file)) this.outcomes.delete(file);
    return {
      runs: enriched,
      artifacts: await this.latest(
        scopeId,
        'artifacts',
        (value) => artifactRecord.parse(value),
        (record) => record.registeredAt,
      ),
    };
  }
  async artifact(ref: SourceRef, runId: string) {
    sourceRef.parse(ref);
    z.uuid().parse(runId);
    const run = runRecord.parse(
      await readLocalJson(path.join(this.directory, 'runs', ref.scopeId, `${runId}.json`), null),
    );
    if (run.scopeId !== ref.scopeId)
      throw Error(
        t(
          '成果物が実行したスペースと異なります。',
          'The output is not in the space where the run happened.',
        ),
      );
    const source = await this.capture(ref);
    const record = artifactRecord.parse({
      id: randomUUID(),
      runId,
      source,
      registeredAt: new Date().toISOString(),
      evidence: 'manual-registration',
    });
    await this.immutable(
      path.join(this.directory, 'artifacts', ref.scopeId, `${record.id}.json`),
      record,
    );
    return record;
  }
  async sourceText(version: SourceVersion) {
    sourceVersion.parse(version);
    if (version.size > 2 * 1024 * 1024)
      throw Error(
        t(
          'この資料のプレビューは 2 MiB を超えています。',
          'This material is over 2 MiB, too large to preview.',
        ),
      );
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await this.bytes(version));
    if (text.includes('\0'))
      throw Error(t('この資料はバイナリ形式です。', 'This material is a binary file.'));
    return text;
  }
  private async index(scopeId: string) {
    z.uuid().parse(scopeId);
    const filename = path.join(this.directory, `index-${scopeId}.json`);
    const parsed = z.record(z.string(), z.uuid()).parse(await readLocalJson(filename, {}));
    const entries: Record<string, string> = Object.assign(Object.create(null), parsed);
    if (new Set(Object.values(entries)).size !== Object.keys(entries).length)
      throw Error(
        t('資料 ID の登録が重複しています。', 'The material ID is registered more than once.'),
      );
    return { filename, entries };
  }
  locate(version: SourceVersion): Promise<SourceLocation> {
    return this.queue.run(async () => {
      sourceVersion.parse(version);
      const { entries } = await this.index(version.scopeId);
      const relative = Object.keys(entries).find((key) => entries[key] === version.id);
      if (!relative) return { state: 'unbound' };
      const current = { scopeId: version.scopeId, path: relative };
      try {
        const filename = await this.resolve(current);
        const stat = await fs.stat(filename);
        if (!stat.isFile()) return { state: 'unavailable', current };
        if (stat.size !== version.size || stat.size > materialLimit)
          return { state: 'changed', current };
        const digest = hash(await fs.readFile(filename));
        return { state: digest === version.hash ? 'matching' : 'changed', current };
      } catch (error) {
        return {
          state: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unavailable',
          current,
        };
      }
    });
  }
  /** Keeps the material IDs of a renamed layer folder's files at their new paths (ADR 024). */
  renameFolder(scopeId: string, move: LayerMove) {
    return this.queue.run(async () => {
      const { filename, entries } = await this.index(scopeId);
      let changed = false;
      const next: Record<string, string> = Object.create(null);
      for (const [key, id] of Object.entries(entries)) {
        const moved = movedPath(move, key);
        if (moved !== undefined) changed = true;
        next[moved ?? key] = id;
      }
      if (changed) await writeLocalJson(filename, next);
    });
  }
  rebind(previous: SourceVersion, next: SourceRef) {
    return this.queue.run(async () => {
      sourceVersion.parse(previous);
      sourceDestination.parse(next);
      if (previous.scopeId !== next.scopeId)
        throw Error(
          t('別のスペースへの再接続はできません。', 'Cannot reconnect to another space.'),
        );
      const { filename: indexFile, entries: index } = await this.index(next.scopeId);
      const current = Object.keys(index).find((key) => index[key] === previous.id);
      if (!current || Object.hasOwn(index, next.path))
        throw Error(
          t('資料の登録状態が変わっています。', 'The material registration has changed.'),
        );
      // Copies never inherit an existing identity. Only explicitly reconnect a missing source.
      let missing = false;
      try {
        await this.resolve({ scopeId: previous.scopeId, path: current });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        missing = true;
      }
      if (!missing)
        throw Error(
          t('現在の場所に資料があります。', 'The material is still at its current location.'),
        );
      await this.bytes(previous);
      const filename = await this.resolve(next);
      const stat = await fs.stat(filename);
      if (!stat.isFile() || stat.size !== previous.size || stat.size > materialLimit)
        throw Error(
          t('移動先の版が一致しません。', 'The version at the destination does not match.'),
        );
      if (
        hash(await fs.readFile(filename)) !== previous.hash ||
        hash(await fs.readFile(filename)) !== previous.hash
      )
        throw Error(
          t('移動先の版が一致しません。', 'The version at the destination does not match.'),
        );
      // Resolve again before recording; preserve all historical paths and bytes.
      if ((await this.resolve(next)) !== filename)
        throw Error(t('移動先が変更中です。', 'The destination is changing.'));
      delete index[current];
      index[next.path] = previous.id;
      await writeLocalJson(indexFile, index);
    });
  }
}
