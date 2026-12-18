import { getRandomValues } from 'expo-crypto';
import { decoderIsFatal, Utf8Decoder } from './core/utf8';

/*
 * What the shared protocol code expects of its runtime and Hermes may lack:
 * `crypto.getRandomValues` for nonces, and a TextDecoder that refuses malformed
 * UTF-8. It runs before anything else the app loads (see index.ts).
 */

const scope = globalThis as { crypto?: Partial<Crypto>; TextDecoder?: typeof TextDecoder };

if (typeof scope.crypto?.getRandomValues !== 'function') {
  const random = <T extends ArrayBufferView | null>(array: T): T => {
    if (array) getRandomValues(array as unknown as Uint8Array);
    return array;
  };
  scope.crypto = Object.assign(scope.crypto ?? {}, { getRandomValues: random }) as Crypto;
}

if (!decoderIsFatal(scope.TextDecoder))
  scope.TextDecoder = Utf8Decoder as unknown as typeof TextDecoder;
