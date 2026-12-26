import type { WebContents } from 'electron';

/**
 * Lets a key through to a drawn page only when the window said the person put the keyboard
 * there (ADR 108). The window takes the keyboard back from a page that took it unasked, but it
 * hears of that a moment late, later still while it is busy, and of some grabs not at all.
 * Here each key is looked at before it goes anywhere, and one bound for a page the window did
 * not name goes nowhere. What the host knows by itself only takes the keyboard from the pages:
 * a mouse button went down somewhere, or a key went to the window. Which page a press is on,
 * and where Tab leads, the window tells.
 *
 * A page takes the keyboard only when it has dealt with the press, and one at work is late:
 * what the person writes meanwhile would go to where they wrote before. So after a press bound
 * for a frame inside the window, the keys wait for the page the window names, a moment at most.
 */
/** How long the keys wait for a page the person pressed that has not taken the keyboard yet. */
export const pageWait = 1500;

export class PageTyping {
  /** The page the keys go to, by its preview's token; none while they go to the window. */
  private typing: string | undefined;
  /** The last press the window was told of, by the time told with it. */
  private told = 0;
  /**
   * Until when the keys wait: the last press was bound for a frame inside the window, and the
   * page it is on has not taken the keyboard yet, being busy with the press.
   */
  private waiting: number | undefined;
  /**
   * Letters held back for the window to have again when the keyboard is back in it. Those
   * bound for a page after all, the window writes there itself.
   */
  readonly letters: string[] = [];
  /** Letters written while the keys waited, for where the keyboard goes. */
  readonly held: string[] = [];

  /** The page the keys go to now, if they go to one. */
  get page() {
    return this.typing;
  }
  /**
   * A mouse button went down: the keyboard is where it landed, which the window says next.
   * `told` when the window is told of this press, by the time told with it; `inside` when the
   * press is bound for a frame inside the window, which takes the keyboard when it has the press.
   */
  pressed(told?: number, inside = false) {
    this.typing = undefined;
    this.waiting = told !== undefined && inside ? told + pageWait : undefined;
    if (told !== undefined) this.told = told;
  }
  /**
   * The window's account: the page the person put the keyboard in, or none. `heard` is the
   * last press it had heard of then: an account from before the last press says nothing of
   * where that press took the keyboard, and the window's next one will. `waits` unless the
   * page has had the press and left the keyboard where it was.
   */
  said(page: string | undefined, heard: number, waits = true) {
    if (heard < this.told) return;
    this.typing = page;
    if (page) this.letters.length = 0;
    if (!page || !waits) this.waiting = undefined;
  }
  /**
   * What becomes of a key going down, bound for `page` (none: the window): it goes through,
   * it is held for the page the person pressed, or it goes nowhere. `command` for one that
   * writes nothing, a shortcut of the window's.
   */
  down(page: string | undefined, now: number, command = false): 'through' | 'held' | 'refused' {
    if (page) return page === this.typing ? 'through' : 'refused';
    if (!command && this.waiting !== undefined && now < this.waiting) return 'held';
    // A key that reaches the window: the person writes there.
    this.waiting = undefined;
    this.typing = undefined;
    return 'through';
  }
  /** Whether a key coming up goes there: not to a page that never had it down. */
  up(page: string | undefined) {
    return !page || page === this.typing;
  }
  /** A key was held: a letter is kept, and the key that takes one back takes it back. */
  hold(key: string, text: string | null) {
    if (text) this.held.push(text);
    else if (key === 'Backspace') this.held.pop();
  }
  /**
   * Where the held letters go, with the keyboard in `page` now (none: the window): to the
   * page the person pressed once it has the keyboard, to the window when the wait is over, and
   * nowhere yet while it lasts.
   */
  settle(page: string | undefined, now: number): 'page' | 'window' | undefined {
    if (page && page === this.typing) {
      this.waiting = undefined;
      return 'page';
    }
    if (this.waiting !== undefined && now < this.waiting) return undefined;
    this.waiting = undefined;
    return 'window';
  }
}

const previewScheme = 'irori-preview:';

/**
 * The drawn page the keyboard is in, by its preview's token; `undefined` when it is in the
 * window itself, `null` when nothing tells.
 */
export function pageWithKeys(contents: WebContents) {
  const focused = contents.focusedFrame;
  if (!focused) return null;
  const top = contents.mainFrame;
  // A frame inside a page is that page's.
  let frame = focused;
  while (frame.parent && frame.parent.frameTreeNodeId !== top.frameTreeNodeId) frame = frame.parent;
  if (!frame.parent) return undefined;
  try {
    const address = new URL(frame.url);
    return address.protocol === previewScheme ? address.hostname : undefined;
  } catch {
    return undefined;
  }
}

/** How long a page is given to take a turn of its own thread. */
const turnWithin = 10_000;
/**
 * Whether the drawn page a preview's token names takes a turn of its own thread from here on:
 * given nothing to run, it answers once it has run that. A page that tells the window nothing
 * itself (one written as XML has none of irori's script) shows so that it is not kept busy,
 * and has heard what the window said before this. False for one busy past the limit, or gone.
 */
export async function pageTurn(contents: WebContents, token: string) {
  for (const frame of contents.mainFrame.frames) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (frame.isDestroyed()) continue;
      const address = new URL(frame.url);
      if (address.protocol !== previewScheme || address.hostname !== token) continue;
      return await Promise.race([
        frame.executeJavaScript('0').then(() => true),
        new Promise<boolean>((done) => (timer = setTimeout(() => done(false), turnWithin))),
      ]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  return false;
}

/**
 * Whether a key writes one plain letter, which can be written again elsewhere as it was:
 * not one a writing aid still works on, nor a command.
 */
export function letter(key: {
  key: string;
  isComposing: boolean;
  control: boolean;
  alt: boolean;
  meta: boolean;
}) {
  return (
    key.key.length === 1 &&
    key.key >= ' ' &&
    key.key <= '~' &&
    !key.isComposing &&
    !key.control &&
    !key.alt &&
    !key.meta
  );
}
