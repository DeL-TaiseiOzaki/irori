import {
  deriveKey,
  fromBase64Url,
  open,
  randomId,
  remoteLabels,
  remoteProtocol,
  seal,
} from '../domain/remote-envelope';
import type {
  RemoteEvent,
  RemoteInput,
  RemoteOperation,
  RemotePaired,
  RemoteReply,
  RemoteResults,
} from '../domain/remote-control';

/*
 * The client side of remote control's protocol (ADR 092), used by the phone's
 * page and by the tests. It imports no zod and no Node: the page bundles it.
 */

export interface RemoteCredential {
  deviceId: string;
  /** The device's key, base64url; it never leaves the device again. */
  key: string;
  /** The desktop's name when it paired. */
  desktop: string;
}

/** A failure the desktop explained, or one of the connection. */
export class RemoteCallError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RemoteCallError';
  }
}

type Fetch = typeof fetch;

async function failure(response: Response): Promise<RemoteCallError> {
  const body = (await response.json().catch(() => undefined)) as
    { error?: { code?: string; message?: string } } | undefined;
  return new RemoteCallError(
    body?.error?.code ?? `HTTP_${response.status}`,
    body?.error?.message ?? `The desktop answered ${response.status}.`,
  );
}

/** Pairs this device with the code of a QR code: the desktop gives it its own id and key. */
export async function pairDevice(
  base: string,
  pairing: { pairingId: string; secret: Uint8Array },
  name: string,
  fetchImpl: Fetch = fetch,
): Promise<RemoteCredential> {
  const key = deriveKey(pairing.secret, 'pairing');
  const response = await fetchImpl(`${base}/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      v: remoteProtocol,
      pairing: pairing.pairingId,
      sealed: seal(key, JSON.stringify({ name }), remoteLabels.pair(pairing.pairingId)),
    }),
  });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { sealed?: string };
  const text = body.sealed && open(key, body.sealed, remoteLabels.paired(pairing.pairingId));
  if (!text) throw new RemoteCallError('UNREADABLE', 'The desktop’s answer could not be read.');
  const paired = JSON.parse(text) as RemotePaired;
  return { deviceId: paired.deviceId, key: paired.key, desktop: paired.desktop };
}

/** Calls a paired desktop: each call and its reply sealed with this device's keys. */
export class RemoteClient {
  private readonly keys: { call: Uint8Array; answer: Uint8Array };
  private readonly fetch: Fetch;
  private readonly now: () => number;
  constructor(
    private readonly base: string,
    readonly credential: RemoteCredential,
    options: { fetch?: Fetch; now?: () => number } = {},
  ) {
    const secret = fromBase64Url(credential.key);
    if (!secret) throw new RemoteCallError('UNPAIRED', 'The saved pairing is damaged.');
    this.keys = { call: deriveKey(secret, 'call'), answer: deriveKey(secret, 'answer') };
    this.fetch = options.fetch ?? ((...args) => fetch(...args));
    this.now = options.now ?? Date.now;
  }

  /** The sealed body of a call; `id` names it, so sending it again gets the same reply. */
  sealCall(op: string, input: unknown, id = randomId()) {
    return {
      id,
      body: JSON.stringify({
        v: remoteProtocol,
        sealed: seal(
          this.keys.call,
          JSON.stringify({ id, at: this.now(), op, input }),
          remoteLabels.call(this.credential.deviceId),
        ),
      }),
    };
  }

  private post(path: string, body: string, signal?: AbortSignal) {
    return this.fetch(`${this.base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-irori-device': this.credential.deviceId,
      },
      body,
      signal,
    });
  }

  /** Sends a sealed call as it is, and opens the reply. */
  async send<O extends RemoteOperation>(
    call: { id: string; body: string },
    signal?: AbortSignal,
  ): Promise<RemoteResults[O]> {
    const response = await this.post('/v1/call', call.body, signal);
    if (!response.ok) throw await failure(response);
    const body = (await response.json()) as { sealed?: string };
    const text =
      body.sealed &&
      open(this.keys.answer, body.sealed, remoteLabels.reply(this.credential.deviceId, call.id));
    if (!text) throw new RemoteCallError('UNREADABLE', 'The desktop’s answer could not be read.');
    const reply = JSON.parse(text) as RemoteReply<O>;
    if (!reply.ok) throw new RemoteCallError(reply.error.code, reply.error.message);
    return reply.result;
  }

  call<O extends RemoteOperation>(
    op: O,
    input: RemoteInput<O>,
    signal?: AbortSignal,
  ): Promise<RemoteResults[O]> {
    return this.send<O>(this.sealCall(op, input), signal);
  }

  /**
   * Follows the desktop's events until the stream ends or `signal` aborts. Each
   * line is sealed for its place in this stream, so a line dropped, repeated or
   * moved ends the stream rather than being shown.
   */
  async events(onEvent: (event: RemoteEvent) => void, signal?: AbortSignal): Promise<void> {
    const call = this.sealCall('events', {});
    const response = await this.post('/v1/events', call.body, signal);
    if (!response.ok) throw await failure(response);
    if (!response.body)
      throw new RemoteCallError('UNSUPPORTED', 'This browser cannot follow events.');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let expected = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += value;
        for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
          const line = buffer.slice(0, at);
          buffer = buffer.slice(at + 1);
          if (!line.trim()) continue;
          const frame = JSON.parse(line) as { seq?: number; sealed?: string };
          const text =
            frame.seq === expected &&
            frame.sealed &&
            open(
              this.keys.answer,
              frame.sealed,
              remoteLabels.event(this.credential.deviceId, call.id, expected),
            );
          if (!text) throw new RemoteCallError('UNREADABLE', 'An event could not be read.');
          expected++;
          onEvent(JSON.parse(text) as RemoteEvent);
        }
      }
    } finally {
      void reader.cancel().catch(() => {});
    }
  }
}
