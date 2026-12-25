/**
 * Keeps the keyboard from a drawn page the person is not using (ADR 105, 108). The keyboard is
 * where the person put it: in the page a press landed on, in the page Tab took them to, or in
 * the window. A page that has the focus and is not that page took it by itself, and loses it
 * again at once, to where the person was.
 *
 * Where a press landed is the host's to say: it tells the window of every mouse button before
 * any frame has the event, with the place, and the window finds what is there. A page's own
 * word (irori's script in it) tells of a finger or a pen, of which the host tells nothing, and
 * of Tab leaving it; each with when the person did it, so a word a page kept waiting is of a
 * press no newer for that. Which page first has the focus after a press decides nothing: one
 * the person was just in, or one busy since they pressed it, can take the focus at any time.
 *
 * The host lets each key through to a page only as the window said (`page-typing.ts`), so the
 * moment the window is late by is not a page's either.
 */
import { hostEvents } from './host-events';

/** How long after a press a key that still reached the window does not mean the person stayed. */
const pressOver = 300;
/** A word of something done this long before the person went elsewhere is of the same moment. */
const sameEvent = 50;
/**
 * How long after Tab the page that has the focus is where Tab took the person. Only a page
 * that holds nothing is asked this, which cannot take the focus by itself: so long enough
 * for a machine at work.
 */
const tabTakes = 1000;
/** While a page still holds a press, what the browser counts is ended again this often at most. */
const forgetEvery = 250;
/** A page that takes the keyboard this often in so short a time is stopped. */
const grabLimit = 5;
const grabsWithin = 2000;
const lookEvery = 50;
/** How long after a button came up the page it was pressed in has done with the click. */
const clickOver = 100;
/** How long after a page's word of a press the keyboard is in it, if the press gave it any. */
const pressGives = 150;

interface Page {
  stop: () => void;
  /** Whether irori's script is in it, which tells of a press; one written as XML has none. */
  tells: boolean;
  /**
   * Whether it may hold something the browser still counts as the person's doing though they
   * went on: it had the keyboard, and has not answered since that count was ended. A page that
   * keeps its thread busy from a press on keeps the press, and answers nothing.
   */
  holds: boolean;
  /** What it is asked to answer to show its thread is free again. */
  asked?: string;
  grabs: number[];
}
const pages = new Map<HTMLIFrameElement, Page>();
/** The page the person put the keyboard in; none while it is in the window. */
let holder: HTMLIFrameElement | undefined;
/** When the person last put the keyboard somewhere. */
let moved = -Infinity;
/** What had the keyboard in the window before a page has it. */
let writing: HTMLElement | undefined;
/** A press in the window that is not over yet, and whether it ends what the pages hold. */
let pressing = false;
let ending = false;
let forgot = -Infinity;
/** The last mouse press the host told of, by its clock. */
let heardPress = 0;
/** Whether the window's last press was by a finger or a pen, of which the host tells nothing. */
let touching = false;
/** Tab in the window that may take the person into a page, and Tab that left a page. */
let tabKey: KeyboardEvent | undefined;
let tabLeft: { frame: HTMLIFrameElement; at: number } | undefined;
/** The page the keyboard was last taken back from, should its word of a finger's press still come. */
let bounced: { frame: HTMLIFrameElement; at: number } | undefined;
/** A press on a page that is not over yet, after which what another page holds is ended. */
let leaving = false;
/** Whether irori itself is moving the focus just now. */
let giving = false;
let looking: ReturnType<typeof setInterval> | undefined;
let hearing: (() => void) | undefined;

const token = (frame?: HTMLIFrameElement) => {
  try {
    return frame ? new URL(frame.src).hostname : null;
  } catch {
    return null;
  }
};
/**
 * Tells the host where the keyboard is, as of the last press the window heard of. Not `waits`
 * when the page pressed has had the press and did not take the keyboard: what the person
 * writes is not held for it any longer.
 */
function say(waits = true) {
  void window.irori.pageKeyboard(token(holder), heardPress, waits).catch(() => {});
}

/**
 * Ends what the browser still counts of a press, in every frame of the window: asking for a
 * new window does that, and the window opens none (its handler refuses them all). A page that
 * had the keyboard is asked to answer after it: one that does has nothing left of it.
 */
function forget() {
  forgot = performance.now();
  try {
    window.open('about:blank', '_blank', 'noopener');
  } catch {
    // A page is then held off as it takes the keyboard, below.
  }
  for (const [frame, page] of pages) {
    if (!page.holds || frame === holder) continue;
    const id = (page.asked = crypto.randomUUID());
    if (page.tells) frame.contentWindow?.postMessage({ irori: 'preview-ping', id }, '*');
    // One with none of irori's script answers nothing: the host sees it take a turn.
    else
      void window.irori
        .pageTurn(token(frame) ?? '')
        .then((free) => free && answered(frame, page, id))
        .catch(() => {});
  }
}
/** A page answered what it was asked after the browser's count of presses was ended. */
function answered(frame: HTMLIFrameElement, page: Page, id: unknown) {
  if (!page.asked || id !== page.asked) return;
  page.asked = undefined;
  // With the keyboard again meanwhile, it holds what that gave it.
  if (frame !== holder) page.holds = false;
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
/** Whether some page the person is not in may hold what the browser still counts. */
function held() {
  for (const [frame, page] of pages) if (page.holds && frame !== holder) return true;
  return false;
}

/** The person put the keyboard in `frame`, or in the window: by a press, by Tab, by writing. */
function put(frame: HTMLIFrameElement | undefined, at = performance.now()) {
  moved = at;
  bounced = undefined;
  tabLeft = undefined;
  holder = frame;
  const page = frame && pages.get(frame);
  if (page) {
    // With the keyboard it has what the browser counts: a press, or the keys.
    page.holds = true;
    page.asked = undefined;
  }
  say();
}

function leave(event: Event) {
  if (giving) return;
  // A press on a page just drawn may still come to the window, on its frame.
  if (pages.has(event.target as HTMLIFrameElement)) return;
  if (event.type === 'pointerdown') {
    pressing = true;
    touching = (event as PointerEvent).pointerType !== 'mouse';
    // When the person pressed, not when the window came to hear of it.
    put(undefined, event.timeStamp);
  } else put(undefined);
  if (held()) {
    if (event.target instanceof Element && event.target.closest(written)) forget();
    else forgetSoon();
  }
  if (event.type === 'focusin') writing = event.target as HTMLElement;
}
function release() {
  pressing = false;
  if (!ending) return;
  ending = false;
  // After the click this press makes, which comes in the same turn.
  setTimeout(forget);
}
/** A key comes to the window only while the person writes in it. */
function key(event: KeyboardEvent) {
  const now = event.timeStamp;
  // Whether it takes the person on is known when the window has done with it.
  tabKey = event.key === 'Tab' ? event : undefined;
  // A page just pressed that has not taken the keyboard yet still may: it was busy.
  if (holder && now - moved < pressOver) return;
  // The host saw this key go to the window, and needs no word of it.
  if (holder) put(undefined, now);
  else moved = now;
  tabLeft = undefined;
  if (!held() || now - forgot < forgetEvery) return;
  forgot = now;
  // After what this key does in the window, which may need the press it counts as.
  setTimeout(forget);
}

/**
 * The page a press at this place of the window is on. The pointer's own place tells first:
 * the place the host gives is the screen's, which not every system tells a program.
 */
function pageAt(x: number, y: number) {
  for (const frame of pages.keys()) if (frame.matches(':hover')) return frame;
  const found = document.elementFromPoint(x, y);
  return found instanceof HTMLIFrameElement && pages.has(found) ? found : undefined;
}
/**
 * The host tells of a mouse button going down, before the window or any frame has the event.
 * On a page, the keyboard is that page's from here: it may take the focus when it comes to,
 * and no other page has anything by this press. Meanwhile the host holds what the person
 * writes, so it needs the account at once either way.
 */
function mouse(sent: number, x: number, y: number) {
  heardPress = sent;
  touching = false;
  leaving = false;
  const frame = pageAt(x, y);
  const from = holder;
  // By the clock the two share, counted from the press.
  const at = performance.now() - Math.max(0, Date.now() - sent);
  // Not on a page: in the window, whose own event of it tells the rest, or in a frame of
  // something else, of which nothing more is heard.
  if (!frame) return put(undefined, at);
  put(frame, at);
  // What the page they left still counts of its own press ends with this one: when this one
  // is through, since the browser ends them all together, and the page pressed now may need
  // its own (a button in it that copies).
  if (from !== frame && held()) leaving = true;
}
/** The host tells of that button coming up: the click it makes in a page comes with it. */
function mouseUp() {
  if (!leaving) return;
  leaving = false;
  setTimeout(() => held() && forget(), clickOver);
}

/** Gives the keyboard to a page, and the person back to the field they were writing in there. */
function inside(frame: HTMLIFrameElement, text?: string) {
  if (!frame.contentWindow) return frame.focus({ preventScroll: true });
  frame.contentWindow.focus();
  // The browser took the field from the page when another took the keyboard: irori's script
  // in the page puts the person back in it, with what they wrote meanwhile, which the host
  // let go nowhere.
  frame.contentWindow.postMessage({ irori: 'preview-field', ...(text && { text }) }, '*');
}
/**
 * Takes the keyboard from a page, back to where the person put it. `sure` when the host saw a
 * key bound for the page: what the window holds as active tells nothing then, since having
 * given the keyboard to a page's frame itself, it goes on naming that frame whichever page
 * has the keyboard since.
 */
function giveBack(frame: HTMLIFrameElement, sure = false, text?: string) {
  const active = document.activeElement;
  if (!sure && active !== frame) return;
  giving = true;
  try {
    // Straight to the other page: through the window, a key on its way would be the window's.
    if (holder && holder !== frame && holder.isConnected) {
      say();
      return inside(holder, text);
    }
    if (active instanceof HTMLElement) active.blur();
    window.focus();
    writing?.focus({ preventScroll: true });
  } finally {
    giving = false;
  }
}
/** A page has the keyboard that the person did not put there. */
function grabbed(frame: HTMLIFrameElement, page: Page, sure = false, text?: string) {
  const now = performance.now();
  page.grabs = [...page.grabs.filter((at) => now - at < grabsWithin), now];
  bounced = { frame, at: now };
  // To take it, the page has something the browser still counts.
  page.holds = true;
  forgetSoon();
  if (page.grabs.length >= grabLimit) page.stop();
  giveBack(frame, sure, text);
}

/**
 * Whether the page that has the focus, and is not where the person put the keyboard, came by
 * it as a person gives it all the same: by Tab, or by a finger on a page that tells of none.
 * Never one that may still hold an old press: it can take the focus whenever it likes.
 */
function given(frame: HTMLIFrameElement, page: Page) {
  const now = performance.now();
  if (page.holds) return false;
  // Tab in the window, which the window did not use itself.
  if (tabKey && !tabKey.defaultPrevented && now - tabKey.timeStamp < tabTakes) return true;
  // Tab that left another page.
  if (tabLeft && tabLeft.frame !== frame && now - tabLeft.at < tabTakes) return true;
  return !page.tells && touching && frame.matches(':hover');
}
/** A page has the focus: it keeps the keyboard if the person put it there. */
function judge(frame: HTMLIFrameElement, page: Page, sure = false, text?: string) {
  if (frame !== holder && !given(frame, page)) return grabbed(frame, page, sure, text);
  tabKey = undefined;
  if (frame !== holder) {
    const from = holder;
    put(frame);
    if (from) forgetSoon();
  }
  // The host held a key back before it knew: it is told again, and the letter goes on.
  else if (sure) say();
  if (text) frame.contentWindow?.postMessage({ irori: 'preview-field', text }, '*');
}

/** While a page has the keyboard: another that takes it tells the window nothing. */
function look() {
  const frame = document.activeElement as HTMLIFrameElement | null;
  const page = frame && pages.get(frame);
  if (page && frame !== holder) judge(frame, page);
}
/** The window loses the focus, to a page when that is what is active in it now. */
function enter() {
  const frame = document.activeElement as HTMLIFrameElement | null;
  const page = frame && pages.get(frame);
  if (page) judge(frame, page);
}
/** The frame of the page a preview's token names. */
function frameOf(name: string) {
  for (const frame of pages.keys()) if (token(frame) === name) return frame;
  return undefined;
}
/**
 * The host let a key bound for a page go nowhere, since the window had not said the page has
 * the keyboard. `text` is the letter it would have written.
 */
function refused(name: string, text: string | null) {
  const frame = frameOf(name);
  const page = frame && pages.get(frame);
  if (page) judge(frame, page, true, text ?? undefined);
}

/**
 * Watches a page's frame; `stop` takes it away. What it returns takes the words of irori's
 * script in the page, each with `ago`, the time since the person's act as the browser counts it.
 */
export function watchPage(frame: HTMLIFrameElement, tells: boolean, stop: () => void) {
  if (!pages.size) {
    window.addEventListener('blur', enter);
    window.addEventListener('focusin', leave, true);
    window.addEventListener('pointerdown', leave, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('keydown', key, true);
    looking = setInterval(look, lookEvery);
    // Heard from here on, with no page left too: the host waits for the account of a press
    // that was in some frame.
    hearing ??= hostEvents.onEvent((event) => {
      if (event.type === 'mouse') mouse(event.at, event.x, event.y);
      if (event.type === 'mouseUp') mouseUp();
      if (event.type === 'keyRefused') refused(event.page, event.text);
    });
  }
  const page: Page = { stop, tells, holds: false, grabs: [] };
  pages.set(frame, page);
  return {
    /**
     * The person pressed in it. Of a mouse the host told first, and where; this tells of a
     * finger or a pen. A word that comes after the person went on gives nothing: the page was
     * busy, and has their press only now.
     */
    pressed: (ago: number) => {
      if (holder === frame) {
        // It has had the press now. One that refuses the keyboard with it (a drawing the
        // person drags in) leaves the person writing where they were: nothing waits for it.
        setTimeout(() => {
          if (holder === frame && document.activeElement !== frame) say(false);
        }, pressGives);
        return;
      }
      const now = performance.now();
      const made = now - Math.max(0, ago);
      if (made < moved - sameEvent) {
        page.holds = true;
        forget();
        return giveBack(frame);
      }
      // Taken back a moment ago, before this word of a finger's press was here.
      const back = bounced?.frame === frame && now - bounced.at < pressOver;
      if (back) page.grabs.pop();
      const others = held() || !!holder;
      put(frame, made);
      if (others) forgetSoon();
      if (back) inside(frame);
    },
    /** Tab took them out of it, to the next page or to the window. */
    tabbed: (ago: number) => {
      const now = performance.now();
      if (holder !== frame || now - Math.max(0, ago) < moved - sameEvent) return;
      tabLeft = { frame, at: now };
      look();
    },
    /** It answered what it was asked after the browser's count of presses was ended. */
    answered: (id: unknown) => answered(frame, page, id),
    leave: () => {
      pages.delete(frame);
      if (bounced?.frame === frame) bounced = undefined;
      if (tabLeft?.frame === frame) tabLeft = undefined;
      if (holder === frame) put(undefined);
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
