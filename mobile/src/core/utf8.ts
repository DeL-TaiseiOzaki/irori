/*
 * A UTF-8 TextDecoder as the Encoding Standard defines it, for a runtime whose own
 * decoder ignores `fatal`. The protocol's envelopes rely on a malformed byte
 * failing the decode instead of turning into U+FFFD.
 */

export interface DecoderOptions {
  fatal?: boolean;
  ignoreBOM?: boolean;
}

const labels = new Set([
  'utf-8',
  'utf8',
  'unicode-1-1-utf-8',
  'unicode11utf8',
  'unicode20utf8',
  'x-unicode20utf8',
]);

export class Utf8Decoder {
  readonly encoding = 'utf-8';
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;
  private needed = 0;
  private seen = 0;
  private point = 0;
  private lower = 0x80;
  private upper = 0xbf;
  /** Whether output has begun since the last flush, so a BOM can only lead. */
  private begun = false;

  constructor(label = 'utf-8', options: DecoderOptions = {}) {
    if (!labels.has(String(label).trim().toLowerCase()))
      throw new RangeError(`The encoding label provided ('${label}') is invalid.`);
    this.fatal = !!options.fatal;
    this.ignoreBOM = !!options.ignoreBOM;
  }

  private reset() {
    this.needed = this.seen = this.point = 0;
    this.lower = 0x80;
    this.upper = 0xbf;
    this.begun = false;
  }

  decode(input?: ArrayBuffer | ArrayBufferView, options: { stream?: boolean } = {}): string {
    const bytes =
      input === undefined
        ? new Uint8Array(0)
        : input instanceof ArrayBuffer
          ? new Uint8Array(input)
          : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    const units: number[] = [];
    const push = (point: number) => {
      if (!this.begun) {
        this.begun = true;
        if (point === 0xfeff && !this.ignoreBOM) return;
      }
      if (point > 0xffff) {
        point -= 0x10000;
        units.push(0xd800 + (point >> 10), 0xdc00 + (point & 0x3ff));
      } else units.push(point);
    };
    const fail = () => {
      if (this.fatal) {
        this.reset();
        throw new TypeError('The encoded data was not valid.');
      }
      push(0xfffd);
    };
    for (let index = 0; index < bytes.length; index++) {
      const byte = bytes[index];
      if (this.needed === 0) {
        if (byte <= 0x7f) push(byte);
        else if (byte >= 0xc2 && byte <= 0xdf) {
          this.needed = 1;
          this.point = byte & 0x1f;
        } else if (byte >= 0xe0 && byte <= 0xef) {
          if (byte === 0xe0) this.lower = 0xa0;
          if (byte === 0xed) this.upper = 0x9f;
          this.needed = 2;
          this.point = byte & 0x0f;
        } else if (byte >= 0xf0 && byte <= 0xf4) {
          if (byte === 0xf0) this.lower = 0x90;
          if (byte === 0xf4) this.upper = 0x8f;
          this.needed = 3;
          this.point = byte & 0x07;
        } else fail();
        continue;
      }
      if (byte < this.lower || byte > this.upper) {
        // The sequence ends early; the byte starts over on its own.
        this.needed = this.seen = this.point = 0;
        this.lower = 0x80;
        this.upper = 0xbf;
        fail();
        index--;
        continue;
      }
      this.lower = 0x80;
      this.upper = 0xbf;
      this.point = (this.point << 6) | (byte & 0x3f);
      if (++this.seen === this.needed) {
        const point = this.point;
        this.needed = this.seen = this.point = 0;
        push(point);
      }
    }
    if (!options.stream) {
      const unfinished = this.needed !== 0;
      this.needed = this.seen = this.point = 0;
      this.lower = 0x80;
      this.upper = 0xbf;
      if (unfinished) fail();
      this.begun = false;
    }
    let text = '';
    for (let at = 0; at < units.length; at += 8192)
      text += String.fromCharCode(...units.slice(at, at + 8192));
    return text;
  }
}

/** Whether a TextDecoder refuses malformed input when asked to. */
export function decoderIsFatal(Decoder: typeof TextDecoder | undefined) {
  if (!Decoder) return false;
  try {
    new Decoder('utf-8', { fatal: true }).decode(new Uint8Array([0xc3, 0x28]));
    return false;
  } catch {
    return true;
  }
}
