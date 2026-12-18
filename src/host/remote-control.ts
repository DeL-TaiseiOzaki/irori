import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ConversationRow, Conversation } from '../domain/conversation';
import { isDamaged } from '../domain/conversation';
import { t } from '../domain/i18n';
import { clipStart } from '../domain/clip-text';
import {
  deriveKey,
  fromBase64Url,
  open,
  pairingFragment,
  randomBytes,
  remoteKeyLength,
  remoteLabels,
  remoteProtocol,
  seal,
  toBase64Url,
} from '../domain/remote-envelope';
import {
  remoteAddressKind,
  remoteCall,
  remoteControlInput,
  remoteDefaultPort,
  remoteDeviceLimit,
  remoteDeviceName,
  remoteEventLimit,
  remoteEventOf,
  remoteInputs,
  remotePairRequest,
  remotePairingMinutes,
  remoteTextLimit,
  remoteUrlHost,
  type RemoteActivity,
  type RemoteAddress,
  type RemoteControlInput,
  type RemoteControlStatus,
  type RemoteConversation,
  type RemoteEvent,
  type RemoteOperation,
  type RemotePaired,
  type RemotePairing,
  type RemoteReply,
  type RemoteResults,
  type RemoteVault,
} from '../domain/remote-control';
import {
  agentNames,
  type AgentAnswers,
  type AgentEvent,
  type AgentId,
  type AgentInfo,
  type StartRun,
} from '../domain/types';
import {
  entryName,
  readableEntries,
  readRecord,
  writeLocalJson,
  type RecordRead,
} from './local-json';
import { SerialQueue } from './serial-queue';

/**
 * What remote control reaches of the desktop: the same AgentService the window
 * uses, for this device's own vaults. Nothing here reads or writes files, Schema
 * or settings, or chooses a conversation's access.
 */
export interface RemoteControlHost {
  desktop(): { name: string; version: string; language: 'ja' | 'en' };
  agents(): Promise<AgentInfo[]>;
  /** This device's vaults (none on an SSH host), with the workspaces they are in. */
  vaults(): Promise<RemoteVault[]>;
  isLocalVault(scopeId: string): boolean;
  conversations(scopeId: string): Promise<ConversationRow[]>;
  conversation(scopeId: string, agent: AgentId, id: string): Promise<Conversation>;
  createConversation(scopeId: string, agent: AgentId): string | Promise<string>;
  /** The model and thinking level a new conversation of this vault and CLI starts with. */
  modelFor(scopeId: string, agent: AgentId): Promise<{ model?: string; effort?: string }>;
  start(input: StartRun): Promise<string>;
  queue(input: StartRun): Promise<unknown>;
  startNextQueued(scopeId: string, conversationId: string): Promise<string | null>;
  respond(requestId: string, allow: boolean, answers?: AgentAnswers): void | Promise<void>;
  cancel(scopeId: string, conversationId: string): Promise<void>;
}

export interface RemoteControlOptions {
  /** The folder of the phone's page: index.html, app.js, app.css and the rest. */
  assets: string;
  /** This device's addresses; the system's by default. */
  addresses?: () => RemoteAddress[];
  now?: () => number;
  /** Called when what the settings show changes: a pairing, a device, the listener. */
  onChange?: () => void;
}

class RemoteError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
function problem(code: string, status: number, message: string): never {
  throw new RemoteError(code, status, message);
}

const date = z.iso.datetime();
const deviceRecord = z
  .object({
    id: z.uuid(),
    name: remoteDeviceName,
    key: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    pairedAt: date,
    lastSeenAt: date.optional(),
  })
  // Fields a later version adds are kept, not taken for damage (as device settings are).
  .loose();
type DeviceRecord = z.infer<typeof deviceRecord>;
const storedState = z
  .object({
    version: z.literal(1),
    enabled: z.boolean(),
    address: z.string().min(1).max(64).optional(),
    port: z.number().int().min(1024).max(65535),
    devices: z.array(deviceRecord).max(remoteDeviceLimit),
  })
  .loose();
type StoredState = z.infer<typeof storedState>;
/** The saved settings; a paired device this version cannot read is left out, the others stay. */
function readState(value: unknown): RecordRead<StoredState> {
  const whole = storedState.safeParse(value);
  if (whole.success) return { value: whole.data };
  const rest = storedState.omit({ devices: true }).safeParse(value);
  const devices = readableEntries(
    (value as { devices?: unknown } | null)?.devices,
    deviceRecord,
    entryName,
    remoteDeviceLimit,
  );
  if (!rest.success || !devices) return undefined;
  return { value: { ...rest.data, devices: devices.value }, dropped: devices.dropped };
}
const envelope = z.object({ v: z.literal(remoteProtocol), sealed: z.string().max(512 * 1024) });
const pairEnvelope = envelope.extend({ pairing: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) });

const bodyLimit = 256 * 1024;
/** How far the phone's clock may be from the desktop's. */
const clockWindow = 5 * 60_000;
/** How long a reply is kept so the same call, sent again, gets it rather than acting twice. */
const replyRetention = 2 * clockWindow;
const replyCacheLimit = 500;
const streamsPerDevice = 3;
const pingInterval = 20_000;
const pairingFailures = 5;
const lastSeenWrite = 10 * 60_000;
const assetTypes: Record<string, string> = {
  'index.html': 'text/html; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'app.css': 'text/css; charset=utf-8',
  'icon.png': 'image/png',
  'manifest.webmanifest': 'application/manifest+json',
  'licenses.txt': 'text/plain; charset=utf-8',
};
const securityHeaders = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'x-frame-options': 'DENY',
};

/** The system's network addresses a phone could reach, loopback included for checking. */
export function systemAddresses(): RemoteAddress[] {
  const found: RemoteAddress[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces()))
    for (const item of list ?? []) {
      const family = item.family === 'IPv6' ? 6 : 4;
      // A link-local address needs its interface named in the URL, which browsers refuse.
      if (family === 6 && /^fe80:/i.test(item.address)) continue;
      found.push({
        address: item.address,
        family,
        interface: name,
        kind: remoteAddressKind(item.address, family),
      });
    }
  const order = { private: 0, tailscale: 1, other: 2, loopback: 3 };
  return found.sort((a, b) => order[a.kind] - order[b.kind] || a.family - b.family);
}

interface Stream {
  deviceId: string;
  id: string;
  key: Uint8Array;
  seq: number;
  response: http.ServerResponse;
  timer: ReturnType<typeof setInterval>;
}

/**
 * Remote control (ADR 092): an HTTP listener on an address of this device the
 * person chose, off until they turn it on. It serves the phone's page, pairs a
 * device with a one-time code shown as a QR code, and answers sealed calls from
 * paired devices with what the window's agent columns do: list conversations,
 * read one, send an instruction, answer a request, stop a run.
 */
export class RemoteControlService {
  private readonly file: string;
  private readonly queue = new SerialQueue();
  private readonly addresses: () => RemoteAddress[];
  private readonly now: () => number;
  private state: StoredState = {
    version: 1,
    enabled: false,
    port: remoteDefaultPort,
    devices: [],
  };
  private server?: http.Server;
  private listening?: { address: string; port: number };
  private failure?: string;
  /** What was left out of the saved settings as they were read, and where the file was kept. */
  private damaged?: string;
  private pairing?: { id: string; key: Uint8Array; expiresAt: number; failures: number };
  private readonly streams = new Set<Stream>();
  private readonly replies = new Map<string, Map<string, { at: number; body: Promise<string> }>>();
  private readonly lastSeenSaved = new Map<string, number>();
  private readonly runs = new Map<string, RemoteActivity['runs'][number]>();
  private readonly requests = new Map<string, RemoteActivity['requests'][number]>();
  /** Conversations a remote client queued an instruction in, which it sends on at a run's end. */
  private readonly queuedHere = new Map<string, string>();
  private assetCache = new Map<string, Buffer>();

  constructor(
    dataDir: string,
    private readonly host: RemoteControlHost,
    private readonly options: RemoteControlOptions,
  ) {
    this.file = path.join(dataDir, 'remote-control', 'state.json');
    this.addresses = options.addresses ?? systemAddresses;
    this.now = options.now ?? Date.now;
  }

  /** Reads the saved settings and listens again when remote control was left on. */
  async init(): Promise<void> {
    // A file that cannot be read is set aside, never written over, and the page says so.
    this.state = await readRecord(this.file, this.state, readState, {
      damaged: (record) => {
        const kept = record.backup ? path.basename(record.backup) : '';
        this.damaged = record.dropped?.length
          ? t(
              `保存してあったリモート操作の設定のうち、デバイス ${record.dropped.join('、')} を読めませんでした。元のファイルは ${kept} として残してあります。そのデバイスはペアリングし直してください。`,
              `irori could not read the paired device ${record.dropped.join(', ')} in the saved remote control settings. The original file is kept as ${kept}. Pair that device again.`,
            )
          : t(
              `保存してあったリモート操作の設定（remote-control/state.json）を読めなかったため、既定の設定から始めます。元のファイルは ${kept} として残してあります。デバイスはペアリングし直してください。`,
              `irori could not read the saved remote control settings (remote-control/state.json) and starts from the defaults. The original file is kept as ${kept}. Pair your devices again.`,
            );
      },
    });
    if (this.state.enabled) await this.listen();
  }

  status(): RemoteControlStatus {
    const connected = new Set([...this.streams].map((stream) => stream.deviceId));
    const pairing = this.livePairing();
    return {
      enabled: this.state.enabled,
      state: this.listening ? 'listening' : this.failure ? 'failed' : 'off',
      ...(this.failure && { error: this.failure }),
      ...(this.state.address && { address: this.state.address }),
      port: this.state.port,
      ...(this.listening && { url: this.url() }),
      addresses: this.addresses(),
      devices: this.state.devices.map((device) => ({
        id: device.id,
        name: device.name,
        pairedAt: device.pairedAt,
        ...(device.lastSeenAt && { lastSeenAt: device.lastSeenAt }),
        connected: connected.has(device.id),
      })),
      ...(pairing && { pairing: { expiresAt: new Date(pairing.expiresAt).toISOString() } }),
      ...(this.damaged && { notice: this.damaged }),
    };
  }

  /** Turns remote control on or off, or moves it to another address or port. */
  async configure(value: RemoteControlInput): Promise<RemoteControlStatus> {
    const input = remoteControlInput.parse(value);
    await this.queue.run(async () => {
      const address = input.address ?? this.state.address ?? this.addresses()[0]?.address;
      if (input.enabled && !address)
        problem(
          'NO_ADDRESS',
          400,
          t(
            'このデバイスにネットワークのアドレスがありません。',
            'This device has no network address.',
          ),
        );
      if (input.enabled && !this.addresses().some((item) => item.address === address))
        problem(
          'NO_ADDRESS',
          400,
          t(
            'そのアドレスはこのデバイスにありません。',
            'That address does not belong to this device.',
          ),
        );
      this.state = {
        ...this.state,
        enabled: input.enabled,
        ...(address && { address }),
        port: input.port ?? this.state.port,
      };
      await writeLocalJson(this.file, this.state);
    });
    await this.stop('off');
    if (this.state.enabled) await this.listen();
    this.changed();
    return this.status();
  }

  /** A one-time pairing code for one device, good for a few minutes; it replaces any other. */
  pair(): RemotePairing {
    if (!this.listening)
      problem(
        'OFF',
        409,
        t('リモート操作をオンにしてからペアリングしてください。', 'Turn remote control on first.'),
      );
    if (this.state.devices.length >= remoteDeviceLimit)
      problem(
        'CAPACITY',
        409,
        t(
          `ペアリングできるデバイスは ${remoteDeviceLimit} 台までです。使わないデバイスを解除してください。`,
          `Up to ${remoteDeviceLimit} devices can be paired. Remove one you no longer use.`,
        ),
      );
    const id = toBase64Url(randomBytes(16));
    const secret = randomBytes(remoteKeyLength);
    const expiresAt = this.now() + remotePairingMinutes * 60_000;
    this.pairing = { id, key: deriveKey(secret, 'pairing'), expiresAt, failures: 0 };
    this.changed();
    return {
      url: `${this.url()}/${pairingFragment(id, secret)}`,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  cancelPairing() {
    if (!this.pairing) return;
    this.pairing = undefined;
    this.changed();
  }

  /** Forgets a device: its key stops working at once and its open streams end. */
  async revoke(id: string): Promise<void> {
    await this.queue.run(async () => {
      if (!this.state.devices.some((device) => device.id === id))
        problem('NOT_FOUND', 404, t('そのデバイスはありません。', 'No such device.'));
      this.state = { ...this.state, devices: this.state.devices.filter((item) => item.id !== id) };
      await writeLocalJson(this.file, this.state);
    });
    this.replies.delete(id);
    for (const stream of [...this.streams])
      if (stream.deviceId === id) this.endStream(stream, 'revoked');
    this.changed();
  }

  async close(): Promise<void> {
    await this.stop('off');
    await this.queue.idle();
  }

  /** Every agent event: kept as activity, and sent to the streams of paired devices. */
  onAgentEvent(event: AgentEvent): void {
    this.track(event);
    if (!this.streams.size) return;
    const scopeId = event.scopeId ?? this.runs.get(event.runId)?.scopeId;
    if (!scopeId || !this.host.isLocalVault(scopeId)) return;
    for (const stream of this.streams)
      this.write(stream, { type: 'agent', event: remoteEventOf(event) });
  }

  private changed() {
    this.options.onChange?.();
  }
  private url() {
    const at = this.listening ?? { address: this.state.address!, port: this.state.port };
    return `http://${remoteUrlHost(at.address, at.port)}`;
  }
  private livePairing() {
    if (this.pairing && this.pairing.expiresAt <= this.now()) this.pairing = undefined;
    return this.pairing;
  }

  private async listen() {
    this.failure = undefined;
    const address = this.state.address;
    const port = this.state.port;
    if (!address || !this.addresses().some((item) => item.address === address)) {
      this.failure = t(
        '選んだアドレスが今このデバイスにありません。ネットワークを確認するか、別のアドレスを選んでください。',
        'The chosen address is not on this device now. Check the network or choose another address.',
      );
      return;
    }
    const server = http.createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (q, r) => {
      void this.answer(q, r).catch((error) => this.replyError(r, error));
    });
    server.on('clientError', (_error, socket) => socket.destroy());
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, address, () => {
          server.off('error', reject);
          resolve();
        });
      });
      this.server = server;
      this.listening = { address, port };
    } catch (error) {
      server.close();
      const code = (error as NodeJS.ErrnoException).code;
      this.failure =
        code === 'EADDRINUSE'
          ? t(
              `ポート ${port} は別のアプリが使っています。別のポートを選んでください。`,
              `Port ${port} is in use by another app. Choose another port.`,
            )
          : t(
              `${remoteUrlHost(address, port)} で待ち受けできませんでした。`,
              `Could not listen on ${remoteUrlHost(address, port)}.`,
            ) + (code ? ` (${code})` : '');
    }
  }

  private async stop(reason: 'off' | 'revoked') {
    this.pairing = undefined;
    for (const stream of [...this.streams]) this.endStream(stream, reason);
    const server = this.server;
    this.server = undefined;
    this.listening = undefined;
    this.failure = undefined;
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private track(event: AgentEvent) {
    if (event.type === 'done') {
      this.runs.delete(event.runId);
      for (const [id, request] of this.requests)
        if (request.runId === event.runId) this.requests.delete(id);
      const conversationId = event.conversationId;
      const scopeId = conversationId && this.queuedHere.get(conversationId);
      if (!conversationId || !scopeId) return;
      // Like the window, a queue goes on after a run that completed; a stop or a
      // failure leaves it waiting for the person's next send (ADR 034).
      if (event.outcome !== 'completed') {
        this.queuedHere.delete(conversationId);
        return;
      }
      void this.host
        .startNextQueued(scopeId, conversationId)
        .then((runId) => {
          if (!runId) this.queuedHere.delete(conversationId);
        })
        .catch(() => this.queuedHere.delete(conversationId));
      return;
    }
    if (event.resolved) {
      this.requests.delete(event.resolved);
      return;
    }
    const scopeId = event.scopeId ?? this.runs.get(event.runId)?.scopeId;
    if (!scopeId || event.delegate) return;
    if (!this.runs.has(event.runId))
      this.runs.set(event.runId, {
        runId: event.runId,
        scopeId,
        ...(event.conversationId && { conversationId: event.conversationId }),
        ...(event.agent && { agent: event.agent }),
      });
    if ((event.type === 'permission' || event.type === 'question') && event.requestId)
      this.requests.set(event.requestId, {
        requestId: event.requestId,
        runId: event.runId,
        scopeId,
        ...(event.conversationId && { conversationId: event.conversationId }),
        type: event.type,
        text: clipStart(event.text, 500),
      });
  }

  private activity(): RemoteActivity {
    const local = (item: { scopeId: string }) => this.host.isLocalVault(item.scopeId);
    return {
      runs: [...this.runs.values()].filter(local),
      requests: [...this.requests.values()].filter(local),
    };
  }

  private async serveAsset(request: http.IncomingMessage, response: http.ServerResponse) {
    const pathname = (request.url ?? '/').split('?')[0];
    const name = pathname === '/' ? 'index.html' : pathname.slice(1);
    const type = assetTypes[name];
    if (!type) problem('NOT_FOUND', 404, 'Not found.');
    let bytes = this.assetCache.get(name);
    if (!bytes) {
      bytes = await readFile(path.join(this.options.assets, name)).catch(() =>
        problem('NOT_FOUND', 404, 'Not found.'),
      );
      this.assetCache.set(name, bytes);
    }
    response.writeHead(200, {
      ...securityHeaders,
      'content-type': type,
      'content-length': bytes.length,
      'cache-control': 'no-cache',
    });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  }

  private reply(response: http.ServerResponse, status: number, body: unknown) {
    if (response.headersSent) return void response.end();
    response.writeHead(status, {
      ...securityHeaders,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    response.end(JSON.stringify(body));
  }
  private replyError(response: http.ServerResponse, error: unknown) {
    if (response.destroyed || response.writableEnded) return;
    const failure =
      error instanceof RemoteError
        ? error
        : new RemoteError('INTERNAL_ERROR', 500, 'irori could not answer the request.');
    this.reply(response, failure.status, {
      v: remoteProtocol,
      error: { code: failure.code, message: failure.message },
    });
  }

  private async body(request: http.IncomingMessage): Promise<unknown> {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? ''))
      problem('INVALID_REQUEST', 415, 'Send a JSON request.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > bodyLimit) problem('INVALID_REQUEST', 413, 'The request is too large.');
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
      return problem('INVALID_REQUEST', 400, 'The request is not valid JSON.');
    }
  }

  private async answer(request: http.IncomingMessage, response: http.ServerResponse) {
    if (request.method === 'GET' || request.method === 'HEAD')
      return this.serveAsset(request, response);
    if (request.method !== 'POST') problem('METHOD_NOT_ALLOWED', 405, 'Use POST.');
    // Only the page this listener serves calls it; another site's page is refused
    // (its JSON request is preflighted, and the preflight is never answered).
    const origin = request.headers.origin;
    if (origin !== undefined && origin !== `http://${request.headers.host}`)
      problem('FORBIDDEN', 403, 'Requests from another site are refused.');
    const url = request.url ?? '';
    if (url === '/v1/pair') return this.reply(response, 200, await this.pairDevice(request));
    if (url !== '/v1/call' && url !== '/v1/events') problem('NOT_FOUND', 404, 'Not found.');
    const { device, call, keys } = await this.authenticate(request);
    if (url === '/v1/events') return this.subscribe(device, call, keys.answer, response);
    this.reply(response, 200, {
      v: remoteProtocol,
      sealed: await this.callOnce(device, call, keys.answer),
    });
  }

  private async pairDevice(request: http.IncomingMessage) {
    const parsed = pairEnvelope.safeParse(await this.body(request));
    if (!parsed.success) problem('INVALID_REQUEST', 400, 'The pairing request is invalid.');
    const { pairing: id, sealed } = parsed.data;
    const pairing = this.livePairing();
    if (!pairing || pairing.id !== id)
      problem(
        'PAIRING_EXPIRED',
        410,
        t(
          'このペアリングコードは使えません。irori の設定で新しい QR コードを表示してください。',
          "This pairing code can't be used. Show a new QR code in irori's settings.",
        ),
      );
    const text = open(pairing.key, sealed, remoteLabels.pair(id));
    const asked = text === undefined ? undefined : remotePairRequest.safeParse(parseJson(text));
    if (!asked?.success) {
      if (++pairing.failures >= pairingFailures) {
        this.pairing = undefined;
        this.changed();
      }
      return problem('UNAUTHORIZED', 401, 'The pairing request could not be read.');
    }
    // One code pairs one device, even if saving it fails below.
    this.pairing = undefined;
    const key = randomBytes(remoteKeyLength);
    const device: DeviceRecord = {
      id: randomUUID(),
      name: asked.data.name,
      key: toBase64Url(key),
      pairedAt: new Date(this.now()).toISOString(),
    };
    await this.queue.run(async () => {
      if (this.state.devices.length >= remoteDeviceLimit)
        problem('CAPACITY', 409, 'Too many devices are paired.');
      this.state = { ...this.state, devices: [...this.state.devices, device] };
      await writeLocalJson(this.file, this.state);
    });
    this.changed();
    const paired: RemotePaired = {
      deviceId: device.id,
      key: device.key,
      desktop: this.host.desktop().name,
    };
    return {
      v: remoteProtocol,
      sealed: seal(pairing.key, JSON.stringify(paired), remoteLabels.paired(id)),
    };
  }

  private async authenticate(request: http.IncomingMessage) {
    const header = request.headers['x-irori-device'];
    const device =
      typeof header === 'string' && this.state.devices.find((item) => item.id === header);
    const unauthorized = () =>
      problem(
        'UNAUTHORIZED',
        401,
        t(
          'このデバイスはペアリングされていません。irori の設定でもう一度ペアリングしてください。',
          "This device isn't paired. Pair it again in irori's settings.",
        ),
      );
    const parsed = envelope.safeParse(await this.body(request));
    if (!device || !parsed.success) return unauthorized();
    const secret = fromBase64Url(device.key)!;
    const keys = { call: deriveKey(secret, 'call'), answer: deriveKey(secret, 'answer') };
    const text = open(keys.call, parsed.data.sealed, remoteLabels.call(device.id));
    const call = text === undefined ? undefined : remoteCall.safeParse(parseJson(text));
    if (!call?.success) return unauthorized();
    // A device revoked while its request was read.
    if (!this.state.devices.includes(device)) return unauthorized();
    this.seen(device);
    return { device, call: call.data, keys };
  }

  private seen(device: DeviceRecord) {
    const now = this.now();
    device.lastSeenAt = new Date(now).toISOString();
    if (now - (this.lastSeenSaved.get(device.id) ?? 0) < lastSeenWrite) return;
    this.lastSeenSaved.set(device.id, now);
    void this.queue.run(() => writeLocalJson(this.file, this.state)).catch(() => {});
  }

  /** Answers a call once: the same call again gets the same sealed reply and acts no further. */
  private callOnce(
    device: DeviceRecord,
    call: z.infer<typeof remoteCall>,
    key: Uint8Array,
  ): Promise<string> {
    const now = this.now();
    const kept = this.replies.get(device.id) ?? new Map();
    this.replies.set(device.id, kept);
    for (const [id, item] of kept) if (now - item.at > replyRetention) kept.delete(id);
    const earlier = kept.get(call.id);
    if (earlier) return earlier.body;
    const body = (async () => {
      let reply: RemoteReply;
      try {
        if (Math.abs(now - call.at) > clockWindow)
          problem(
            'CLOCK',
            400,
            t(
              'このデバイスと irori の時計が 5 分以上ずれています。',
              "This device's clock and irori's differ by more than five minutes.",
            ),
          );
        reply = { ok: true, result: await this.operate(device, call.op, call.input) };
      } catch (error) {
        reply = {
          ok: false,
          error:
            error instanceof RemoteError
              ? { code: error.code, message: error.message }
              : {
                  code: 'FAILED',
                  message: error instanceof Error ? error.message : String(error),
                },
        };
      }
      return seal(key, JSON.stringify(reply), remoteLabels.reply(device.id, call.id));
    })();
    kept.set(call.id, { at: now, body });
    while (kept.size > replyCacheLimit) kept.delete(kept.keys().next().value!);
    return body;
  }

  private local(scopeId: string) {
    if (!this.host.isLocalVault(scopeId))
      problem(
        'NOT_FOUND',
        404,
        t('その vault はこのデバイスにありません。', 'That vault is not on this device.'),
      );
  }

  private async operate(
    device: DeviceRecord,
    op: string,
    value: unknown,
  ): Promise<RemoteResults[RemoteOperation]> {
    if (!(op in remoteInputs)) problem('UNSUPPORTED_OPERATION', 404, `No operation "${op}".`);
    const operation = op as RemoteOperation;
    const parsed = remoteInputs[operation].safeParse(value);
    if (!parsed.success) problem('INVALID_REQUEST', 400, 'The request could not be read.');
    switch (operation) {
      case 'hello': {
        const results: RemoteResults['hello'] = {
          protocol: remoteProtocol,
          desktop: this.host.desktop(),
          device: { id: device.id, name: device.name },
          agents: (await this.host.agents()).map((agent) => ({
            id: agent.id,
            name: agentNames[agent.id],
            available: agent.available,
          })),
          vaults: await this.host.vaults(),
          activity: this.activity(),
        };
        return results;
      }
      case 'conversations': {
        const { scopeId } = remoteInputs.conversations.parse(value);
        this.local(scopeId);
        const rows = (await this.host.conversations(scopeId)).filter((row) => !isDamaged(row));
        return { rows: rows.slice(0, 200) } as RemoteResults['conversations'];
      }
      case 'conversation': {
        const { scopeId, conversationId } = remoteInputs.conversation.parse(value);
        return this.conversation(scopeId, conversationId);
      }
      case 'send':
        return this.send(remoteInputs.send.parse(value));
      case 'respond': {
        const { requestId, allow, answers } = remoteInputs.respond.parse(value);
        const request = this.requests.get(requestId);
        if (!request || !this.host.isLocalVault(request.scopeId))
          problem(
            'ENDED',
            409,
            t(
              'この確認はもう答えられたか、終わっています。',
              'This request has already been answered or has ended.',
            ),
          );
        await this.host.respond(requestId, allow, answers);
        return {};
      }
      case 'cancel': {
        const { scopeId, conversationId } = remoteInputs.cancel.parse(value);
        this.local(scopeId);
        await this.host.cancel(scopeId, conversationId);
        return {};
      }
    }
  }

  private async row(scopeId: string, conversationId: string) {
    this.local(scopeId);
    const row = (await this.host.conversations(scopeId)).find(
      (item) => !isDamaged(item) && item.id === conversationId,
    );
    if (!row || isDamaged(row))
      problem('NOT_FOUND', 404, t('その会話はありません。', 'No such conversation.'));
    return row;
  }

  private async conversation(scopeId: string, id: string): Promise<RemoteConversation> {
    const row = await this.row(scopeId, id);
    const value = await this.host.conversation(scopeId, row.agent, id);
    const dropped = Math.max(0, value.events.length - remoteEventLimit);
    return {
      id,
      ...(value.summary && { summary: value.summary }),
      events: value.events.slice(dropped).map((event) => remoteEventOf(event, remoteTextLimit)),
      earlier: value.earlier + dropped,
      ...(value.activeRunId && { activeRunId: value.activeRunId }),
      requests: (value.requests ?? []).map((event) => remoteEventOf(event)),
      queued: value.queued.map((item) => ({
        id: item.id,
        prompt: item.prompt.slice(0, 2000),
        queuedAt: item.queuedAt,
      })),
      ...(value.access && { access: value.access }),
    };
  }

  /**
   * Sends as the window's composer does: into a conversation's run when none is
   * under way, otherwise behind it in its queue. A conversation keeps its own
   * CLI, model, thinking level and access; a new one starts in the standard
   * access, whatever the device's setting, so its requests reach the person.
   */
  private async send(input: z.infer<typeof remoteInputs.send>): Promise<RemoteResults['send']> {
    this.local(input.scopeId);
    if (!input.conversationId) {
      if (!input.agent)
        problem('INVALID_REQUEST', 400, t('CLI を選んでください。', 'Choose a CLI.'));
      const agent = input.agent;
      const available = (await this.host.agents()).find((item) => item.id === agent);
      if (!available?.available)
        problem(
          'UNAVAILABLE',
          409,
          t(
            `${agentNames[agent]} はこのデバイスで使えません。`,
            `${agentNames[agent]} is not available on this device.`,
          ),
        );
      const conversationId = await this.host.createConversation(input.scopeId, agent);
      const model = await this.host.modelFor(input.scopeId, agent);
      await this.host.start({
        scopeId: input.scopeId,
        agent,
        conversationId,
        access: 'default',
        ...(model.model && { model: model.model }),
        ...(model.effort && { effort: model.effort }),
        prompt: input.prompt,
      });
      return { conversationId, queued: false };
    }
    const row = await this.row(input.scopeId, input.conversationId);
    const value = await this.host.conversation(input.scopeId, row.agent, row.id);
    const run: StartRun = {
      scopeId: input.scopeId,
      agent: row.agent,
      conversationId: row.id,
      access: value.access ?? 'default',
      ...(row.model && { model: row.model }),
      ...(row.effort && { effort: row.effort }),
      prompt: input.prompt,
    };
    const running = !!value.activeRunId || row.running;
    if (running || value.queued.length) {
      await this.host.queue(run);
      this.queuedHere.set(row.id, input.scopeId);
      // Behind a queue a stop or a failure left, a send lets it go on (ADR 034).
      if (!running) await this.host.startNextQueued(input.scopeId, row.id);
      return { conversationId: row.id, queued: true };
    }
    await this.host.start(run);
    return { conversationId: row.id, queued: false };
  }

  private subscribe(
    device: DeviceRecord,
    call: z.infer<typeof remoteCall>,
    key: Uint8Array,
    response: http.ServerResponse,
  ) {
    if (call.op !== 'events' || Math.abs(this.now() - call.at) > clockWindow)
      problem('INVALID_REQUEST', 400, 'The event request is invalid.');
    const kept = this.replies.get(device.id) ?? new Map();
    this.replies.set(device.id, kept);
    // A stream request is used once; sent again, it is refused.
    if (kept.has(call.id)) problem('CONFLICT', 409, 'That event request was already used.');
    kept.set(call.id, { at: this.now(), body: Promise.resolve('') });
    const own = [...this.streams].filter((stream) => stream.deviceId === device.id);
    for (const stream of own.slice(0, Math.max(0, own.length - streamsPerDevice + 1)))
      this.endStream(stream);
    response.writeHead(200, {
      ...securityHeaders,
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    });
    response.socket?.setNoDelay(true);
    const stream: Stream = {
      deviceId: device.id,
      id: call.id,
      key,
      seq: 0,
      response,
      timer: setInterval(() => this.write(stream, { type: 'ping' }), pingInterval),
    };
    this.streams.add(stream);
    response.on('close', () => {
      clearInterval(stream.timer);
      if (this.streams.delete(stream)) this.changed();
    });
    this.write(stream, { type: 'ready', activity: this.activity() });
    this.changed();
  }

  private write(stream: Stream, event: RemoteEvent) {
    if (stream.response.destroyed || stream.response.writableEnded) return;
    const seq = stream.seq++;
    const sealed = seal(
      stream.key,
      JSON.stringify(event),
      remoteLabels.event(stream.deviceId, stream.id, seq),
    );
    stream.response.write(JSON.stringify({ seq, sealed }) + '\n');
  }

  private endStream(stream: Stream, reason?: 'off' | 'revoked') {
    if (reason) this.write(stream, { type: 'closed', reason });
    clearInterval(stream.timer);
    this.streams.delete(stream);
    stream.response.end();
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
