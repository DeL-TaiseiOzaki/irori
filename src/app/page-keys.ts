/**
 * Keeps the keyboard from a drawn page the person is not using (ADR 105). Without a press in
 * it, the window's `BlockingFocusWithoutUserActivation` lets no page take the focus. The
 * browser counts a press for five seconds, also after the person went on to write elsewhere:
 * a page that takes the focus back then loses it, and one that goes on is stopped.
 */
const pressHeld = 5000;
const grabLimit = 3;
/** How long the word of a press may take from the page to the window. */
const pressTold = 100;

interface Page {
  stop: () => void;
  /** Whether irori's script is in it, which tells of a press; one written as XML has none. */
  tells: boolean;
  pressed: number;
  grabs: number;
}
const pages = new Map<HTMLIFrameElement, Page>();
/** Until when a press made in some page before the person left it still counts. */
let until = 0;
/** What had the keyboard in the window before a page has it. */
let writing: HTMLElement | undefined;
let inPage = false;
let tabbed = -Infinity;

function leave(event: Event) {
  // A press on a page just drawn may still come to the window, on its frame.
  const page = event.type === 'pointerdown' && pages.get(event.target as HTMLIFrameElement);
  if (page) {
    page.pressed = performance.now();
    return;
  }
  if (inPage) until = performance.now() + pressHeld;
  inPage = false;
  if (event.type === 'focusin') writing = event.target as HTMLElement;
}
/** The window loses the focus, to a page when that is what is active in it now. */
function enter() {
  const frame = document.activeElement as HTMLIFrameElement | null;
  const page = frame && pages.get(frame);
  if (!page) return;
  inPage = true;
  const now = performance.now();
  if (now > until) page.grabs = 0;
  // The person comes to it by Tab, or by a press, of which irori's script in it tells.
  if (now > until || now - tabbed < 200 || now - page.pressed < pressTold) return;
  const hovered = frame.matches(':hover');
  const grabbed = () => {
    if (document.activeElement !== frame || performance.now() - page.pressed < pressTold * 2)
      return;
    until = performance.now() + pressHeld;
    // Letters went to it while its press was waited for: it is stopped the sooner.
    page.grabs += hovered ? 2 : 1;
    if (page.grabs >= grabLimit) page.stop();
    frame.blur();
    window.focus();
    writing?.focus({ preventScroll: true });
  };
  // Without the pointer on it there was no press; and not before the browser is through with
  // giving the focus away, or the keys still go to the page.
  if (!hovered) setTimeout(grabbed);
  else if (page.tells) setTimeout(grabbed, pressTold);
}
const key = (event: KeyboardEvent) => {
  if (event.key === 'Tab') tabbed = performance.now();
};

/** Watches a page's frame; `stop` takes it away. */
export function watchPage(frame: HTMLIFrameElement, tells: boolean, stop: () => void) {
  if (!pages.size) {
    window.addEventListener('blur', enter);
    window.addEventListener('focusin', leave, true);
    window.addEventListener('pointerdown', leave, true);
    window.addEventListener('keydown', key, true);
  }
  const page: Page = { stop, tells, pressed: -Infinity, grabs: 0 };
  pages.set(frame, page);
  return {
    /** The person pressed in it. */
    pressed: () => (page.pressed = performance.now()),
    leave: () => {
      pages.delete(frame);
      if (pages.size) return;
      window.removeEventListener('blur', enter);
      window.removeEventListener('focusin', leave, true);
      window.removeEventListener('pointerdown', leave, true);
      window.removeEventListener('keydown', key, true);
    },
  };
}
