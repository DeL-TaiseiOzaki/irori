import { z } from 'zod';
import { promptLimit, type ConversationSummary } from './conversation';
import type { FileView } from './file-views';
import type { AgentAccess, AgentEvent, AgentId } from './types';
import { agentIds } from './types';

/**
 * Remote control (ADR 092, ADR 096): the person's own phone, tablet or other
 * computer follows and steers this desktop's vault agents through a relay both
 * connect out to. This module is the contract the desktop and every remote
 * client share; docs/REMOTE-CONTROL.md describes it for a client written elsewhere.
 */

/** The relay irori uses unless development points it elsewhere. */
export const remoteRelayDefault = 'wss://relay.irori-ai.com';
/** The page a pairing link opens: the phone's remote control page on the website. */
export const remotePageDefault = 'https://irori-ai.com/remote/';
/** How long a pairing code shown as a QR code can be used. */
export const remotePairingMinutes = 5;
/** Devices one desktop keeps paired. */
export const remoteDeviceLimit = 10;
/** The longest device name a phone may give. */
export const remoteDeviceNameLimit = 60;
/** Events of a conversation a client receives at most, newest last. */
export const remoteEventLimit = 300;
/** Characters of a tool's details a client receives. */
export const remoteDetailsLimit = 2000;
/** Characters of one event's text a client receives in a conversation's snapshot. */
export const remoteTextLimit = 64 * 1024;
/**
 * Bytes of a conversation's snapshot, as JSON, before sealing: older events are left out past
 * it, so a sealed reply stays under the relay's frame limit (4 MiB).
 */
export const remoteSnapshotBytes = 2 * 1024 * 1024;
/** Bytes of an image a client receives at most: as base64 it is a snapshot's size. */
export const remoteImageBytes = 1.5 * 1024 * 1024;
/** Files of a conversation a client is told of at most, newest first. */
export const remoteFileLimit = 100;
/** Bytes of a file, with what it is shown with, that a client can open at most. */
export const remoteFileBytes = 24 * 1024 * 1024;
/** Bytes of a file one reply carries: as base64 a piece is a snapshot's size. */
export const remotePieceBytes = 1.5 * 1024 * 1024;

export const remoteDeviceName = z
  .string()
  .trim()
  .min(1)
  .max(remoteDeviceNameLimit)
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value));

/** What the settings change: whether remote control is on. */
export const remoteControlInput = z.object({ enabled: z.boolean() }).strict();
export type RemoteControlInput = z.infer<typeof remoteControlInput>;

export interface RemoteDevice {
  id: string;
  name: string;
  pairedAt: string;
  lastSeenAt?: string;
  /** It is connected to this desktop through the relay now. */
  connected: boolean;
}

export interface RemoteControlStatus {
  enabled: boolean;
  /**
   * Off, connecting to the relay (again, after a dropped connection), connected and
   * reachable, or refused by the relay (`error` says why).
   */
  state: 'off' | 'connecting' | 'online' | 'failed';
  error?: string;
  /** The relay's host, as the settings show it. */
  relay: string;
  devices: RemoteDevice[];
  /** A pairing code on show: when it stops working. */
  pairing?: { expiresAt: string };
  /** What irori could not read of the saved settings as it started, and where they were kept. */
  notice?: string;
}

/** A pairing code to show as a QR code; its secret is in the link's fragment. */
export interface RemotePairing {
  url: string;
  expiresAt: string;
}

const answerText = z.string().max(16000);
const answers = z
  .record(answerText, z.union([answerText, z.array(answerText).max(100)]))
  .refine((value) => Object.keys(value).length <= 100);

/**
 * What a remote client may ask, and the input each takes. Nothing else is accepted.
 * `workspaceId` goes with the irori agent's scope: it has conversations of its own in
 * each workspace. With a vault's scope it is ignored.
 */
export const remoteInputs = {
  hello: z.object({}).strict(),
  conversations: z.object({ scopeId: z.uuid(), workspaceId: z.uuid().optional() }).strict(),
  conversation: z
    .object({ scopeId: z.uuid(), conversationId: z.uuid(), workspaceId: z.uuid().optional() })
    .strict(),
  send: z
    .object({
      scopeId: z.uuid(),
      workspaceId: z.uuid().optional(),
      /** Absent: a new conversation with `agent`. */
      conversationId: z.uuid().optional(),
      agent: z.enum(agentIds).optional(),
      prompt: z
        .string()
        .min(1)
        .max(promptLimit)
        .refine((value) => !!value.trim()),
    })
    .strict(),
  respond: z
    .object({ requestId: z.uuid(), allow: z.boolean(), answers: answers.optional() })
    .strict(),
  cancel: z
    .object({ scopeId: z.uuid(), conversationId: z.uuid(), workspaceId: z.uuid().optional() })
    .strict(),
  /** An image a reply of the conversation shows: `src` as the reply writes it. */
  image: z
    .object({
      scopeId: z.uuid(),
      conversationId: z.uuid(),
      workspaceId: z.uuid().optional(),
      src: z.string().min(1).max(4096),
    })
    .strict(),
  /** The files the conversation made, changed or links to. */
  files: z
    .object({ scopeId: z.uuid(), conversationId: z.uuid(), workspaceId: z.uuid().optional() })
    .strict(),
  /** One of those files, a piece at a time. */
  file: z
    .object({
      scopeId: z.uuid(),
      conversationId: z.uuid(),
      workspaceId: z.uuid().optional(),
      file: z.object({ scopeId: z.uuid(), path: z.string().min(1).max(4096) }).strict(),
      /** The rest of a file under way: the `id` its first piece came with, and from where. */
      next: z
        .object({ id: z.uuid(), offset: z.number().int().min(0) })
        .strict()
        .optional(),
    })
    .strict(),
} as const;
export type RemoteOperation = keyof typeof remoteInputs;
export type RemoteInput<O extends RemoteOperation> = z.infer<(typeof remoteInputs)[O]>;
export const remoteOperations = Object.keys(remoteInputs) as RemoteOperation[];

/**
 * What a client sends the desktop through the relay, as the text of a relay message. The
 * relay tells the desktop which device or pairing sent it; `sealed` carries the rest.
 */
const rid = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const sealedText = z
  .string()
  .min(1)
  .max(512 * 1024);
export const remoteRequestFrame = z.discriminatedUnion('type', [
  z
    .object({
      v: z.literal(1),
      type: z.literal('pair'),
      rid,
      pairing: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
      sealed: sealedText,
    })
    .strict(),
  z.object({ v: z.literal(1), type: z.literal('call'), rid, sealed: sealedText }).strict(),
  /** A sealed call with `op: "events"`: its id names the stream that follows. */
  z.object({ v: z.literal(1), type: z.literal('events'), rid, sealed: sealedText }).strict(),
  /** The client stops following a stream. */
  z.object({ v: z.literal(1), type: z.literal('close'), stream: z.uuid() }).strict(),
]);
export type RemoteRequestFrame = z.infer<typeof remoteRequestFrame>;

/** What the desktop sends a client through the relay. */
export type RemoteResponseFrame =
  | { v: 1; type: 'reply'; rid: string; sealed: string }
  /** A failure the desktop could not seal: the device or pairing is unknown, or the frame was. */
  | { v: 1; type: 'error'; rid: string; error: { code: string; message: string } }
  | { v: 1; type: 'event'; stream: string; seq: number; sealed: string }
  /** The desktop ended a stream, after its `closed` event when it says why. */
  | { v: 1; type: 'end'; stream: string };

/** The sealed body of a call: its id answers replays with the same reply. */
export const remoteCall = z
  .object({
    id: z.uuid(),
    /** The phone's clock, in milliseconds: a call far from the desktop's is refused. */
    at: z.number().int(),
    op: z.string().max(40),
    input: z.unknown(),
  })
  .strict();
export type RemoteCall = z.infer<typeof remoteCall>;

export const remotePairRequest = z.object({ name: remoteDeviceName }).strict();

/** The sealed reply to a pairing: the device's own id and key. */
export interface RemotePaired {
  deviceId: string;
  key: string;
  desktop: string;
}

export interface RemoteVault {
  scopeId: string;
  name: string;
  /** The workspaces it is in, by name. */
  workspaces: string[];
  /** The SSH host it is on, by name; absent for a vault on this computer. */
  host?: string;
}

/** A workspace, which a client shows first, with its irori agent and its vaults (ADR 110). */
export interface RemoteWorkspace {
  id: string;
  name: string;
  /** Its vaults, each in `vaults`. */
  scopeIds: string[];
  /** Its irori agent is set up. */
  iroriAgentReady: boolean;
}

/** The irori agent: one scope for every workspace; `ready` when any workspace's is set up. */
export interface RemoteIroriAgent {
  scopeId: string;
  ready: boolean;
}

/** A run under way and the requests it waits on, across the desktop's vaults and irori agent. */
export interface RemoteActivity {
  runs: {
    runId: string;
    scopeId: string;
    workspaceId?: string;
    conversationId?: string;
    agent?: AgentId;
  }[];
  requests: {
    requestId: string;
    runId: string;
    scopeId: string;
    workspaceId?: string;
    conversationId?: string;
    type: 'permission' | 'question';
    text: string;
  }[];
}

export interface RemoteHello {
  protocol: number;
  desktop: { name: string; version: string; language: 'ja' | 'en' };
  device: { id: string; name: string };
  agents: { id: AgentId; name: string; available: boolean }[];
  vaults: RemoteVault[];
  /** Absent before desktop 0.3.100. */
  workspaces?: RemoteWorkspace[];
  iroriAgent?: RemoteIroriAgent;
  activity: RemoteActivity;
}

export interface RemoteConversation {
  id: string;
  summary?: ConversationSummary;
  events: AgentEvent[];
  /** Events of the conversation left out, oldest first. */
  earlier: number;
  activeRunId?: string;
  requests: AgentEvent[];
  queued: { id: string; prompt: string; queuedAt: string }[];
  access?: AgentAccess;
}

export interface RemoteImage {
  /** Its MIME type. */
  type: string;
  /** Its bytes in base64. */
  data: string;
}

/** A file a conversation made, changed or links to (ADR 111). */
export interface RemoteFile {
  scopeId: string;
  /** Inside its vault, with `/`. */
  path: string;
  /** Its vault's name. */
  vault: string;
  /** Absent when only the computer opens it. */
  view?: FileView;
  /** Bytes and time of its last change; absent for a file on an SSH host. */
  size?: number;
  changedAt?: string;
  /** No run is known to have made or changed it: a reply links to it. */
  linked?: true;
}

/** One of the byte runs a file's contents are made of, in order. */
export interface RemoteFilePart {
  /**
   * The file itself has its path. What it is shown with has the address a note writes, the path
   * in the vault of a file a page loads, or the `https:` address of a page's library.
   */
  name: string;
  length: number;
  type?: string;
  /** A library's own address, where it was sent on from `name`. */
  at?: string;
}

/** A piece of a file. The pieces from 0 to `total` are the bytes of `parts`, end to end. */
export interface RemoteFilePiece {
  id: string;
  view: FileView;
  parts: RemoteFilePart[];
  total: number;
  offset: number;
  /** Base64. */
  data: string;
}

export interface RemoteResults {
  hello: RemoteHello;
  conversations: { rows: ConversationSummary[] };
  conversation: RemoteConversation;
  /** `held`: it joined a queue only the computer sends (ADR 106). */
  send: { conversationId: string; queued: boolean; held?: true };
  respond: Record<string, never>;
  cancel: Record<string, never>;
  image: RemoteImage;
  files: { files: RemoteFile[] };
  file: RemoteFilePiece;
}

export type RemoteReply<O extends RemoteOperation = RemoteOperation> =
  { ok: true; result: RemoteResults[O] } | { ok: false; error: { code: string; message: string } };

/** What the event stream carries. */
export type RemoteEvent =
  | { type: 'ready'; activity: RemoteActivity }
  | { type: 'agent'; event: AgentEvent; workspaceId?: string }
  | { type: 'ping' }
  /** The person revoked this device or turned remote control off; the stream ends. */
  | { type: 'closed'; reason: 'revoked' | 'off' };

/**
 * An event as a remote client receives it: a tool's details kept short, and what a request
 * is about under its words, since a client, one installed already too, shows those alone.
 */
export function remoteEventOf(event: AgentEvent, textLimit = Infinity): AgentEvent {
  const shown: AgentEvent = { ...event };
  if (shown.details && shown.details.length > remoteDetailsLimit)
    shown.details = shown.details.slice(0, remoteDetailsLimit);
  if (shown.text.length > textLimit) shown.text = shown.text.slice(0, textLimit);
  // A run's changed files go without their lines: a client has no diff to show, and
  // they would push older events out of the snapshot.
  if (shown.changes) shown.changes = shown.changes.map(({ diff: _, ...file }) => file);
  if (shown.target && !shown.resolved)
    shown.text = [shown.text, shown.target].filter(Boolean).join('\n');
  // A sub-session's report (ADR 114) is a message from irori. A client shows a user's
  // line as the person's own words, so it goes as an agent's, which the report is.
  if (shown.role === 'user' && shown.delegate) {
    delete shown.role;
    delete shown.preamble;
    shown.type = 'text';
  }
  // So is what a background hook said (ADR 058): a line of the run, as any hook's.
  if (shown.hook) delete shown.role;
  return shown;
}
