import { readPairingFragment } from './shared';

/** A pairing link as the desktop's QR code carries it: `http://<address>:<port>/#p=<id>.<secret>`. */
export interface PairingLink {
  /** The desktop's origin, which every later request goes to. */
  base: string;
  /** Address and port, as the person sees them. */
  host: string;
  pairing: { pairingId: string; secret: Uint8Array };
}

const pattern =
  /^(https?):\/\/(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)(?::(\d{1,5}))?\/?(#.*)$/;

/** The pairing a scanned or pasted text carries; undefined for anything else. */
export function readPairingLink(text: string): PairingLink | undefined {
  const found = pattern.exec(text.trim());
  if (!found) return undefined;
  const [, scheme, address, port, fragment] = found;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return undefined;
  const pairing = readPairingFragment(fragment);
  if (!pairing) return undefined;
  const host = `${address.toLowerCase()}${port === undefined ? '' : `:${port}`}`;
  return { base: `${scheme}://${host}`, host, pairing };
}
