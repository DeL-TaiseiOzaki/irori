import { z } from 'zod';
import { promptLimit, type ConversationSummary } from './conversation';
import type { AgentAccess, AgentEvent, AgentId } from './types';
import { agentIds } from './types';

/**
 * Remote control (ADR 092): the person's own phone, tablet or other computer
 * follows and steers this desktop's vault agents over the network. This module is
 * the contract the desktop and every remote client share; docs/REMOTE-CONTROL.md
 * describes it for a client written elsewhere.
 */

/** The port a new setup listens on; the person may choose another. */
export const remoteDefaultPort = 47213;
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

export const remoteDeviceName = z
  .string()
  .trim()
  .min(1)
  .max(remoteDeviceNameLimit)
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value));

/** What the settings change: whether irori listens, on which of this device's addresses and port. */
export const remoteControlInput = z
  .object({
    enabled: z.boolean(),
    address: z.string().min(1).max(64).optional(),
    port: z.number().int().min(1024).max(65535).optional(),
  })
  .strict();
export type RemoteControlInput = z.infer<typeof remoteControlInput>;

/** One of this device's network addresses a phone could reach it on. */
export interface RemoteAddress {
  address: string;
  family: 4 | 6;
  /** The network interface's name, as the system calls it. */
  interface: string;
  /** A home or office network, a Tailscale network, this computer only, or another. */
  kind: 'private' | 'tailscale' | 'loopback' | 'other';
}

export interface RemoteDevice {
  id: string;
  name: string;
  pairedAt: string;
  lastSeenAt?: string;
  /** It follows this desktop's events now. */
  connected: boolean;
}

export interface RemoteControlStatus {
  enabled: boolean;
  /** Not listening, listening, or the listener could not start (`error` says why). */
  state: 'off' | 'listening' | 'failed';
  error?: string;
  address?: string;
  port: number;
  /** Where a paired device opens remote control, while it listens. */
  url?: string;
  addresses: RemoteAddress[];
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

/** What a remote client may ask, and the input each takes. Nothing else is accepted. */
export const remoteInputs = {
  hello: z.object({}).strict(),
  conversations: z.object({ scopeId: z.uuid() }).strict(),
  conversation: z.object({ scopeId: z.uuid(), conversationId: z.uuid() }).strict(),
  send: z
    .object({
      scopeId: z.uuid(),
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
  cancel: z.object({ scopeId: z.uuid(), conversationId: z.uuid() }).strict(),
} as const;
export type RemoteOperation = keyof typeof remoteInputs;
export type RemoteInput<O extends RemoteOperation> = z.infer<(typeof remoteInputs)[O]>;
export const remoteOperations = Object.keys(remoteInputs) as RemoteOperation[];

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
}

/** A run under way and the requests it waits on, across the desktop's vaults. */
export interface RemoteActivity {
  runs: { runId: string; scopeId: string; conversationId?: string; agent?: AgentId }[];
  requests: {
    requestId: string;
    runId: string;
    scopeId: string;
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

export interface RemoteResults {
  hello: RemoteHello;
  conversations: { rows: ConversationSummary[] };
  conversation: RemoteConversation;
  send: { conversationId: string; queued: boolean };
  respond: Record<string, never>;
  cancel: Record<string, never>;
}

export type RemoteReply<O extends RemoteOperation = RemoteOperation> =
  { ok: true; result: RemoteResults[O] } | { ok: false; error: { code: string; message: string } };

/** What the event stream carries. */
export type RemoteEvent =
  | { type: 'ready'; activity: RemoteActivity }
  | { type: 'agent'; event: AgentEvent }
  | { type: 'ping' }
  /** The person revoked this device or turned remote control off; the stream ends. */
  | { type: 'closed'; reason: 'revoked' | 'off' };

/** An event as a remote client receives it: a tool's details kept short. */
export function remoteEventOf(event: AgentEvent, textLimit = Infinity): AgentEvent {
  const shown: AgentEvent = { ...event };
  if (shown.details && shown.details.length > remoteDetailsLimit)
    shown.details = shown.details.slice(0, remoteDetailsLimit);
  if (shown.text.length > textLimit) shown.text = shown.text.slice(0, textLimit);
  return shown;
}

/** How an address is written in a URL: an IPv6 address in brackets. */
export function remoteUrlHost(address: string, port: number) {
  return `${address.includes(':') ? `[${address}]` : address}:${port}`;
}

/** Whether an IPv4 address is in a private range, Tailscale's range or loopback. */
export function remoteAddressKind(address: string, family: 4 | 6): RemoteAddress['kind'] {
  if (family === 6) {
    if (address === '::1') return 'loopback';
    if (/^fd7a:115c:a1e0:/i.test(address)) return 'tailscale';
    return /^f[cd]/i.test(address) ? 'private' : 'other';
  }
  const [a, b] = address.split('.').map(Number);
  if (a === 127) return 'loopback';
  if (a === 100 && b >= 64 && b <= 127) return 'tailscale';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
  return 'other';
}
