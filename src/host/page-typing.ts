import type { WebContents } from 'electron';

/**
 * Lets a key through to a drawn page only when the person brought the keyboard there
 * (ADR 108). The window takes the keyboard back from a page that took it unasked, but it hears
 * of that a moment late, and later still while it is busy with what the person writes: a key
 * pressed in that moment would be the page's. Here each key is looked at before it goes
 * anywhere. One bound for a page goes through when the last one went to the same page, when
 * the person pressed a mouse button or Tab just before it, or when the window said the page
 * has the keyboard by its own account (a finger, irori's own doing).
 */
export class PageTyping {
  /** The page the keys go to, by its preview's token; none while they go to the window. */
  private typing: string | undefined;
  /** Whether the person just did something that may take the keyboard elsewhere. */
  private moved = false;
  /** The last press the window was told of, by the time told with it. */
  private told = 0;

  /** The page the keys go to now, if they go to one. */
  get page() {
    return this.typing;
  }
  /**
   * A mouse button went down: where it was pressed may have the keyboard. `told` when the
   * window is told of this press, by the time told with it.
   */
  pressed(told?: number) {
    this.moved = true;
    if (told !== undefined) this.told = told;
  }
  /**
   * The window's account: the page that has the keyboard as the person gave it, or none.
   * `heard` is the last press it had heard of then: an account from before the last press
   * says nothing of where that press took the keyboard, and the window's next one will.
   */
  said(page: string | undefined, heard: number) {
    if (heard < this.told) return;
    this.typing = page;
    this.moved = false;
  }
  /** Whether a key going down, bound for `page` (none: the window), goes through. */
  down(page: string | undefined, tab: boolean) {
    if (!page) {
      this.typing = undefined;
      this.moved = false;
    } else if (page !== this.typing) {
      if (!this.moved) return false;
      this.typing = page;
    }
    // Tab takes the keyboard on, into a page or out of one; any other key ends what a press
    // or Tab allowed, so that it allows one move and no later one.
    this.moved = tab;
    return true;
  }
  /** Whether a key coming up goes there: not to a page that never had it down. */
  up(page: string | undefined) {
    return !page || page === this.typing;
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
