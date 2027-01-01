import type { HookEvent } from './schema-hooks';

/** What a background hook said for the agent. `wake`: to be heard at once (`asyncRewake`, exit 2). */
export interface HookWords {
  event: HookEvent;
  words: string;
  wake: boolean;
}

/** What one request gives of them at most, in characters, unless a single one is longer; the rest waits. */
const requestLimit = 24_000;

/**
 * What a conversation's background hooks said that its agent has yet to hear (ADR 058):
 * each goes once, with the next request, whichever of the conversation's runs the hook
 * began in. Kept in memory, as Claude Code keeps it with its session.
 */
export class BackgroundHooks {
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
  /** Puts back what a request could not give: it goes with the next one. */
  putBack(items: HookWords[]) {
    this.said.unshift(...items.map((item) => ({ ...item, wake: false })));
  }
}
