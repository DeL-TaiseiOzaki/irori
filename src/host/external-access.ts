import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { AgentEvent } from '../domain/types';
import { t } from '../domain/i18n';
import {
  externalConnectionInput,
  externalJobInput,
  externalJobStates,
  externalFileListInput,
  externalFileReadInput,
  externalFileSearchInput,
  externalFileWriteInput,
  type ExternalConnection,
  type ExternalConnectionInput,
  type ExternalDesktopConnectionFile,
  type ExternalInfo,
  type ExternalJob,
  type ExternalJobInput,
  type ExternalVault,
} from '../domain/external-access';
import { isMissing, writeExclusive, writeLocalJson } from './local-json';
import { SerialQueue } from './serial-queue';
import type { ExternalVaultFileHost } from './external-vault-files';

export interface ExternalAccessHost {
  files?: ExternalVaultFileHost;
  catalog(): Promise<{
    workspaces: { id: string; name: string; scopeIds: string[] }[];
    vaults: ExternalVault[];
  }>;
  start(
    job: ExternalJob,
    connection: ExternalConnection,
    bindConversation: (id: string) => Promise<void>,
  ): Promise<{ conversationId: string; runId: string }>;
  cancel(runId: string): Promise<void>;
}

export class ExternalAccessError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ExternalAccessError';
  }
}

const terminal = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);
const textLimit = 65536;
const requestLimit = 192 * 1024;
const fileRequestLimit = 1024 * 1024;
const jobLimit = 2000;
const connectionLimit = 100;
const activeJobLimit = 8;
const date = z.string().datetime({ offset: true });
const connectionRecord = externalConnectionInput.extend({
  id: z.uuid(),
  createdAt: date,
  revokedAt: date.optional(),
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
type ConnectionRecord = z.infer<typeof connectionRecord>;
const storedConnections = z
  .object({
    version: z.literal(1),
    connections: z.array(connectionRecord).max(connectionLimit),
  })
  .strict();
const jobRecord = externalJobInput
  .extend({
    id: z.uuid(),
    connectionId: z.uuid(),
    connectionLabel: z.string().max(120),
    createdAt: date,
    updatedAt: date,
    state: z.enum(externalJobStates),
    conversationId: z.uuid().optional(),
    runId: z.uuid().optional(),
    result: z.string().max(textLimit).optional(),
    error: z.string().max(2048).optional(),
    attention: z.enum(['permission', 'question']).optional(),
  })
  .strict();

/** The same user-state directory that irori-cli uses, independent of vaults. */
export function externalConnectionsDirectory(env: NodeJS.ProcessEnv = process.env): string {
  if (env.IRORI_CLI_CONFIG_DIR) return path.resolve(env.IRORI_CLI_CONFIG_DIR);
  const base =
    process.platform === 'win32'
      ? env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
      : env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  return path.join(base, 'irori-cli');
}

const copy = <T>(value: T): T => structuredClone(value);
function problem(code: string, status: number, message: string): never {
  throw new ExternalAccessError(code, status, message);
}

async function privateDirectory(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink())
    throw Error(
      t(
        '外部接続の保存先が通常のフォルダではありません。',
        'External connection storage must be an ordinary directory.',
      ),
    );
  if (process.platform !== 'win32' && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid!()))
    throw Error(
      t(
        '外部接続の保存先は、自分だけが使える権限にしてください。',
        'External connection storage must be private to the current user.',
      ),
    );
}

async function privateJson(filename: string, limit = 1024 * 1024): Promise<unknown> {
  const info = await lstat(filename);
  if (!info.isFile() || info.size > limit)
    throw Error(
      t(
        '外部接続の記録が通常のファイルではないか、大きすぎます。',
        'External connection metadata must be a bounded ordinary file.',
      ),
    );
  if (process.platform !== 'win32' && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid!()))
    throw Error(
      t(
        '外部接続の記録は、自分だけが使える権限にしてください。',
        'External connection metadata must be private to the current user.',
      ),
    );
  const file = await open(
    filename,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.size > limit)
      throw Error(
        t(
          '外部接続の記録が通常のファイルではないか、大きすぎます。',
          'External connection metadata must be a bounded ordinary file.',
        ),
      );
    try {
      return JSON.parse(await file.readFile('utf8')) as unknown;
    } catch {
      throw Error(
        t('外部接続の記録を読み取れません。', 'External connection metadata could not be read.'),
      );
    }
  } finally {
    await file.close();
  }
}

/**
 * A desktop-owned loopback service. Only the trusted desktop HostAPI creates
 * grants; external callers receive scoped metadata and their own native jobs.
 */
export class ExternalAccessService {
  private readonly directory: string;
  private readonly connectionsDir: string;
  private readonly records = new Map<string, ConnectionRecord>();
  private readonly jobRecords = new Map<string, ExternalJob>();
  private readonly queue = new SerialQueue();
  private readonly pendingWrites = new Set<string>();
  private readonly requests = new Map<string, Set<string>>();
  private server?: http.Server;
  private address?: string;
  private closing = false;
  private closeTask?: Promise<void>;
  private ready = false;
  private generation = 0;
  private persistenceFailure?: unknown;

  constructor(
    dataDir: string,
    private readonly host: ExternalAccessHost,
    options: { connectionsDir?: string } = {},
  ) {
    this.directory = path.join(dataDir, 'external-access');
    this.connectionsDir = path.resolve(options.connectionsDir ?? externalConnectionsDirectory());
  }

  private descriptorPath(name: string) {
    return path.join(this.connectionsDir, `${name}.json`);
  }
  private jobPath(id: string) {
    return path.join(this.directory, 'jobs', `${id}.json`);
  }
  private checkReady() {
    if (this.persistenceFailure)
      problem(
        'STORAGE_ERROR',
        503,
        'External job state could not be saved. Check irori’s local data storage.',
      );
    if (!this.ready || this.closing)
      problem('OFFLINE', 503, 'irori external access is not available.');
  }
  private checkConnection(connection: ConnectionRecord) {
    this.checkReady();
    if (this.records.get(connection.id) !== connection || connection.revokedAt)
      problem('UNAUTHORIZED', 401, 'The external connection was revoked or irori restarted.');
  }
  private summary(record: ConnectionRecord): ExternalConnection {
    const { token: _token, ...value } = record;
    return { ...copy(value), connectionPath: this.descriptorPath(record.name) };
  }
  private async persistConnections() {
    await writeLocalJson(path.join(this.directory, 'connections.json'), {
      version: 1,
      connections: [...this.records.values()],
    });
  }
  private persistJob(job: ExternalJob) {
    return writeLocalJson(this.jobPath(job.id), job);
  }
  private changed(job: ExternalJob) {
    job.updatedAt = new Date().toISOString();
  }
  private scheduleSave(job: ExternalJob) {
    if (this.pendingWrites.has(job.id)) return;
    this.pendingWrites.add(job.id);
    void this.queue
      .run(async () => {
        this.pendingWrites.delete(job.id);
        await this.persistJob(job);
      })
      .catch((error) => {
        this.persistenceFailure = error;
      });
  }
  private descriptor(record: ConnectionRecord, active = true): ExternalDesktopConnectionFile {
    return {
      version: 2,
      kind: 'desktop',
      id: record.id,
      label: record.label,
      address: this.address!,
      token: record.token,
      createdAt: record.createdAt,
      active,
    };
  }
  private async descriptorOwned(record: ConnectionRecord): Promise<boolean> {
    try {
      const existing = await privateJson(this.descriptorPath(record.name), 16384);
      return (
        !!existing &&
        typeof existing === 'object' &&
        'version' in existing &&
        existing.version === 2 &&
        'kind' in existing &&
        existing.kind === 'desktop' &&
        'id' in existing &&
        existing.id === record.id
      );
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  async init(): Promise<void> {
    if (this.ready || this.server) throw Error('External access is already initialized.');
    await this.closeTask?.catch(() => {});
    await this.queue.idle();
    this.closeTask = undefined;
    this.generation++;
    this.closing = false;
    this.persistenceFailure = undefined;
    this.pendingWrites.clear();
    this.requests.clear();
    await privateDirectory(this.directory);
    await privateDirectory(path.join(this.directory, 'jobs'));
    await privateDirectory(this.connectionsDir);
    let raw: unknown;
    try {
      raw = await privateJson(path.join(this.directory, 'connections.json'));
    } catch (error) {
      if (!isMissing(error)) throw error;
      raw = { version: 1, connections: [] };
    }
    const parsed = storedConnections.safeParse(raw);
    if (!parsed.success)
      throw Error(
        t('外部接続の記録が正しくありません。', 'External connection metadata is invalid.'),
      );
    this.records.clear();
    for (const record of parsed.data.connections) {
      if (this.records.has(record.id))
        throw Error(
          t(
            '外部接続の記録で ID が重複しています。',
            'External connection metadata has duplicate identifiers.',
          ),
        );
      if (
        !record.revokedAt &&
        [...this.records.values()].some((other) => !other.revokedAt && other.name === record.name)
      )
        throw Error(
          t(
            '外部接続の記録で名前が重複しています。',
            'External connection metadata has duplicate active names.',
          ),
        );
      this.records.set(record.id, record);
    }
    this.jobRecords.clear();
    const files = (await readdir(path.join(this.directory, 'jobs'))).filter((name) =>
      /^[a-f0-9-]{36}\.json$/.test(name),
    );
    if (files.length > jobLimit)
      throw Error(
        t('外部ジョブの保存件数が上限を超えています。', 'External job storage exceeds its limit.'),
      );
    for (const name of files) {
      const parsedJob = jobRecord.safeParse(
        await privateJson(path.join(this.directory, 'jobs', name)),
      );
      if (
        !parsedJob.success ||
        name !== `${parsedJob.data.id}.json` ||
        !this.records.has(parsedJob.data.connectionId)
      )
        throw Error(t('外部ジョブの記録が正しくありません。', 'External job metadata is invalid.'));
      const job = parsedJob.data;
      if (
        [...this.jobRecords.values()].some(
          (other) => other.connectionId === job.connectionId && other.requestKey === job.requestKey,
        )
      )
        throw Error(
          t(
            '外部ジョブの記録でリクエストキーが重複しています。',
            'External job metadata has duplicate request keys.',
          ),
        );
      if (!terminal.has(job.state)) {
        job.state = 'interrupted';
        job.error = 'irori stopped before this job completed.';
        delete job.attention;
        this.changed(job);
        await this.persistJob(job);
      }
      this.jobRecords.set(job.id, job);
    }
    const server = http.createServer(
      { requestTimeout: 15000, headersTimeout: 5000 },
      (request, response) => {
        void this.answer(request, response).catch((error) => {
          if (!response.destroyed && !response.writableEnded) this.replyError(response, error);
        });
      },
    );
    this.server = server;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      this.address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      for (const record of this.records.values()) {
        if (record.revokedAt) {
          if (await this.descriptorOwned(record)) await unlink(this.descriptorPath(record.name));
          continue;
        }
        try {
          if (!(await this.descriptorOwned(record))) {
            await writeExclusive(
              this.descriptorPath(record.name),
              JSON.stringify(this.descriptor(record)) + '\n',
              0o600,
            );
            continue;
          }
          await writeLocalJson(this.descriptorPath(record.name), this.descriptor(record));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST')
            throw Error(
              `The connection name "${record.name}" belongs to another local connection file.`,
            );
          throw error;
        }
      }
      this.ready = true;
    } catch (error) {
      server.closeAllConnections();
      server.close();
      this.server = undefined;
      this.address = undefined;
      throw error;
    }
  }

  connections(): ExternalConnection[] {
    this.checkReady();
    return [...this.records.values()].map((record) => this.summary(record));
  }
  jobs(): ExternalJob[] {
    this.checkReady();
    return [...this.jobRecords.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 20)
      .map(copy);
  }
  private async info(record: ConnectionRecord): Promise<ExternalInfo> {
    this.checkConnection(record);
    const catalog = await this.host.catalog();
    this.checkConnection(record);
    const workspace = catalog.workspaces.find((item) => item.id === record.workspaceId);
    if (!workspace) problem('FORBIDDEN', 403, 'The selected workspace is no longer available.');
    const ids = new Set(record.scopeIds.filter((id) => workspace.scopeIds.includes(id)));
    const vaults = catalog.vaults.filter((vault) => ids.has(vault.scopeId));
    return {
      connection: {
        id: record.id,
        label: record.label,
        workspaceId: record.workspaceId,
        agent: record.agent,
        access: record.access,
        allowJobs: record.allowJobs,
        fileAccess: record.fileAccess ?? 'none',
      },
      workspace: { id: workspace.id, name: workspace.name },
      vaults: copy(vaults),
      ...(this.host.files
        ? {
            capabilities: [
              'vaults.list',
              'files.list',
              'files.read',
              'files.search',
              'files.write',
            ],
          }
        : {}),
    };
  }

  async createConnection(value: ExternalConnectionInput): Promise<ExternalConnection> {
    this.checkReady();
    const generation = this.generation;
    const parsed = externalConnectionInput.safeParse(value);
    if (!parsed.success)
      problem(
        'INVALID_REQUEST',
        400,
        t('外部接続の入力を読み取れませんでした。', 'The external connection could not be read.'),
      );
    const input = parsed.data;
    const catalog = await this.host.catalog();
    const workspace = catalog.workspaces.find((item) => item.id === input.workspaceId);
    if (
      !workspace ||
      input.scopeIds.some(
        (id) =>
          !workspace.scopeIds.includes(id) || !catalog.vaults.some((vault) => vault.scopeId === id),
      )
    )
      problem(
        'FORBIDDEN',
        403,
        t(
          '選んだワークスペースにある、このパソコンの vault を選んでください。',
          'Choose local vaults of the selected workspace.',
        ),
      );
    return this.queue.run(async () => {
      this.checkReady();
      if (generation !== this.generation)
        problem(
          'OFFLINE',
          503,
          t(
            'irori が再起動したため、接続を作成できませんでした。',
            'irori restarted before the connection could be created.',
          ),
        );
      if (this.records.size >= connectionLimit)
        problem(
          'CAPACITY',
          409,
          t('外部接続の保存件数が上限に達しています。', 'External connection storage is full.'),
        );
      if (
        [...this.records.values()].some((record) => !record.revokedAt && record.name === input.name)
      )
        problem(
          'CONFLICT',
          409,
          t(
            'その外部接続名はすでに使われています。',
            'That external connection name is already in use.',
          ),
        );
      await privateDirectory(this.connectionsDir);
      const record: ConnectionRecord = {
        ...input,
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        token: randomBytes(32).toString('hex'),
      };
      try {
        await writeExclusive(
          this.descriptorPath(record.name),
          JSON.stringify(this.descriptor(record)) + '\n',
          0o600,
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST')
          problem(
            'CONFLICT',
            409,
            t(
              'この名前の接続ファイルがすでにあります。別の名前にしてください。',
              'That name already has a local connection file. Choose another name.',
            ),
          );
        throw error;
      }
      this.records.set(record.id, record);
      try {
        await this.persistConnections();
      } catch (error) {
        this.records.delete(record.id);
        await unlink(this.descriptorPath(record.name));
        throw error;
      }
      return this.summary(record);
    });
  }

  async revokeConnection(id: string): Promise<void> {
    this.checkReady();
    const runIds = await this.queue.run(async () => {
      this.checkReady();
      const record = this.records.get(id);
      if (!record) problem('NOT_FOUND', 404, 'No such external connection.');
      record.revokedAt ??= new Date().toISOString();
      await this.persistConnections();
      const runs: string[] = [];
      for (const job of this.jobRecords.values()) {
        if (job.connectionId !== id || terminal.has(job.state)) continue;
        job.state = job.runId || job.conversationId ? 'cancel_requested' : 'cancelled';
        delete job.attention;
        this.changed(job);
        await this.persistJob(job);
        if (job.runId) runs.push(job.runId);
      }
      if (await this.descriptorOwned(record)) await unlink(this.descriptorPath(record.name));
      return runs;
    });
    for (const runId of runIds) this.cancelInBackground(runId);
  }

  private authenticate(request: http.IncomingMessage): ConnectionRecord {
    this.checkReady();
    const authorization = request.headers.authorization;
    const token =
      typeof authorization === 'string' && /^Bearer ([a-f0-9]{64})$/.exec(authorization)?.[1];
    if (!token) problem('UNAUTHORIZED', 401, 'The external connection is not authorized.');
    const bytes = Buffer.from(token, 'hex');
    const record = [...this.records.values()].find(
      (item) => !item.revokedAt && timingSafeEqual(bytes, Buffer.from(item.token, 'hex')),
    );
    if (!record) problem('UNAUTHORIZED', 401, 'The external connection is not authorized.');
    return record;
  }
  private reply(response: http.ServerResponse, status: number, body: unknown) {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'close',
    });
    response.end(JSON.stringify(body));
  }
  private replyError(response: http.ServerResponse, error: unknown) {
    const failure =
      error instanceof ExternalAccessError
        ? error
        : new ExternalAccessError(
            'INTERNAL_ERROR',
            500,
            'irori could not complete the external request.',
          );
    this.reply(response, failure.status, {
      version: 1,
      error: { code: failure.code, message: failure.message },
    });
  }
  private async body(request: http.IncomingMessage, limit = requestLimit): Promise<unknown> {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? ''))
      problem('INVALID_REQUEST', 415, 'Send a JSON request.');
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let settled = false;
      request.on('data', (bytes: Buffer) => {
        if (settled) return;
        size += bytes.length;
        if (size > limit) {
          settled = true;
          chunks.length = 0;
          reject(
            new ExternalAccessError('INVALID_REQUEST', 413, 'The external request is too large.'),
          );
        } else chunks.push(bytes);
      });
      request.once('end', () => {
        if (settled) return;
        settled = true;
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown);
        } catch {
          reject(
            new ExternalAccessError(
              'INVALID_REQUEST',
              400,
              'The external request is not valid JSON.',
            ),
          );
        }
      });
      request.once('error', (error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      });
    });
  }

  private async answer(request: http.IncomingMessage, response: http.ServerResponse) {
    if (request.headers.origin !== undefined)
      problem('FORBIDDEN', 403, 'Browser-origin requests are not supported.');
    if (!this.address || request.headers.host !== new URL(this.address).host)
      problem('FORBIDDEN', 403, 'The local request destination is invalid.');
    const connection = this.authenticate(request);
    const url = request.url ?? '';
    if (url.includes('?') || url.includes('#'))
      problem('NOT_FOUND', 404, 'No such external operation.');
    if (url === '/v1/info') {
      if (request.method !== 'GET')
        problem('METHOD_NOT_ALLOWED', 405, 'Use GET for connection information.');
      this.reply(response, 200, { version: 1, info: await this.info(connection) });
      return;
    }
    if (url === '/v1/vaults') {
      if (request.method !== 'GET') problem('METHOD_NOT_ALLOWED', 405, 'Use GET to list vaults.');
      const files = this.host.files;
      if (!files)
        problem('UNSUPPORTED_OPERATION', 404, 'This desktop does not provide vault file access.');
      const info = await this.info(connection);
      const granted = new Set(info.vaults.map((vault) => vault.scopeId));
      this.checkConnection(connection);
      this.reply(response, 200, {
        version: 1,
        vaults: files.vaults().filter((vault) => granted.has(vault.scopeId)),
      });
      return;
    }
    const fileOperation = /^\/v1\/files\/(list|read|search|write)$/.exec(url)?.[1];
    if (fileOperation) {
      if (request.method !== 'POST')
        problem('METHOD_NOT_ALLOWED', 405, 'Use POST with a structured file request.');
      const files = this.host.files;
      if (!files)
        problem('UNSUPPORTED_OPERATION', 404, 'This desktop does not provide vault file access.');
      const schema = {
        list: externalFileListInput,
        read: externalFileReadInput,
        search: externalFileSearchInput,
        write: externalFileWriteInput,
      };
      const input = await this.body(request, fileRequestLimit);
      const authorize = async (scopeId: string) => {
        const mode = connection.fileAccess ?? 'none';
        if (mode === 'none' || (fileOperation === 'write' && mode !== 'read-write'))
          problem('FORBIDDEN', 403, 'This connection does not permit that file operation.');
        const info = await this.info(connection);
        if (!info.vaults.some((vault) => vault.scopeId === scopeId))
          problem('FORBIDDEN', 403, 'That vault is not granted to this connection.');
        this.checkConnection(connection);
      };
      const operation = fileOperation as keyof typeof schema;
      const parsed = schema[operation].safeParse(input);
      if (!parsed.success)
        problem('INVALID_REQUEST', 400, 'The vault file request could not be read.');
      await authorize(parsed.data.scopeId);
      const writable = connection.fileAccess === 'read-write';
      if (operation === 'list') {
        const listing = await files.list(externalFileListInput.parse(input));
        this.checkConnection(connection);
        this.reply(response, 200, {
          version: 1,
          ...listing,
          entries: listing.entries.map((entry) => ({
            ...entry,
            writable: writable && !!entry.writable,
          })),
        });
      } else if (operation === 'search') {
        const search = await files.search(externalFileSearchInput.parse(input));
        this.checkConnection(connection);
        this.reply(response, 200, { version: 1, search });
      } else {
        const document =
          operation === 'read'
            ? await files.read(externalFileReadInput.parse(input))
            : await this.queue.run(async () => {
                // Revocation and shutdown drain admitted writes before they
                // acknowledge completion, including an in-flight atomic replace.
                await authorize(parsed.data.scopeId);
                return files.write(externalFileWriteInput.parse(input), () =>
                  authorize(parsed.data.scopeId),
                );
              });
        this.checkConnection(connection);
        this.reply(response, 200, {
          version: 1,
          document: { ...document, readOnly: document.readOnly || !writable },
        });
      }
      return;
    }
    if (url === '/v1/jobs') {
      if (request.method !== 'POST')
        problem('METHOD_NOT_ALLOWED', 405, 'Use POST to submit a job.');
      const parsed = externalJobInput.safeParse(await this.body(request));
      if (!parsed.success) problem('INVALID_REQUEST', 400, 'The external job could not be read.');
      this.reply(response, 202, { version: 1, job: await this.submit(connection, parsed.data) });
      return;
    }
    const found = /^\/v1\/jobs\/([a-f0-9-]{36})(\/cancel)?$/.exec(url);
    if (!found) problem('NOT_FOUND', 404, 'No such external operation.');
    const cancelling = !!found[2];
    if (request.method !== (cancelling ? 'POST' : 'GET'))
      problem(
        'METHOD_NOT_ALLOWED',
        405,
        cancelling ? 'Use POST to cancel a job.' : 'Use GET to read a job.',
      );
    const job = this.jobRecords.get(found[1]);
    if (!job || job.connectionId !== connection.id)
      problem('NOT_FOUND', 404, 'No such external job.');
    const snapshot = cancelling
      ? await this.cancelJob(job, connection)
      : await this.queue.run(async () => {
          this.checkConnection(connection);
          const snapshot = copy(job);
          await this.persistJob(snapshot);
          return snapshot;
        });
    this.reply(response, cancelling ? 202 : 200, { version: 1, job: snapshot });
  }

  private async submit(
    connection: ConnectionRecord,
    input: ExternalJobInput,
  ): Promise<ExternalJob> {
    if (!connection.allowJobs)
      problem('FORBIDDEN', 403, 'This connection cannot start native-agent jobs.');
    const previous = await this.queue.run(async () => {
      this.checkConnection(connection);
      const existing = [...this.jobRecords.values()].find(
        (job) => job.connectionId === connection.id && job.requestKey === input.requestKey,
      );
      if (!existing) return undefined;
      if (existing.scopeId !== input.scopeId || existing.task !== input.task)
        problem('CONFLICT', 409, 'That request key already identifies a different task.');
      return copy(existing);
    });
    if (previous) return previous;
    const info = await this.info(connection);
    if (!info.vaults.some((vault) => vault.scopeId === input.scopeId))
      problem('FORBIDDEN', 403, 'That vault is not granted to this connection.');
    const accepted = await this.queue.run(async () => {
      this.checkConnection(connection);
      const existing = [...this.jobRecords.values()].find(
        (job) => job.connectionId === connection.id && job.requestKey === input.requestKey,
      );
      if (existing) {
        if (existing.scopeId !== input.scopeId || existing.task !== input.task)
          problem('CONFLICT', 409, 'That request key already identifies a different task.');
        return { snapshot: copy(existing), created: false };
      }
      if (this.jobRecords.size >= jobLimit)
        problem(
          'CAPACITY',
          409,
          t('外部ジョブの保存件数が上限に達しています。', 'External job storage is full.'),
        );
      if (
        [...this.jobRecords.values()].filter((job) => !terminal.has(job.state)).length >=
        activeJobLimit
      )
        problem('CAPACITY', 409, 'Eight external jobs are already active. Wait for one to finish.');
      const now = new Date().toISOString();
      const job: ExternalJob = {
        ...input,
        id: randomUUID(),
        connectionId: connection.id,
        connectionLabel: connection.label,
        createdAt: now,
        updatedAt: now,
        state: 'accepted',
      };
      await this.persistJob(job);
      this.jobRecords.set(job.id, job);
      return { snapshot: copy(job), created: true };
    });
    if (accepted.created) {
      // Dispatch begins after acceptance has its own durable identity. It does not
      // share the persistence queue with provider/configuration work.
      const job = this.jobRecords.get(accepted.snapshot.id)!;
      void this.dispatch(job, connection).catch((error) => {
        this.persistenceFailure = error;
      });
    }
    return accepted.snapshot;
  }

  private async dispatch(job: ExternalJob, connection: ConnectionRecord) {
    const generation = this.generation;
    if (this.closing || connection.revokedAt || terminal.has(job.state)) return;
    try {
      const info = await this.info(connection);
      if (!info.vaults.some((vault) => vault.scopeId === job.scopeId))
        throw Error('The granted vault is no longer available.');
      await this.queue.run(async () => {
        if (
          generation !== this.generation ||
          this.closing ||
          connection.revokedAt ||
          terminal.has(job.state)
        )
          return;
        job.state = 'starting';
        this.changed(job);
        await this.persistJob(job);
      });
      if (
        generation !== this.generation ||
        this.closing ||
        connection.revokedAt ||
        terminal.has(job.state)
      )
        return;
      const binding = await this.host.start(copy(job), this.summary(connection), async (id) => {
        if (!z.uuid().safeParse(id).success)
          throw Error('The native conversation identifier is invalid.');
        await this.queue.run(async () => {
          if (
            generation !== this.generation ||
            this.closing ||
            connection.revokedAt ||
            terminal.has(job.state)
          )
            throw Error('The external job was stopped before starting.');
          job.conversationId = id;
          this.changed(job);
          await this.persistJob(job);
        });
      });
      if (
        !z.uuid().safeParse(binding.runId).success ||
        binding.conversationId !== job.conversationId
      )
        throw Error('The native job binding is invalid.');
      if (generation !== this.generation) {
        this.cancelInBackground(binding.runId);
        return;
      }
      job.runId = binding.runId;
      if (
        this.closing ||
        connection.revokedAt ||
        job.state === 'cancel_requested' ||
        job.state === 'cancelled' ||
        job.state === 'interrupted'
      ) {
        this.cancelInBackground(binding.runId);
      } else if (!terminal.has(job.state) && job.state !== 'awaiting_user') job.state = 'running';
      this.changed(job);
      await this.queue.run(() => this.persistJob(job));
    } catch (error) {
      if (generation !== this.generation || terminal.has(job.state) || this.closing) return;
      job.state = connection.revokedAt || job.state === 'cancel_requested' ? 'cancelled' : 'failed';
      job.error =
        error instanceof Error ? error.message.slice(0, 2048) : 'The native job could not start.';
      delete job.attention;
      this.changed(job);
      await this.queue.run(() => this.persistJob(job));
    }
  }

  private cancelInBackground(runId: string) {
    void this.host.cancel(runId).catch((error) => {
      const job = [...this.jobRecords.values()].find((item) => item.runId === runId);
      if (!job || terminal.has(job.state) || this.closing) return;
      job.error =
        error instanceof Error
          ? error.message.slice(0, 2048)
          : 'The native cancellation request failed.';
      this.changed(job);
      this.scheduleSave(job);
    });
  }
  private async cancelJob(job: ExternalJob, connection: ConnectionRecord): Promise<ExternalJob> {
    const snapshot = await this.queue.run(async () => {
      this.checkConnection(connection);
      if (!terminal.has(job.state)) {
        job.state = job.runId || job.conversationId ? 'cancel_requested' : 'cancelled';
        delete job.attention;
        this.changed(job);
        await this.persistJob(job);
      }
      return copy(job);
    });
    if (snapshot.runId && snapshot.state === 'cancel_requested')
      this.cancelInBackground(snapshot.runId);
    return snapshot;
  }

  onAgentEvent(event: AgentEvent): void {
    if (!this.ready || this.closing || event.role === 'user' || event.delegate) return;
    const job = [...this.jobRecords.values()].find(
      (item) =>
        (event.conversationId && item.conversationId === event.conversationId) ||
        item.runId === event.runId,
    );
    if (!job || terminal.has(job.state)) return;
    const learnedRun = !job.runId;
    job.runId ??= event.runId;
    const cancelWhenLearned = learnedRun && job.state === 'cancel_requested';
    const requests = this.requests.get(job.id) ?? new Set<string>();
    this.requests.set(job.id, requests);
    if (event.resolved) requests.delete(event.resolved);
    else if (event.type === 'permission' || event.type === 'question') {
      if (event.requestId) requests.add(event.requestId);
      job.attention = event.type;
    } else if (event.type === 'text')
      job.result = ((job.result ?? '') + event.text).slice(0, textLimit);
    else if (event.type === 'error') job.error = event.text.slice(0, 2048);
    if (event.type === 'done') {
      job.state =
        event.outcome === 'completed'
          ? 'succeeded'
          : event.outcome === 'cancelled'
            ? 'cancelled'
            : 'failed';
      requests.clear();
      delete job.attention;
    } else if (job.state !== 'cancel_requested') {
      job.state = requests.size ? 'awaiting_user' : 'running';
      if (!requests.size) delete job.attention;
    }
    this.changed(job);
    this.scheduleSave(job);
    // Native cancellation may emit a terminal event synchronously. Finish this
    // event first so it cannot overwrite that reentrant terminal transition.
    if (cancelWhenLearned && event.type !== 'done') this.cancelInBackground(event.runId);
  }

  async close(): Promise<void> {
    this.closeTask ??= this.closeOnce().catch((error) => {
      this.closeTask = undefined;
      throw error;
    });
    return this.closeTask;
  }

  private async closeOnce(): Promise<void> {
    this.generation++;
    this.closing = true;
    this.ready = false;
    const server = this.server;
    this.server = undefined;
    for (const job of this.jobRecords.values())
      if (!terminal.has(job.state) && job.runId) this.cancelInBackground(job.runId);
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    try {
      await this.queue.run(async () => {
        const retry = this.persistenceFailure !== undefined;
        for (const job of this.jobRecords.values()) {
          const unfinished = !terminal.has(job.state);
          if (unfinished) {
            job.state = 'interrupted';
            job.error = 'irori stopped before this job completed.';
            delete job.attention;
            this.changed(job);
          }
          if (unfinished || retry) await this.persistJob(job);
        }
        for (const record of this.records.values())
          if (!record.revokedAt && (await this.descriptorOwned(record)))
            await writeLocalJson(this.descriptorPath(record.name), this.descriptor(record, false));
        this.persistenceFailure = undefined;
      });
    } catch (error) {
      this.persistenceFailure = error;
    }
    if (this.persistenceFailure)
      throw Error('External job state could not be saved before closing.', {
        cause: this.persistenceFailure,
      });
  }
}
