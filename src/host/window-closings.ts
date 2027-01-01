import { SerialQueue } from './serial-queue';

/** What closing needs of a window; a `BrowserWindow` is one. */
interface ClosingWindow {
  close(): void;
  isDestroyed(): boolean;
  once(event: 'closed', listener: () => void): unknown;
}

/**
 * irori's windows close one at a time (ADR 051 D5). `close()` only tells a window to go, so a
 * turn ends once its window is gone from `windows`: of several told to close at once, the last
 * one is known to be the last, and is still there to be asked about what irori runs.
 */
export class WindowClosings<W extends ClosingWindow> {
  private turns = new SerialQueue();
  private agreed = new WeakSet<W>();
  constructor(
    private irori: {
      /** The windows open now; one is taken out as it closes. */
      windows: ReadonlySet<W>;
      /** Whether irori has stopped and its windows are closing with it. */
      ended(): boolean;
      /** Stops what is only this window's, others staying open; false when it is to stay. */
      leave(window: W): Promise<boolean>;
      /** Stops irori and closes what is open, unless the person goes back. */
      end(): Promise<void>;
    },
  ) {}

  /** Whether the window's own close is to go ahead. */
  leaving(window: W) {
    return this.agreed.has(window);
  }

  close(window: W) {
    return this.turns.run(async () => {
      if (this.irori.ended() || window.isDestroyed()) return;
      if (this.irori.windows.size <= 1) return this.irori.end();
      if (!(await this.irori.leave(window)) || window.isDestroyed()) return;
      this.agreed.add(window);
      const gone = new Promise<void>((resolve) => window.once('closed', resolve));
      window.close();
      await gone;
    });
  }

  /** Quitting stops irori as closing its last window would, asking once. */
  quit() {
    return this.turns.run(async () => {
      if (!this.irori.ended()) await this.irori.end();
    });
  }
}
