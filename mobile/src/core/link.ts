import { readPairingFragment, relayDeviceUrl, type PairingCode } from './shared';

/**
 * A pairing link as the desktop's QR code carries it: the page's address, then
 * `#r=<relay>&h=<room>&p=<id>.<secret>` (ADR 096). The app needs only the fragment:
 * it goes to the relay itself, not to the page.
 */
export interface PairingLink {
  /** The desktop's room on the relay, which every later call goes to. */
  base: string;
  pairing: PairingCode;
}

const pattern = /^https?:\/\/[^\s#]+(#\S*)$/;

/** The pairing a scanned or pasted text carries; undefined for anything else. */
export function readPairingLink(text: string): PairingLink | undefined {
  const found = pattern.exec(text.trim());
  const pairing = found ? readPairingFragment(found[1]) : undefined;
  if (!pairing) return undefined;
  return { base: relayDeviceUrl(pairing.relay, pairing.hostId), pairing };
}
