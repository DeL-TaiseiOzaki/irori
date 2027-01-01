import type { ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { t } from '../domain/i18n';

const lineLimit = 8 * 1024 * 1024;
const overLineLimit = () =>
  Error(t('CLI の 1 件の出力が上限（8 MiB）を超えました。', 'Agent protocol record exceeds limit'));

/**
 * Feeds `stdinText` to a one-shot JSONL CLI child process, delivers each JSON
 * object line from stdout to `onRecord` (ignoring non-JSON / non-object lines),
 * bounds individual lines to 8 MiB, and resolves with the exit code.
 */
export function runJsonLineProcess(
  child: ChildProcess,
  stdinText: string,
  onRecord: (record: Record<string, unknown>) => void,
): Promise<number | null> {
  const receive = (line: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return; // Not a protocol record; stdout is meant to hold only records.
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      onRecord(parsed as Record<string, unknown>);
  };
  return new Promise<number | null>((resolve, reject) => {
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    child.stdout!.on('data', (chunk: Buffer) => {
      if (settled) return;
      buffer += decoder.write(chunk);
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) receive(line);
      }
      if (buffer.length > lineLimit) {
        buffer = '';
        fail(overLineLimit());
      }
    });
    child.on('error', fail);
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      const rest = (buffer + decoder.end()).trim();
      if (rest) receive(rest);
      resolve(code);
    });
    child.stdin!.on('error', () => {}); // A process that exits early closes its stdin.
    child.stdin!.end(stdinText);
  });
}

// Bounded JSONL and request lifetimes, as Codex's app server speaks them.
export class JsonLineConnection {
  private next = 0;
  private dead = false;
  private pending = new Map<
    string,
    {
      resolve(value: any): void;
      reject(error: Error): void;
      timer?: NodeJS.Timeout;
    }
  >();
  private cleanup: () => void = () => {};
  constructor(
    private child: ChildProcess,
    incoming: (message: any) => void,
    private failure: (error: Error) => void,
    signal?: AbortSignal,
  ) {
    let buffer = '',
      size = 0;
    const decoder = new StringDecoder('utf8');
    const receive = (chunk: Buffer) => {
      if (this.dead) return;
      for (let offset = 0; offset < chunk.length;) {
        const newline = chunk.indexOf(10, offset);
        const end = newline < 0 ? chunk.length : newline + 1;
        size += end - offset;
        if (size > lineLimit) return this.fail(overLineLimit());
        buffer += decoder.write(chunk.subarray(offset, end));
        offset = end;
        if (newline < 0) continue;
        const line = buffer.trim();
        buffer = '';
        size = 0;
        if (!line) continue;
        try {
          const message = JSON.parse(line);
          if (!message || typeof message !== 'object' || Array.isArray(message)) throw Error();
          incoming(message);
        } catch {
          return this.fail(
            Error(t('CLI の出力を読み取れません。', 'Invalid agent protocol message')),
          );
        }
        if (this.dead) return;
      }
    };
    const abort = () => this.fail(Error(t('実行を停止しました。', 'Agent run cancelled')));
    child.stdout!.on('data', receive);
    child.stderr?.resume();
    child.stdin!.on('error', (error) => this.fail(error));
    child.on('error', (error) => this.fail(error));
    child.on('close', (code) =>
      this.fail(
        Error(t(`CLI のプロセスが終了しました（${code}）。`, `Agent process exited (${code})`)),
      ),
    );
    this.cleanup = () => {
      signal?.removeEventListener('abort', abort);
      child.stdout!.off('data', receive).resume();
      buffer = '';
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  }
  send(message: unknown) {
    if (!this.dead) this.child.stdin!.write(JSON.stringify(message) + '\n');
  }
  /** `timeout: null` waits for the reply until the process ends or the run is cancelled. */
  request(
    message: Record<string, unknown>,
    timeout: number | null = 45000,
    numericId = false,
  ): Promise<any> {
    if (this.dead)
      return Promise.reject(
        Error(t('CLI のプロセスは終了しています。', 'Agent process has stopped')),
      );
    const id = String(++this.next);
    return new Promise((resolve, reject) => {
      const timer =
        timeout === null
          ? undefined
          : setTimeout(() => {
              this.pending.delete(id);
              reject(
                Error(
                  t(
                    `CLI の応答が時間切れになりました: ${message.method ?? message.type}`,
                    `Agent request timed out: ${message.method ?? message.type}`,
                  ),
                ),
              );
            }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ ...message, id: numericId ? Number(id) : id });
    });
  }
  accept(id: unknown, value: unknown, error?: string) {
    if (typeof id !== 'number' && typeof id !== 'string') return;
    const pending = this.pending.get(String(id));
    if (!pending) return;
    this.pending.delete(String(id));
    clearTimeout(pending.timer);
    error === undefined ? pending.resolve(value) : pending.reject(Error(error));
  }
  fail(error: Error) {
    if (this.dead) return;
    this.dead = true;
    this.cleanup();
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.failure(error);
  }
}
