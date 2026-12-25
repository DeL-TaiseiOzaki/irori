/**
 * Keeps the keyboard from a drawn page the person is not using (ADR 105). Without a press in
 * it, the window's `BlockingFocusWithoutUserActivation` lets no page take the focus. The
 * browser counts a press for five seconds, also after the person went on to write elsewhere:
 * so what is left of a press is ended as they go, and a page that takes the keyboard by one
 * the person did not just make loses it again.
 */
const pressHeld = 5000;
/** How long the word of a press may take from the page to the window. */
const pressTold = 100;
/** A page that takes the keyboard this often in so short a time is stopped. */
const grabLimit = 5;
const grabsWithin = 2000;

interface Page {
  stop: () => void;
  /** Whether irori's script is in it, which tells of a press; one written as XML has none. */
  tells: boolean;
  /** When the person last pressed in it, and let go; `down` between the two. */
  pressed: number;
  released: number;
  down: boolean;
  /** When the pointer was last on one that tells of no press. */
  over: number;
  grabs: number[];
  /** Whether how it came by the keyboard is being looked at. */
  judged: boolean;
}
const pages = new Map<HTMLIFrameElement, Page>();
/** Until when a press made in some page before the person left it may still count. */
let until = 0;
/** When the person last went on to something that is no page. */
let left = -Infinity;
/** What had the keyboard in the window before a page has it. */
let writing: HTMLElement | undefined;
let inPage = false;
let tabbed = -Infinity;
/** A press in the window that is not over yet or just was, and whether it ends what the pages hold. */
let pressing = false;
let pressedHere = -Infinity;
let ending = false;
/** When what the pages held of a press was last ended: it takes the browser a moment. */
let forgot = -Infinity;
/** The page the person is in, and the look that sees another take the keyboard from it. */
let using: HTMLIFrameElement | undefined;
let looking: ReturnType<typeof setInterval> | undefined;
const lookEvery = 50;

/**
 * Ends what the browser still counts of a press, in every frame of the window: asking for a
 * new window does that, and the window opens none (its handler refuses them all).
 */
function forget() {
  try {
    window.open('about:blank', '_blank', 'noopener');
  } catch {
    // A page is then held off as it takes the keyboard, below.
  }
  for (const page of pages.values()) page.pressed = page.over = -Infinity;
  forgot = performance.now();
}
/**
 * The window's own press counts as the pages' does and ends with theirs, and what the person
 * pressed may need it (a copy, a file to choose): so not before that press is through.
 */
function forgetSoon() {
  if (pressing) ending = true;
  else forget();
}
/** Where a press is for writing: it needs nothing of the press, and the keys come next. */
const written =
  'textarea, input:not([type]), input[type="text"], input[type="search"], [contenteditable]:not([contenteditable="false"])';
/** Whether some page may hold a press the browser still counts. */
function held(now: number, but?: Page) {
  for (const page of pages.values())
    if (page !== but && now - Math.max(page.pressed, page.over) < pressHeld) return true;
  return false;
}

function leave(event: Event) {
  const now = performance.now();
  const page = pages.get(event.target as HTMLIFrameElement);
  if (page) {
    // A press on a page just drawn may still come to the window, on its frame.
    if (event.type === 'pointerdown') page.pressed = now;
    return;
  }
  if (event.type === 'pointerdown') {
    pressing = true;
    // The pointer is in the window: no press goes on in a page, whatever was last heard of one.
    for (const other of pages.values()) other.down = false;
  }
  left = now;
  if (inPage || held(now)) {
    until = now + pressHeld;
    if (event.target instanceof Element && event.target.closest(written)) forget();
    else forgetSoon();
  }
  inPage = false;
  using = undefined;
  if (event.type === 'focusin') writing = event.target as HTMLElement;
}
function release() {
  pressing = false;
  pressedHere = performance.now();
  if (!ending) return;
  ending = false;
  // After the click this press makes, which comes in the same turn.
  setTimeout(forget);
}

function giveBack(frame: HTMLIFrameElement) {
  if (document.activeElement !== frame) return;
  frame.blur();
  // To the page the person was in, or to what they were writing in the window.
  if (using && using !== frame && using.isConnected) return using.focus({ preventScroll: true });
  window.focus();
  writing?.focus({ preventScroll: true });
}
/** A page took the keyboard by no press the person just made in it. */
function grabbed(frame: HTMLIFrameElement, page: Page) {
  const now = performance.now();
  until = now + pressHeld;
  page.grabs = [...page.grabs.filter((at) => now - at < grabsWithin), now];
  forgetSoon();
  if (page.grabs.length >= grabLimit) page.stop();
  giveBack(frame);
}
/**
 * Whether a press in the page is going on or just over, with nothing pressed elsewhere since:
 * it gives the keyboard, as anywhere.
 */
function pressedNow(page: Page, now: number) {
  const last = Math.max(page.pressed, page.released);
  return page.down || (last >= left && now - last < pressTold * 3);
}

/** Whether the page that has the keyboard now came by it as a person gives it. */
function taken(frame: HTMLIFrameElement, page: Page, from?: HTMLIFrameElement) {
  const now = performance.now();
  // From the window, with nothing left of a press: by a key, or irori brings them.
  if (!from && now > until && !held(now)) return true;
  if (now - tabbed < 200 || pressedNow(page, now)) return true;
  // Without the pointer on one that tells of no press there was none; with it, nothing tells.
  if (!page.tells && frame.matches(':hover')) return true;
  if (page.judged) return false;
  page.judged = true;
  // The pointer is down in the window, or just was, or the person just went on elsewhere: it
  // presses in no page. Else the word of a press may still be on its way. Never before the
  // browser is through with giving the focus away, or the keys still go to the page.
  const sure = !page.tells || pressing || now - Math.max(pressedHere, forgot) < pressTold;
  setTimeout(
    () => {
      page.judged = false;
      if (document.activeElement !== frame) return;
      if (pressedNow(page, performance.now())) using = frame;
      else grabbed(frame, page);
    },
    sure ? 0 : pressTold,
  );
  return false;
}

/** While a page has the keyboard: another that takes it tells the window nothing. */
function look() {
  const frame = document.activeElement as HTMLIFrameElement | null;
  const page = frame && pages.get(frame);
  if (!page || frame === using) return;
  if (taken(frame, page, using)) using = frame;
}

/** The window loses the focus, to a page when that is what is active in it now. */
function enter() {
  const frame = document.activeElement as HTMLIFrameElement | null;
  const page = frame && pages.get(frame);
  if (!page) return;
  inPage = true;
  if (taken(frame, page)) using = frame;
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
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('keydown', key, true);
    looking = setInterval(look, lookEvery);
  }
  const page: Page = {
    stop,
    tells,
    pressed: -Infinity,
    released: -Infinity,
    down: false,
    over: -Infinity,
    grabs: [],
    judged: false,
  };
  pages.set(frame, page);
  // One that tells of no press may have had one while the pointer was on it.
  const over = () => (page.over = performance.now());
  if (!tells) {
    frame.addEventListener('mouseenter', over);
    frame.addEventListener('mouseleave', over);
  }
  return {
    /** The person pressed in it, `late` ms before the page came to say so. */
    pressed: (late: number) => {
      const now = performance.now();
      const made = now - Math.max(0, late);
      if (made < left) {
        // Made before the person went on elsewhere and only now through: theirs no more.
        forget();
        giveBack(frame);
        return;
      }
      page.pressed = made;
      page.down = true;
      using = frame;
    },
    /** They pressed Tab in it, which may take them to the next page. */
    tabbed: () => (tabbed = performance.now()),
    /** They let go: what another page still holds of a press ends here. */
    released: () => {
      const now = performance.now();
      page.down = false;
      page.released = now;
      if (held(now, page)) forget();
    },
    leave: () => {
      pages.delete(frame);
      if (using === frame) using = undefined;
      frame.removeEventListener('mouseenter', over);
      frame.removeEventListener('mouseleave', over);
      if (pages.size) return;
      window.removeEventListener('blur', enter);
      window.removeEventListener('focusin', leave, true);
      window.removeEventListener('pointerdown', leave, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('keydown', key, true);
      clearInterval(looking);
    },
  };
}
