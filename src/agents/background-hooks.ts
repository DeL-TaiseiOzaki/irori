import type { StartRun } from '../domain/types';
import type { HookEvent, SchemaHookRunner } from './schema-hooks';

/** What a background hook said for the agent. `wake`: to be heard at once (`asyncRewake`, exit 2). */
export interface HookWords {
  event: HookEvent;
  words: string;
  wake: boolean;
}

/** What one request gives of them at most, in characters, unless a single one is longer; the rest waits. */
const requestLimit = 24_000;

/**
 * A conversation's background hooks (ADR 058): those still running, which the run they
 * began in does not wait for, and what they said that the agent has yet to hear. Each
 * goes once, with the next request, whichever of the conversation's runs the hook began
 * in. Kept in memory, as Claude Code keeps it with its session.
 */
export class BackgroundHooks {
  private runners = new Set<SchemaHookRunner>();
  /** A turn for what they said is being started. */
  starting = false;
  /** Whether the windows were told last that one runs. */
  told = false;
  constructor(
    /** What the conversation last ran with: its CLI, model and access, for the turn a hook starts. */
    public input: StartRun,
  ) {}
  /** Follows the hooks of one more run; those before it that have ended are let go. */
  add(runner: SchemaHookRunner) {
    for (const earlier of this.runners) if (!earlier.running) this.runners.delete(earlier);
    this.runners.add(runner);
  }
  /** Whether a hook still runs in the background. */
  get running() {
    return [...this.runners].some((runner) => runner.running);
  }
  /** Stops those still running; what was said waits for a request, and starts no turn. */
  async stop() {
    this.rest();
    await Promise.all([...this.runners].map((runner) => runner.stopBackground()));
  }
  /** What was said starts no turn: it goes with the next request, whoever makes it. */
  rest() {
    this.said = this.said.map((item) => ({ ...item, wake: false }));
  }
  private said: HookWords[] = [];
  /** What SessionStart hooks said before: every run starts them, and the same words are heard once. */
  private starts = new Set<string>();
  say(item: HookWords) {
    if (item.event === 'SessionStart' && !item.wake) {
      if (this.starts.has(item.words)) return;
      this.starts.add(item.words);
    }
    this.said.push(item);
  }
  /** The session is new, or compacted: what SessionStart hooks say is heard again. */
  forgetStarts() {
    this.starts.clear();
  }
  /** Whether a hook asked to be heard at once. */
  get waking() {
    return this.said.some((item) => item.wake);
  }
  /** Takes what the next request gives: what asked to be heard at once first, each in its order. */
  take() {
    const taken: HookWords[] = [];
    let length = 0;
    for (const item of [
      ...this.said.filter((item) => item.wake),
      ...this.said.filter((item) => !item.wake),
    ]) {
      length += item.words.length;
      if (taken.length && length > requestLimit) break;
      taken.push(item);
    }
    this.said = this.said.filter((item) => !taken.includes(item));
    return taken;
  }
  /** Puts back what a request could not give: it goes with the next one, and starts none itself. */
  putBack(items: HookWords[], wake = false) {
    this.said.unshift(...items.map((item) => ({ ...item, wake: wake && item.wake })));
  }
}
