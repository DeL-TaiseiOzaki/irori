import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ConversationRow, Conversation } from '../domain/conversation';
import { isDamaged, mayNotHaveArrived } from '../domain/conversation';
import { t } from '../domain/i18n';
import { clipStart } from '../domain/clip-text';
import {
  deriveKey,
  fromBase64Url,
  open,
  pairingFragment,
  randomBytes,
  readRelayOrigin,
  relayHostUrl,
  relayToken,
  relayTokenHash,
  remoteKeyLength,
  remoteLabels,
  remoteProtocol,
  seal,
  toBase64Url,
} from '../domain/remote-envelope';
import {
  remoteCall,
  remoteControlInput,
  remoteDeviceLimit,
  remoteDeviceName,
  remoteEventLimit,
  remoteEventOf,
  remoteFileLimit,
  remoteInputs,
  remotePageDefault,
  remotePairRequest,
  remotePairingMinutes,
  remotePieceBytes,
  remoteRelayDefault,
  remoteRequestFrame,
  remoteSnapshotBytes,
  remoteTextLimit,
  type RemoteActivity,
  type RemoteControlInput,
  type RemoteControlStatus,
  type RemoteConversation,
  type RemoteEvent,
  type RemoteFile,
  type RemoteFilePiece,
  type RemoteImage,
  type RemoteOperation,
  type RemotePaired,
  type RemotePairing,
  type RemoteReply,
  type RemoteRequestFrame,
  type RemoteResponseFrame,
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
import { spokenFiles } from '../domain/conversation-files';
import { fileView, hiddenPath, type FileView } from '../domain/file-views';
import { replyImages } from '../domain/reply-images';
import { PhoneFileTooLarge, type PhoneFile } from './conversation-file';
import type { SocketFactory } from '../remote-control/protocol';
import {
  entryName,
  readableEntries,
  readRecord,
  writeLocalJson,
  type RecordRead,
} from './local-json';
import { RelayLink, type RelayEntry, type RelayInbound, type RelayPeer } from './remote-relay';
import { SerialQueue } from './serial-queue';

/**
 * What remote control reaches of the desktop: the same AgentService the window
 * uses, for the vaults of its list and each workspace's irori agent. Nothing
 * here writes a file, reads one but those a conversation made, changed or names
 * (ADR 111), reaches Schema or settings, or chooses a vault conversation's access.
 */
export interface RemoteControlWorkspace {
  id: string;
  name: string;
  /** All vaults belonging to this workspace (handed to the irori agent as `brains`). */
  scopeIds: string[];
  iroriAgentReady: boolean;
}

export interface RemoteControlHost {
  desktop(): { name: string; version: string; language: 'ja' | 'en' };
  agents(): Promise<AgentInfo[]>;
  /** The vaults of this device's list, those on SSH hosts included, with their workspaces. */
  vaults(): Promise<RemoteVault[]>;
  /** Configured workspaces with their vault memberships and irori agent readiness. */
  workspaces(): Promise<RemoteControlWorkspace[]>;
  /** The irori agent's scope. */
  iroriAgent(): Promise<string>;
  /** Whether the scope is the irori agent's rather than a vault's. */
  isIroriAgent(scopeId: string): boolean;
  /** Whether the scope is a vault of this device's list. */
  isVault(scopeId: string): boolean;
  /**
   * Has a vault's SSH host connected before it is asked anything, without asking the person
   * at the computer; refuses with why. A vault on this computer is there already.
   */
  reach(scopeId: string): Promise<void>;
  conversations(scopeId: string, workspaceId?: string): Promise<ConversationRow[]>;
  conversation(
    scopeId: string,
    agent: AgentId,
    id: string,
    workspaceId?: string,
  ): Promise<Conversation>;
  createConversation(
    scopeId: string,
    agent: AgentId,
    workspaceId?: string,
  ): string | Promise<string>;
  /** The model and thinking level a new conversation of this vault or irori agent starts with. */
  modelFor(scopeId: string, agent: AgentId): Promise<{ model?: string; effort?: string }>;
  start(input: StartRun): Promise<string>;
  queue(input: StartRun): Promise<unknown>;
  startNextQueued(
    scopeId: string,
    conversationId: string,
    workspaceId?: string,
  ): Promise<string | null>;
  respond(requestId: string, allow: boolean, answers?: AgentAnswers): void | Promise<void>;
  cancel(scopeId: string, conversationId: string): Promise<void>;
  /**
   * The image file `src` names in a reply of this vault's agent, sized for a phone;
   * undefined when no one file of a vault here is meant, or it cannot be sent.
   */
  image(scopeId: string, src: string, workspaceId?: string): Promise<RemoteImage | undefined>;
  /**
   * The one file of a vault a path written by this vault's or irori agent means, without
   * connecting to a host; undefined when none, or more than one, is meant.
   */
  locate(
    scopeId: string,
    written: string,
    workspaceId?: string,
  ): Promise<{ scopeId: string; path: string } | undefined>;
  /** A vault's file as it is now, or undefined when it is gone; nothing of one on an SSH host. */
  fileState(
    scopeId: string,
    path: string,
  ): Promise<{ size?: number; changedAt?: string } | undefined>;
  /** A vault's file made ready for a phone. */
  file(scopeId: string, path: string, view: FileView): Promise<PhoneFile>;
}

/** How long a file made ready is kept for the pieces still to be asked for, and how many are. */
const readyFor = 2 * 60_000;
const readyFiles = 3;
interface ReadyFile {
  scopeId: string;
  path: string;
  file: PhoneFile;
  timer: ReturnType<typeof setTimeout>;
}

export interface RemoteControlOptions {
  /** The relay's origin, `wss://…`; irori's own by default. */
  relay?: string;
  /** The page a pairing link opens; the website's by default. */
  page?: string;
  /** Opens the WebSocket to the relay; the platform's by default. */
  socket?: SocketFactory;
  now?: () => number;
  /** Waits before connecting to the relay again, doubling up to the second value. */
  retry?: [first: number, max: number];
  /** Called when what the settings show changes: a pairing, a device, the connection. */
  onChange?: () => void;
}

/**
 * The relay and page development chooses: `IRORI_REMOTE_RELAY` (`wss://…`, or `ws://` to this
 * computer) and `IRORI_REMOTE_PAGE` (`https://…`, or `http://` to this computer). A value that
 * is not one of those is ignored, so irori never pairs through an address in the clear.
 */
export function remoteControlEndpoints(env: Record<string, string | undefined>) {
  const relay = env.IRORI_REMOTE_RELAY && readRelayOrigin(env.IRORI_REMOTE_RELAY);
  const page =
    env.IRORI_REMOTE_PAGE &&
    /^(?:https:\/\/[^\s#]+|http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/[^\s#]*)$/.test(
      env.IRORI_REMOTE_PAGE,
    )
      ? env.IRORI_REMOTE_PAGE
      : undefined;
  return { ...(relay && { relay }), ...(page && { page }) };
}

class RemoteError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
function problem(code: string, message: string): never {
  throw new RemoteError(code, message);
}

/** How far the phone's clock may be from the desktop's. */
const clockWindow = 5 * 60_000;
/**
 * How long a reply is kept so the same call, sent again, gets it rather than acting twice: for
 * as long as the call can be valid, its clock being up to one window ahead.
 */
const replyRetention = 2 * clockWindow;
/** How many replies of calls that only read are kept for each device: read again, they do nothing. */
const readReplyLimit = 500;
/**
 * The operations that do something: these are kept in the settings too, over a restart, and
 * never dropped for their number.
 */
const acting = ['send', 'respond', 'cancel'];
/** How long a reply kept there may be. */
const answeredReplyLimit = 1024;
/** The largest settings read: the calls of ten minutes, as fast as the relay lets devices send. */
const stateLimit = 256 * 1024 * 1024;

const date = z.iso.datetime();
/** A call that was taken, when, and its sealed reply once there was one; never what it asked. */
const answeredCall = z.object({ id: z.uuid(), at: z.number(), reply: z.string().optional() });
const deviceRecord = z
  .object({
    id: z.uuid(),
    name: remoteDeviceName,
    key: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    pairedAt: date,
    lastSeenAt: date.optional(),
    // Damaged, it is left out: the device stays paired.
    answered: z.array(answeredCall).optional().catch(undefined),
  })
  // Fields a later version adds are kept, not taken for damage (as device settings are).
  .loose();
type DeviceRecord = z.infer<typeof deviceRecord>;
const storedState = z
  .object({
    version: z.literal(2),
    enabled: z.boolean(),
    /** This computer's room on the relay, and the token that claimed it. */
    room: z
      .object({
        id: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
        token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      })
      .optional(),
    devices: z.array(deviceRecord).max(remoteDeviceLimit),
  })
  .loose();
type StoredState = z.infer<typeof storedState>;
/** The settings of the version that listened on an address (ADR 092), before the relay. */
const listenerState = z.object({ version: z.literal(1) }).loose();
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

const streamsPerDevice = 3;
const pingInterval = 20_000;
const pairingFailures = 5;
const lastSeenWrite = 10 * 60_000;

interface Stream {
  deviceId: string;
  /** The relay connection that follows it. */
  conn: string;
  id: string;
  key: Uint8Array;
  seq: number;
  timer: ReturnType<typeof setInterval>;
}

/**
 * Remote control (ADR 092, ADR 096): off until the person turns it on. Then this
 * computer keeps a connection to its room on the relay, pairs a device with a
 * one-time code shown as a QR code, and answers sealed calls from paired devices
 * with what the window's agent columns do: list conversations, read one, send an
 * instruction, answer a request, stop a run.
 */
export class RemoteControlService {
  private readonly file: string;
  private readonly queue = new SerialQueue();
  private readonly now: () => number;
  private readonly relay: string;
  private readonly page: string;
  private state: StoredState = { version: 2, enabled: false, devices: [] };
  private link?: RelayLink;
  /** The relay refused this room or gave it to another irori; turned on again, a new room is made. */
  private lost = false;
  /** What was left out of the saved settings as they were read, and where the file was kept. */
  private damaged?: string;
  private pairing?: {
    id: string;
    key: Uint8Array;
    hash: string;
    expiresAt: number;
    failures: number;
    timer: ReturnType<typeof setTimeout>;
  };
  /** The clients connected to the room now, by the relay's connection id. */
  private readonly peers = new Map<string, RelayPeer>();
  private readonly streams = new Set<Stream>();
  private readonly replies = new Map<
    string,
    Map<string, { at: number; body: Promise<string>; reads?: boolean }>
  >();
  private readonly lastSeenSaved = new Map<string, number>();
  private readonly runs = new Map<string, RemoteActivity['runs'][number]>();
  private readonly requests = new Map<string, RemoteActivity['requests'][number]>();
  /** Conversations a remote client queued an instruction in, which it sends on at a run's end. */
  private readonly queuedHere = new Map<string, { scopeId: string; workspaceId?: string }>();
  /** Conversations whose waiting instructions a phone shows, to be read again once one starts. */
  private readonly heldShown = new Set<string>();

  constructor(
    dataDir: string,
    private readonly host: RemoteControlHost,
    private readonly options: RemoteControlOptions = {},
  ) {
    this.file = path.join(dataDir, 'remote-control', 'state.json');
    this.now = options.now ?? Date.now;
    this.relay = options.relay ?? remoteRelayDefault;
    this.page = options.page ?? remotePageDefault;
  }

  /** Reads the saved settings and connects again when remote control was left on. */
  async init(): Promise<void> {
    let fromListener = false;
    // A file that cannot be read is set aside, never written over, and the page says so.
    this.state = await readRecord(
      this.file,
      this.state,
      (value) => {
        // The settings of the listener version name no relay room: they start over, off.
        if (listenerState.safeParse(value).success) {
          fromListener = true;
          return { value: { version: 2, enabled: false, devices: [] } };
        }
        return readState(value);
      },
      {
        limit: stateLimit,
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
      },
    );
    if (fromListener)
      this.damaged = t(
        'リモート操作はリレーを通してつながるようになりました。ネットワークを選ぶ必要はありません。オンにして、デバイスをペアリングし直してください。',
        'Remote control now connects through a relay, with no network to choose. Turn it on and pair your devices again.',
      );
    if (this.state.enabled) this.connect();
  }

  status(): RemoteControlStatus {
    const connected = new Set(
      [...this.peers.values()].filter((item) => item.kind === 'device').map((item) => item.id),
    );
    const pairing = this.livePairing();
    const link = this.link;
    return {
      enabled: this.state.enabled,
      state: link?.state ?? 'off',
      ...(link?.error && { error: link.error }),
      relay: new URL(this.relay.replace(/^ws/, 'http')).host,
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

  /** Turns remote control on or off. */
  async configure(value: RemoteControlInput): Promise<RemoteControlStatus> {
    const input = remoteControlInput.parse(value);
    // Turned on again after the relay refused the room, this computer takes a new one: the
    // devices paired to the old room cannot reach the new one and are paired again.
    const fresh = input.enabled && this.lost;
    if (fresh) this.lost = false;
    await this.queue.run(async () => {
      this.state = {
        ...this.state,
        enabled: input.enabled,
        ...(input.enabled &&
          (!this.state.room || fresh) && {
            room: { id: toBase64Url(randomBytes(16)), token: toBase64Url(randomBytes(32)) },
          }),
        ...(fresh && { devices: [] }),
      };
      await writeLocalJson(this.file, this.state);
    });
    this.disconnect('off');
    if (this.state.enabled) this.connect();
    this.changed();
    return this.status();
  }

  /** A one-time pairing code for one device, good for a few minutes; it replaces any other. */
  pair(): RemotePairing {
    const room = this.state.room;
    if (!this.state.enabled || !room || this.link?.state !== 'online')
      problem(
        'OFF',
        t(
          'リモート操作をオンにして、リレーにつながってからペアリングしてください。',
          'Turn remote control on and wait until it is connected to the relay.',
        ),
      );
    if (this.state.devices.length >= remoteDeviceLimit)
      problem(
        'CAPACITY',
        t(
          `ペアリングできるデバイスは ${remoteDeviceLimit} 台までです。使わないデバイスを解除してください。`,
          `Up to ${remoteDeviceLimit} devices can be paired. Remove one you no longer use.`,
        ),
      );
    this.endPairing();
    const id = toBase64Url(randomBytes(16));
    const secret = randomBytes(remoteKeyLength);
    const expiresAt = this.now() + remotePairingMinutes * 60_000;
    const hash = relayTokenHash(relayToken(secret));
    this.pairing = {
      id,
      key: deriveKey(secret, 'pairing'),
      hash,
      expiresAt,
      failures: 0,
      timer: setTimeout(() => {
        this.endPairing();
        this.changed();
      }, expiresAt - this.now()),
    };
    this.link.send({ t: 'allow', id, kind: 'pairing', hash, expires: expiresAt });
    this.changed();
    return {
      url: `${this.page}${pairingFragment({ relay: this.relay, hostId: room.id, pairingId: id, secret })}`,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  cancelPairing() {
    if (!this.pairing) return;
    this.endPairing();
    this.changed();
  }

  /** Forgets a device: its key stops working at once and its connections end. */
  async revoke(id: string): Promise<void> {
    await this.queue.run(async () => {
      if (!this.state.devices.some((device) => device.id === id))
        problem('NOT_FOUND', t('そのデバイスはありません。', 'No such device.'));
      this.state = { ...this.state, devices: this.state.devices.filter((item) => item.id !== id) };
      await writeLocalJson(this.file, this.state);
    });
    this.replies.delete(id);
    for (const stream of [...this.streams])
      if (stream.deviceId === id) this.endStream(stream, 'revoked');
    // The relay closes the device's connections, so it cannot even reach the room again.
    this.link?.send({ t: 'revoke', id });
    this.changed();
  }

  async close(): Promise<void> {
    this.disconnect('off');
    await this.queue.idle();
  }

  /** Every agent event: kept as activity, and sent to the streams of paired devices. */
  onAgentEvent(event: AgentEvent, workspaceId?: string): void {
    const resolvedWorkspace = workspaceId ?? this.runs.get(event.runId)?.workspaceId;
    this.track(event, resolvedWorkspace);
    if (!this.streams.size) return;
    const scopeId = event.scopeId ?? this.runs.get(event.runId)?.scopeId;
    if (!scopeId || !this.allowedScope(scopeId)) return;
    for (const stream of this.streams)
      this.write(stream, {
        type: 'agent',
        event: remoteEventOf(event),
        ...(resolvedWorkspace && { workspaceId: resolvedWorkspace }),
      });
  }

  private changed() {
    this.options.onChange?.();
  }
  private livePairing() {
    if (this.pairing && this.pairing.expiresAt <= this.now()) this.endPairing();
    return this.pairing;
  }
  private endPairing() {
    const pairing = this.pairing;
    if (!pairing) return;
    this.pairing = undefined;
    clearTimeout(pairing.timer);
    this.link?.send({ t: 'revoke', id: pairing.id });
  }

  /** Who the room lets in: every paired device, and the pairing code on show. */
  private allowed(): RelayEntry[] {
    const entries: RelayEntry[] = this.state.devices.map((device) => ({
      id: device.id,
      kind: 'device',
      hash: relayTokenHash(relayToken(fromBase64Url(device.key)!)),
    }));
    const pairing = this.livePairing();
    if (pairing)
      entries.push({
        id: pairing.id,
        kind: 'pairing',
        hash: pairing.hash,
        expires: pairing.expiresAt,
      });
    return entries;
  }

  private connect() {
    const room = this.state.room;
    if (!room) return;
    this.link = new RelayLink({
      url: relayHostUrl(this.relay, room.id),
      token: room.token,
      allow: () => this.allowed(),
      onFrame: (frame) => this.receive(frame),
      onState: () => {
        if (this.link?.state === 'failed') this.lost = true;
        // A dropped connection takes its clients' streams with it.
        if (this.link?.state !== 'online') this.forgetPeers();
        this.changed();
      },
      ...(this.options.socket && { socket: this.options.socket }),
      ...(this.options.retry && { retry: this.options.retry }),
    });
    this.link.start();
  }

  private disconnect(reason: 'off') {
    this.endPairing();
    for (const id of [...this.ready.keys()]) this.forget(id);
    for (const stream of [...this.streams]) this.endStream(stream, reason);
    const link = this.link;
    this.link = undefined;
    link?.stop();
    this.forgetPeers();
  }

  private forgetPeers() {
    for (const stream of [...this.streams]) {
      clearInterval(stream.timer);
      this.streams.delete(stream);
    }
    this.peers.clear();
  }

  private receive(frame: RelayInbound) {
    switch (frame.t) {
      case 'ready':
        this.peers.clear();
        for (const item of frame.devices) this.peers.set(item.conn, item);
        return this.changed();
      case 'open':
        this.peers.set(frame.conn, { conn: frame.conn, id: frame.id, kind: frame.kind });
        return this.changed();
      case 'gone': {
        this.peers.delete(frame.conn);
        for (const stream of [...this.streams])
          if (stream.conn === frame.conn) {
            clearInterval(stream.timer);
            this.streams.delete(stream);
          }
        return this.changed();
      }
      case 'msg':
        return void this.answer(frame).catch((error: unknown) =>
          console.warn('Remote control could not answer a request', String(error)),
        );
      case 'error':
        return console.warn('The relay refused a frame', frame.message);
    }
  }

  private reply(conn: string, frame: RemoteResponseFrame) {
    this.link?.send({ t: 'send', conn, data: JSON.stringify(frame) });
  }

  private async answer(message: RelayPeer & { data: string }) {
    const parsed = remoteRequestFrame.safeParse(parseJson(message.data));
    if (!parsed.success) return;
    const frame = parsed.data;
    if (frame.type === 'close') {
      for (const stream of [...this.streams])
        if (stream.conn === message.conn && stream.id === frame.stream) this.endStream(stream);
      return;
    }
    if (frame.type === 'pair') {
      if (message.kind !== 'pairing')
        return this.reply(
          message.conn,
          failure(frame.rid, new RemoteError('INVALID_REQUEST', 'Pair with a pairing code.')),
        );
      this.reply(
        message.conn,
        await this.pairDevice(message.id, frame).catch((error: unknown) =>
          failure(frame.rid, error),
        ),
      );
      // A used or ended code leaves the room after its answer is on its way, which ends the
      // phone's pairing connection once the answer has reached it.
      if (this.pairing?.id !== message.id) this.link?.send({ t: 'revoke', id: message.id });
      return;
    }
    try {
      if (message.kind !== 'device') problem('UNAUTHORIZED', unpaired());
      const { device, call, keys } = this.authenticate(message.id, frame);
      if (frame.type === 'events')
        return this.subscribe(device, call, keys.answer, message.conn, frame.rid);
      this.reply(message.conn, {
        v: remoteProtocol,
        type: 'reply',
        rid: frame.rid,
        sealed: await this.callOnce(device, call, keys.answer),
      });
    } catch (error) {
      this.reply(message.conn, failure(frame.rid, error));
    }
  }

  private async pairDevice(
    pairingId: string,
    frame: Extract<RemoteRequestFrame, { type: 'pair' }>,
  ): Promise<RemoteResponseFrame> {
    const pairing = this.livePairing();
    if (!pairing || pairing.id !== pairingId || frame.pairing !== pairingId)
      problem(
        'PAIRING_EXPIRED',
        t(
          'このペアリングコードは使えません。irori の設定で新しい QR コードを表示してください。',
          "This pairing code can't be used. Show a new QR code in irori's settings.",
        ),
      );
    const text = open(pairing.key, frame.sealed, remoteLabels.pair(pairingId));
    const asked = text === undefined ? undefined : remotePairRequest.safeParse(parseJson(text));
    if (!asked?.success) {
      // Too many, and the code ends; the relay hears of it after this answer (in `answer`).
      if (++pairing.failures >= pairingFailures) {
        this.pairing = undefined;
        clearTimeout(pairing.timer);
        this.changed();
      }
      return problem('UNAUTHORIZED', 'The pairing request could not be read.');
    }
    // One code pairs one device, even if saving it fails below. The relay hears of it after the
    // answer is on its way (in `answer`), so the phone receives it before its connection ends.
    const ended = this.pairing;
    this.pairing = undefined;
    if (ended) clearTimeout(ended.timer);
    const key = randomBytes(remoteKeyLength);
    const device: DeviceRecord = {
      id: randomUUID(),
      name: asked.data.name,
      key: toBase64Url(key),
      pairedAt: new Date(this.now()).toISOString(),
    };
    await this.queue.run(async () => {
      if (this.state.devices.length >= remoteDeviceLimit)
        problem('CAPACITY', 'Too many devices are paired.');
      this.state = { ...this.state, devices: [...this.state.devices, device] };
      await writeLocalJson(this.file, this.state);
    });
    this.link?.send({
      t: 'allow',
      id: device.id,
      kind: 'device',
      hash: relayTokenHash(relayToken(key)),
    });
    this.changed();
    const paired: RemotePaired = {
      deviceId: device.id,
      key: device.key,
      desktop: this.host.desktop().name,
    };
    return {
      v: remoteProtocol,
      type: 'reply',
      rid: frame.rid,
      sealed: seal(pairing.key, JSON.stringify(paired), remoteLabels.paired(pairingId)),
    };
  }

  private authenticate(deviceId: string, frame: { sealed: string }) {
    const device = this.state.devices.find((item) => item.id === deviceId);
    if (!device) return problem('UNAUTHORIZED', unpaired());
    const secret = fromBase64Url(device.key)!;
    const keys = { call: deriveKey(secret, 'call'), answer: deriveKey(secret, 'answer') };
    const text = open(keys.call, frame.sealed, remoteLabels.call(device.id));
    const call = text === undefined ? undefined : remoteCall.safeParse(parseJson(text));
    if (!call?.success) return problem('UNAUTHORIZED', unpaired());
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

  /** Keeps that a device's call was taken, then its reply, for an irori started again meanwhile. */
  private async keepAnswered(device: DeviceRecord, call: z.infer<typeof answeredCall>) {
    device.answered = [
      ...(device.answered ?? []).filter(
        (item) => item.id !== call.id && call.at - item.at <= replyRetention,
      ),
      call,
    ];
    // A disk that takes nothing does not keep a run from being stopped.
    await this.queue
      .run(() => writeLocalJson(this.file, this.state))
      .catch((error: unknown) =>
        console.warn('An answered remote control call could not be kept', String(error)),
      );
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
    // Taken by an irori that has stopped since.
    const taken = device.answered?.find((item) => item.id === call.id);
    if (taken?.reply) return Promise.resolve(taken.reply);
    const body = (async () => {
      let reply: RemoteReply;
      let keeps = false;
      try {
        if (taken)
          problem(
            'CONFLICT',
            t(
              'irori は止まる前にこの操作を受け取っています。行われたかどうかを会話で確かめてください。',
              'irori received this before it stopped. Check the conversation to see whether it was done.',
            ),
          );
        if (Math.abs(now - call.at) > clockWindow)
          problem(
            'CLOCK',
            t(
              'このデバイスと irori の時計が 5 分以上ずれています。',
              "This device's clock and irori's differ by more than five minutes.",
            ),
          );
        // Kept before it acts: stopped in the middle, irori does not do it again.
        keeps = acting.includes(call.op);
        if (keeps) await this.keepAnswered(device, { id: call.id, at: now });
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
      const sealed = seal(key, JSON.stringify(reply), remoteLabels.reply(device.id, call.id));
      if (keeps && sealed.length <= answeredReplyLimit)
        await this.keepAnswered(device, { id: call.id, at: now, reply: sealed });
      return sealed;
    })();
    // These act on nothing, so asked again they are read again rather than held here.
    if (['image', 'files', 'file'].includes(call.op)) return body;
    kept.set(call.id, { at: now, body, reads: !acting.includes(call.op) });
    const reads = [...kept].filter(([, item]) => item.reads);
    for (const [id] of reads.slice(0, -readReplyLimit)) kept.delete(id);
    return body;
  }

  /** Has every paired client read what it shows again: `ready` is the one they all do that on. */
  private resync() {
    for (const stream of this.streams)
      this.write(stream, { type: 'ready', activity: this.activity() });
  }

  private track(event: AgentEvent, workspaceId?: string) {
    // What waited for the computer has started there: its waiting lines are out of date.
    if (event.role === 'user' && this.heldShown.delete(event.conversationId ?? '')) this.resync();
    if (event.type === 'done') {
      this.runs.delete(event.runId);
      for (const [id, request] of this.requests)
        if (request.runId === event.runId) this.requests.delete(id);
      const conversationId = event.conversationId;
      const queued = conversationId && this.queuedHere.get(conversationId);
      if (!conversationId || !queued) return;
      // Like the window, a queue goes on after a run that completed; a stop or a
      // failure leaves it waiting for the computer, and the phone reads that.
      if (event.outcome !== 'completed') {
        this.queuedHere.delete(conversationId);
        this.resync();
        return;
      }
      void this.host
        .startNextQueued(queued.scopeId, conversationId, queued.workspaceId)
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
    const existing = this.runs.get(event.runId);
    const scopeId = event.scopeId ?? existing?.scopeId;
    if (!scopeId) return;
    // A handed vault's work, and what it asks, is told by its own run too, on an SSH host as here.
    if (event.delegate) return;
    const wsId = workspaceId ?? existing?.workspaceId;
    if (!existing)
      this.runs.set(event.runId, {
        runId: event.runId,
        scopeId,
        ...(wsId && { workspaceId: wsId }),
        ...(event.conversationId && { conversationId: event.conversationId }),
        ...(event.agent && { agent: event.agent }),
      });
    if ((event.type === 'permission' || event.type === 'question') && event.requestId)
      this.requests.set(event.requestId, {
        requestId: event.requestId,
        runId: event.runId,
        scopeId,
        ...(wsId && { workspaceId: wsId }),
        ...(event.conversationId && { conversationId: event.conversationId }),
        type: event.type,
        // Long words leave room for what the request is about.
        text: clipStart(remoteEventOf(event, 250).text, 500),
      });
  }

  private allowedScope(scopeId: string) {
    return this.host.isVault(scopeId) || this.host.isIroriAgent(scopeId);
  }

  private activity(): RemoteActivity {
    const allowed = (item: { scopeId: string }) => this.allowedScope(item.scopeId);
    return {
      runs: [...this.runs.values()].filter(allowed),
      requests: [...this.requests.values()].filter(allowed),
    };
  }

  private async reach(scopeId: string) {
    await this.host
      .reach(scopeId)
      .catch((error: unknown) =>
        problem('UNAVAILABLE', error instanceof Error ? error.message : String(error)),
      );
  }

  private async resolveTarget(
    scopeId: string,
    workspaceId?: string,
  ): Promise<{ kind: 'vault' } | { kind: 'irori-agent'; workspace: RemoteControlWorkspace }> {
    if (this.host.isVault(scopeId)) {
      await this.reach(scopeId);
      return { kind: 'vault' };
    }
    if (this.host.isIroriAgent(scopeId)) {
      if (!workspaceId)
        problem('INVALID_REQUEST', t('ワークスペースを選んでください。', 'Choose a workspace.'));
      const workspace = (await this.host.workspaces()).find((item) => item.id === workspaceId);
      if (!workspace)
        problem('NOT_FOUND', t('そのワークスペースはありません。', 'No such workspace.'));
      return { kind: 'irori-agent', workspace };
    }
    problem(
      'NOT_FOUND',
      t('その vault は irori の一覧にありません。', 'That vault is not on irori’s list.'),
    );
  }

  private async operate(
    device: DeviceRecord,
    op: string,
    value: unknown,
  ): Promise<RemoteResults[RemoteOperation]> {
    if (!(op in remoteInputs)) problem('UNSUPPORTED_OPERATION', `No operation "${op}".`);
    const operation = op as RemoteOperation;
    const parsed = remoteInputs[operation].safeParse(value);
    if (!parsed.success) problem('INVALID_REQUEST', 'The request could not be read.');
    switch (operation) {
      case 'hello': {
        const workspaces = (await this.host.workspaces()).map((item) => ({
          id: item.id,
          name: item.name,
          scopeIds: item.scopeIds.filter((scopeId) => this.host.isVault(scopeId)),
          iroriAgentReady: item.iroriAgentReady,
        }));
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
          workspaces,
          iroriAgent: {
            scopeId: await this.host.iroriAgent(),
            // Each workspace says whether its own is set up; a client asks for both.
            ready: workspaces.some((item) => item.iroriAgentReady),
          },
          activity: this.activity(),
        };
        return results;
      }
      case 'conversations': {
        const { scopeId, workspaceId } = remoteInputs.conversations.parse(value);
        const target = await this.resolveTarget(scopeId, workspaceId);
        const rows = (
          await this.host.conversations(
            scopeId,
            target.kind === 'irori-agent' ? target.workspace.id : undefined,
          )
        ).filter((row) => !isDamaged(row));
        return { rows: rows.slice(0, 200) } as RemoteResults['conversations'];
      }
      case 'conversation': {
        const { scopeId, conversationId, workspaceId } = remoteInputs.conversation.parse(value);
        return this.conversation(scopeId, conversationId, workspaceId);
      }
      case 'send':
        return this.send(remoteInputs.send.parse(value));
      case 'respond': {
        const { requestId, allow, answers } = remoteInputs.respond.parse(value);
        const request = this.requests.get(requestId);
        if (!request || !this.allowedScope(request.scopeId))
          problem(
            'ENDED',
            t(
              'この確認はもう答えられたか、終わっています。',
              'This request has already been answered or has ended.',
            ),
          );
        await this.reach(request.scopeId);
        await this.host.respond(requestId, allow, answers);
        return {};
      }
      case 'cancel': {
        const { scopeId, conversationId, workspaceId } = remoteInputs.cancel.parse(value);
        // An irori agent conversation is stopped only in its own workspace.
        if (this.host.isIroriAgent(scopeId)) await this.row(scopeId, conversationId, workspaceId);
        else await this.resolveTarget(scopeId);
        await this.host.cancel(scopeId, conversationId);
        return {};
      }
      case 'image':
        return this.image(remoteInputs.image.parse(value));
      case 'files': {
        const input = remoteInputs.files.parse(value);
        return { files: await this.files(input) };
      }
      case 'file':
        return this.pieceOf(remoteInputs.file.parse(value));
    }
  }

  /** An image of a reply: only one the conversation shows, read where its writer works. */
  private async image(input: z.infer<typeof remoteInputs.image>): Promise<RemoteImage> {
    const { row, workspaceId } = await this.row(
      input.scopeId,
      input.conversationId,
      input.workspaceId,
    );
    const { events } = await this.host.conversation(input.scopeId, row.agent, row.id, workspaceId);
    const reply = events.find(
      (event) =>
        event.type === 'text' &&
        event.role !== 'user' &&
        replyImages(event.text).includes(input.src),
    );
    const writer = reply?.delegate?.scopeId ?? input.scopeId;
    const image =
      reply && this.allowedScope(writer)
        ? await this.host.image(writer, input.src, workspaceId)
        : undefined;
    return (
      image ??
      problem(
        'NOT_FOUND',
        t('この画像はスマートフォンに表示できません。', "This image can't be shown on the phone."),
      )
    );
  }

  /** The files a conversation made, changed or links to that are in the listed vaults. */
  private async files(input: z.infer<typeof remoteInputs.files>): Promise<RemoteFile[]> {
    const { row, workspaceId } = await this.row(
      input.scopeId,
      input.conversationId,
      input.workspaceId,
    );
    const { events } = await this.host.conversation(input.scopeId, row.agent, row.id, workspaceId);
    const names = new Map((await this.host.vaults()).map((vault) => [vault.scopeId, vault.name]));
    const found = new Map<string, RemoteFile>();
    // More are looked for than shown, since some are gone or in no listed vault.
    for (const spoken of spokenFiles(events, input.scopeId).slice(0, remoteFileLimit * 2)) {
      if (found.size >= remoteFileLimit) break;
      const place =
        'path' in spoken
          ? spoken
          : this.allowedScope(spoken.from)
            ? await this.host
                .locate(spoken.from, spoken.written, workspaceId)
                .catch(() => undefined)
            : undefined;
      if (!place || !this.host.isVault(place.scopeId) || hiddenPath(place.path)) continue;
      const key = `${place.scopeId}\0${place.path}`;
      const known = found.get(key);
      if (known) {
        if (spoken.made) delete known.linked;
        continue;
      }
      const state = await this.host.fileState(place.scopeId, place.path);
      if (!state) continue;
      const view = fileView(place.path);
      found.set(key, {
        scopeId: place.scopeId,
        path: place.path,
        vault: names.get(place.scopeId) ?? '',
        ...(view && { view }),
        ...state,
        ...(!spoken.made && { linked: true as const }),
      });
    }
    return [...found.values()];
  }

  /** Files made ready, for the pieces that follow the first. */
  private ready = new Map<string, ReadyFile>();
  private forget(id: string) {
    clearTimeout(this.ready.get(id)?.timer);
    this.ready.delete(id);
  }

  /** A piece of a file of the conversation: only one `files` tells of. */
  private async pieceOf(input: z.infer<typeof remoteInputs.file>): Promise<RemoteFilePiece> {
    const { scopeId, path: name } = input.file;
    if (input.next) {
      const { id, offset } = input.next;
      const ready = this.ready.get(id);
      if (
        !ready ||
        ready.scopeId !== scopeId ||
        ready.path !== name ||
        !this.host.isVault(scopeId) ||
        offset >= ready.file.bytes.length
      )
        problem('ENDED', t('ファイルをもう一度開いてください。', 'Open the file again.'));
      return this.piece(id, ready, offset);
    }
    const listed = (await this.files(input)).find(
      (file) => file.scopeId === scopeId && file.path === name,
    );
    if (!listed?.view)
      problem(
        'NOT_FOUND',
        t(
          'このファイルはスマートフォンでは開けません。',
          "This file can't be opened on the phone.",
        ),
      );
    await this.reach(scopeId);
    const file = await this.host.file(scopeId, name, listed.view).catch((error: unknown) => {
      if (error instanceof PhoneFileTooLarge) problem('TOO_LARGE', error.message);
      throw error;
    });
    const id = randomUUID();
    const ready: ReadyFile = {
      scopeId,
      path: name,
      file,
      timer: setTimeout(() => this.forget(id), readyFor),
    };
    ready.timer.unref();
    this.ready.set(id, ready);
    for (const oldest of [...this.ready.keys()].slice(0, -readyFiles)) this.forget(oldest);
    return this.piece(id, ready, 0);
  }

  private piece(id: string, { file, timer }: ReadyFile, offset: number): RemoteFilePiece {
    const end = Math.min(offset + remotePieceBytes, file.bytes.length);
    timer.refresh();
    return {
      id,
      view: file.view,
      parts: file.parts,
      total: file.bytes.length,
      offset,
      data: Buffer.from(file.bytes.subarray(offset, end)).toString('base64'),
    };
  }

  /**
   * The workspace of an irori agent conversation a client names without one: a client from
   * before workspaces reads the id in the activity and opens it by that alone.
   */
  private async workspaceOf(scopeId: string, conversationId: string) {
    if (!this.host.isIroriAgent(scopeId)) return undefined;
    for (const { id } of await this.host.workspaces())
      if (
        (await this.host.conversations(scopeId, id)).some(
          (row) => !isDamaged(row) && row.id === conversationId,
        )
      )
        return id;
    return problem('NOT_FOUND', t('その会話はありません。', 'No such conversation.'));
  }

  private async row(scopeId: string, conversationId: string, asked?: string) {
    const target = await this.resolveTarget(
      scopeId,
      asked ?? (await this.workspaceOf(scopeId, conversationId)),
    );
    const resolvedWorkspace = target.kind === 'irori-agent' ? target.workspace.id : undefined;
    const row = (await this.host.conversations(scopeId, resolvedWorkspace)).find(
      (item) => !isDamaged(item) && item.id === conversationId,
    );
    if (!row || isDamaged(row))
      problem('NOT_FOUND', t('その会話はありません。', 'No such conversation.'));
    return { row, target, workspaceId: resolvedWorkspace };
  }

  private async conversation(
    scopeId: string,
    id: string,
    asked?: string,
  ): Promise<RemoteConversation> {
    const { row, workspaceId } = await this.row(scopeId, id, asked);
    const value = await this.host.conversation(scopeId, row.agent, id, workspaceId);
    // A run on an SSH host may wait since before irori started here, unseen until now:
    // what this shows as asked can be answered.
    if (value.activeRunId)
      for (const request of value.requests ?? []) this.track(request, workspaceId);
    // A phone shows the conversation as it goes on: not the runs a rewind replaced.
    const said = value.events.filter((event) => !event.redone);
    let dropped = Math.max(0, said.length - remoteEventLimit);
    const events = said.slice(dropped).map((event) => remoteEventOf(event, remoteTextLimit));
    // The oldest events give way until the snapshot fits one relay frame once sealed.
    const sizes = events.map((event) => Buffer.byteLength(JSON.stringify(event)) + 1);
    let size = sizes.reduce((total, item) => total + item, 0);
    let first = 0;
    while (size > remoteSnapshotBytes && first < events.length - 1) size -= sizes[first++];
    dropped += first;
    // With no run under way nothing sends what waits: a phone shows it in the log, waiting.
    const held = value.activeRunId || row.running ? [] : value.queued;
    if (held.length) this.heldShown.add(id);
    return {
      id,
      ...(value.summary && { summary: value.summary }),
      events: [
        // A phone shows a message's words alone: that it may not have arrived is a line under it.
        ...events.slice(first).flatMap((event): AgentEvent[] =>
          event.unconfirmed
            ? [
                event,
                {
                  id: `${event.id}:unconfirmed`,
                  runId: event.runId,
                  type: 'status',
                  text: mayNotHaveArrived(),
                },
              ]
            : [event],
        ),
        ...held.flatMap((item): AgentEvent[] => [
          {
            id: item.id,
            runId: item.id,
            type: 'status',
            role: 'user',
            text: item.prompt.slice(0, 2000),
          },
          {
            id: `${item.id}:held`,
            runId: item.id,
            type: 'status',
            text: t('パソコン待ち', 'Waiting for the computer'),
          },
        ]),
      ],
      earlier: value.earlier + (value.earlierSteps ?? 0) + dropped,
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
   * Sends into a conversation's run when none is under way, otherwise into its
   * queue. A queue with no run under way is held: the send only joins it, since a
   * phone never showed what it would run (ADR 106). A vault conversation keeps its
   * own CLI, model, thinking level and access; a new one starts in the standard
   * access, whatever the device's setting, so its requests reach the person. The
   * irori agent runs as it does in the window (ADR 110): in full access (ADR 050),
   * with the workspace's vaults handed to it.
   */
  private async send(input: z.infer<typeof remoteInputs.send>): Promise<RemoteResults['send']> {
    const target = await this.resolveTarget(
      input.scopeId,
      input.workspaceId ??
        (input.conversationId && (await this.workspaceOf(input.scopeId, input.conversationId))),
    );
    const isIrori = target.kind === 'irori-agent';
    const workspaceId = isIrori ? target.workspace.id : undefined;
    if (isIrori && !target.workspace.iroriAgentReady)
      problem(
        'UNAVAILABLE',
        t(
          'このパソコンで irori agent の準備ができていません。irori でセットアップしてください。',
          'The irori agent is not set up on this computer. Set it up in irori first.',
        ),
      );
    const iroriFields = isIrori
      ? { workspace: target.workspace.id, brains: target.workspace.scopeIds }
      : {};
    if (!input.conversationId) {
      if (!input.agent) problem('INVALID_REQUEST', t('CLI を選んでください。', 'Choose a CLI.'));
      const agent = input.agent;
      // Which CLIs an SSH host has is not known here: the host says so as the run starts.
      const there = (await this.host.vaults()).some(
        (vault) => vault.scopeId === input.scopeId && vault.host,
      );
      const available = (await this.host.agents()).find((item) => item.id === agent);
      if (!there && !available?.available)
        problem(
          'UNAVAILABLE',
          t(
            `${agentNames[agent]} はこのパソコンで使えません。`,
            `${agentNames[agent]} is not available on this computer.`,
          ),
        );
      const conversationId = await this.host.createConversation(input.scopeId, agent, workspaceId);
      const model = await this.host.modelFor(input.scopeId, agent);
      await this.host.start({
        scopeId: input.scopeId,
        agent,
        conversationId,
        access: isIrori ? 'full-access' : 'default',
        ...iroriFields,
        ...(model.model && { model: model.model }),
        ...(model.effort && { effort: model.effort }),
        prompt: input.prompt,
      });
      return { conversationId, queued: false };
    }
    const { row } = await this.row(input.scopeId, input.conversationId, workspaceId);
    const value = await this.host.conversation(input.scopeId, row.agent, row.id, workspaceId);
    const run: StartRun = {
      scopeId: input.scopeId,
      agent: row.agent,
      conversationId: row.id,
      access: isIrori ? 'full-access' : (value.access ?? 'default'),
      ...iroriFields,
      ...(row.model && { model: row.model }),
      ...(row.effort && { effort: row.effort }),
      prompt: input.prompt,
    };
    const running = !!value.activeRunId || row.running;
    if (running) {
      await this.host.queue(run);
      this.queuedHere.set(row.id, { scopeId: input.scopeId, ...(workspaceId && { workspaceId }) });
      return { conversationId: row.id, queued: true };
    }
    if (value.queued.length) {
      await this.host.queue(run);
      this.queuedHere.delete(row.id);
      // Not `queued`, which an installed app words as "sent when the run ends".
      this.resync();
      return { conversationId: row.id, queued: false, held: true };
    }
    await this.host.start(run);
    return { conversationId: row.id, queued: false };
  }

  private subscribe(
    device: DeviceRecord,
    call: z.infer<typeof remoteCall>,
    key: Uint8Array,
    conn: string,
    rid: string,
  ) {
    if (call.op !== 'events' || call.id !== rid || Math.abs(this.now() - call.at) > clockWindow)
      problem('INVALID_REQUEST', 'The event request is invalid.');
    const kept = this.replies.get(device.id) ?? new Map();
    this.replies.set(device.id, kept);
    // A stream request is used once; sent again, it is refused.
    if (kept.has(call.id)) problem('CONFLICT', 'That event request was already used.');
    kept.set(call.id, { at: this.now(), body: Promise.resolve('') });
    const own = [...this.streams].filter((stream) => stream.deviceId === device.id);
    for (const stream of own.slice(0, Math.max(0, own.length - streamsPerDevice + 1)))
      this.endStream(stream);
    const stream: Stream = {
      deviceId: device.id,
      conn,
      id: call.id,
      key,
      seq: 0,
      timer: setInterval(() => this.write(stream, { type: 'ping' }), pingInterval),
    };
    this.streams.add(stream);
    this.write(stream, { type: 'ready', activity: this.activity() });
    this.changed();
  }

  private write(stream: Stream, event: RemoteEvent) {
    const seq = stream.seq++;
    const sealed = seal(
      stream.key,
      JSON.stringify(event),
      remoteLabels.event(stream.deviceId, stream.id, seq),
    );
    this.reply(stream.conn, { v: remoteProtocol, type: 'event', stream: stream.id, seq, sealed });
  }

  private endStream(stream: Stream, reason?: 'off' | 'revoked') {
    if (reason) this.write(stream, { type: 'closed', reason });
    clearInterval(stream.timer);
    this.streams.delete(stream);
    this.reply(stream.conn, { v: remoteProtocol, type: 'end', stream: stream.id });
  }
}

/** The answer to a request that failed: the desktop's own refusal, or a general one. */
function failure(rid: string, error: unknown): RemoteResponseFrame {
  const known =
    error instanceof RemoteError
      ? error
      : new RemoteError('INTERNAL_ERROR', 'irori could not answer the request.');
  return {
    v: remoteProtocol,
    type: 'error',
    rid,
    error: { code: known.code, message: known.message },
  };
}

function unpaired() {
  return t(
    'このデバイスはペアリングされていません。irori の設定でもう一度ペアリングしてください。',
    "This device isn't paired. Pair it again in irori's settings.",
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
