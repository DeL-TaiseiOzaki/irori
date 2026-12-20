import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

/**
 * The sealing every remote control message goes through (ADR 092). The phone and
 * the desktop share a key from pairing; each message is XChaCha20-Poly1305 with a
 * random 24-byte nonce and associated data naming what the message is, so a
 * sealed message cannot be read by the relay that carries it (ADR 096), changed,
 * or replayed as another kind of message. Pure JavaScript, so React Native's
 * engine, which has no WebCrypto (`crypto.subtle`), runs it too. Imported by the
 * desktop, the phone's page and the app, so it uses neither Node nor DOM APIs.
 */
export const remoteProtocol = 1;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const nonceLength = 24;
export const remoteKeyLength = 32;

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const lookup = new Map([...alphabet].map((char, index) => [char, index]));

/** Base64url without padding, as the URL fragment and the JSON bodies carry bytes. */
export function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let at = 0; at < bytes.length; at += 3) {
    const a = bytes[at],
      b = bytes[at + 1],
      c = bytes[at + 2];
    out += alphabet[a >> 2] + alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) out += alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) out += alphabet[c & 63];
  }
  return out;
}

/** The bytes of a base64url text; undefined when it is not one. */
export function fromBase64Url(text: string): Uint8Array | undefined {
  if (text.length % 4 === 1) return undefined;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let bits = 0,
    value = 0,
    at = 0;
  for (const char of text) {
    const digit = lookup.get(char);
    if (digit === undefined) return undefined;
    value = (value << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (value >> bits) & 255;
    }
  }
  // Leftover bits of the last character must be zero, so every text has one meaning.
  if (value & ((1 << bits) - 1)) return undefined;
  return out;
}

/**
 * A key for one purpose from a shared secret: pairing, the phone's calls, the desktop's
 * answers, and the token that lets the phone into the desktop's room on the relay.
 */
export function deriveKey(
  secret: Uint8Array,
  purpose: 'pairing' | 'call' | 'answer' | 'relay',
): Uint8Array {
  return hkdf(
    sha256,
    secret,
    encoder.encode('irori remote control'),
    encoder.encode(`irori-remote/${remoteProtocol} ${purpose}`),
    remoteKeyLength,
  );
}

/** What a sealed message is, bound into its authentication tag. */
export const remoteLabels = {
  pair: (pairingId: string) => `irori-remote/${remoteProtocol} pair ${pairingId}`,
  paired: (pairingId: string) => `irori-remote/${remoteProtocol} paired ${pairingId}`,
  call: (deviceId: string) => `irori-remote/${remoteProtocol} call ${deviceId}`,
  reply: (deviceId: string, requestId: string) =>
    `irori-remote/${remoteProtocol} reply ${deviceId} ${requestId}`,
  event: (deviceId: string, streamId: string, seq: number) =>
    `irori-remote/${remoteProtocol} event ${deviceId} ${streamId} ${seq}`,
};

/** Seals a text under `key`, bound to `label`; base64url of nonce and ciphertext. */
export function seal(key: Uint8Array, text: string, label: string): string {
  const nonce = randomBytes(nonceLength);
  const sealed = xchacha20poly1305(key, nonce, encoder.encode(label)).encrypt(encoder.encode(text));
  const out = new Uint8Array(nonce.length + sealed.length);
  out.set(nonce);
  out.set(sealed, nonce.length);
  return toBase64Url(out);
}

/** The text sealed under `key` for `label`; undefined when it was not, or was changed. */
export function open(key: Uint8Array, sealed: string, label: string): string | undefined {
  const bytes = fromBase64Url(sealed);
  if (!bytes || bytes.length < nonceLength + 16) return undefined;
  try {
    const text = xchacha20poly1305(
      key,
      bytes.subarray(0, nonceLength),
      encoder.encode(label),
    ).decrypt(bytes.subarray(nonceLength));
    return decoder.decode(text);
  } catch {
    return undefined;
  }
}

/**
 * The token a client shows the relay to enter the desktop's room (ADR 096): derived from the
 * pairing secret or the device key, so the relay, which keeps only its hash, learns neither.
 */
export function relayToken(secret: Uint8Array): string {
  return toBase64Url(deriveKey(secret, 'relay'));
}
/** What the desktop tells the relay to expect: SHA-256 of the token's text, base64url. */
export function relayTokenHash(token: string): string {
  return toBase64Url(sha256(encoder.encode(token)));
}

/**
 * The relay's address as a link carries it: `wss://` and a host, or `ws://` to this computer
 * for development. Anything else is refused, so a link cannot send a client in the clear.
 */
export function readRelayOrigin(text: string): string | undefined {
  const found =
    /^(?:wss:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|ws:\/\/(?:localhost|127\.0\.0\.1|\[::1\]))(?::(\d{1,5}))?$/.exec(
      text,
    );
  if (!found) return undefined;
  if (found[1] !== undefined && (Number(found[1]) < 1 || Number(found[1]) > 65535))
    return undefined;
  return text.toLowerCase();
}

/** A desktop's room on the relay: a random 16-byte id, base64url. */
export const relayRoomPattern = /^[A-Za-z0-9_-]{22}$/;
/** Where a phone or page connects to reach a desktop. */
export function relayDeviceUrl(relay: string, hostId: string) {
  return `${relay}/v1/device/${hostId}`;
}
/** Where the desktop connects to wait for its phones. */
export function relayHostUrl(relay: string, hostId: string) {
  return `${relay}/v1/host/${hostId}`;
}

export interface PairingCode {
  /** The relay's origin, `wss://…`. */
  relay: string;
  /** The desktop's room on it. */
  hostId: string;
  pairingId: string;
  secret: Uint8Array;
}

/**
 * A pairing link's fragment: `#r=<relay>&h=<room>&p=<pairing id>.<secret>`. A fragment never
 * reaches a server, so the page that opens the link does not learn the secret either.
 */
export function pairingFragment(code: PairingCode) {
  return `#r=${encodeURIComponent(code.relay)}&h=${code.hostId}&p=${code.pairingId}.${toBase64Url(code.secret)}`;
}
export function readPairingFragment(hash: string): PairingCode | undefined {
  const found =
    /^#r=([^&#]{1,300})&h=([A-Za-z0-9_-]{22})&p=([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{43})$/.exec(
      hash,
    );
  if (!found) return undefined;
  let relay: string | undefined;
  try {
    relay = readRelayOrigin(decodeURIComponent(found[1]));
  } catch {
    return undefined;
  }
  const secret = fromBase64Url(found[4]);
  return relay && secret?.length === remoteKeyLength
    ? { relay, hostId: found[2], pairingId: found[3], secret }
    : undefined;
}

/** A random UUID (version 4), made here because React Native's engine has no `crypto.randomUUID`. */
export function randomId(): string {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
