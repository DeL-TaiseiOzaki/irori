/**
 * Keeps the keyboard from a drawn page the person is not using (ADR 105). Without a press in
 * it, the window's `BlockingFocusWithoutUserActivation` lets no page take the focus. The
 * browser counts a press for five seconds, also after the person went on to write elsewhere:
 * a page that takes the focus back then loses it at once, and one that goes on is stopped.
 */
const pressHeld = 5000;
const grabLimit = 3;

interface Page {
  stop: () => void;
  /** Until when a press the person made before they left still counts. */
  until: number;
  grabs: number;
}
const pages = new Map<HTMLIFrameElement, Page>();
/** The page with the keyboard, and what had it in the window since. */
let using: Page | undefined;
let writing: HTMLElement | undefined;
let tabbed = 0;

function leave(event: Event) {
  if (using) using.until = performance.now() + pressHeld;
  using = undefined;
  if (event.type === 'focusin') writing = event.target as HTMLElement;
}
/** The window loses the focus, to a page when that is what is active in it now. */
function enter() {
  const frame = document.activeElement as HTMLIFrameElement | null;
  const page = frame && pages.get(frame);
  if (!page) return;
  const now = performance.now();
  if (now > page.until) page.grabs = 0;
  // The person comes back to it by a press, which has the pointer on it, or by Tab.
  if (now > page.until || frame.matches(':hover') || now - tabbed < 200) {
    using = page;
    writing = undefined;
    return;
  }
  page.until = now + pressHeld;
  if (++page.grabs >= grabLimit) page.stop();
  // Once the browser is through with giving it away, or the keys still go to the page.
  setTimeout(() => {
    if (document.activeElement === frame) frame.blur();
    window.focus();
    writing?.focus({ preventScroll: true });
  });
}
const key = (event: KeyboardEvent) => {
  if (event.key === 'Tab') tabbed = performance.now();
};

/** Watches a page's frame; `stop` takes it away. */
export function watchPage(frame: HTMLIFrameElement, stop: () => void) {
  if (!pages.size) {
    window.addEventListener('blur', enter);
    window.addEventListener('focusin', leave, true);
    window.addEventListener('pointerdown', leave, true);
    window.addEventListener('keydown', key, true);
  }
  pages.set(frame, { stop, until: 0, grabs: 0 });
  return () => {
    if (using === pages.get(frame)) using = undefined;
    pages.delete(frame);
    if (pages.size) return;
    window.removeEventListener('blur', enter);
    window.removeEventListener('focusin', leave, true);
    window.removeEventListener('pointerdown', leave, true);
    window.removeEventListener('keydown', key, true);
  };
}
