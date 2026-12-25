/**
 * Keeps the keyboard from a drawn page the person is not using (ADR 105, 108). Without a press
 * in it, the window's `BlockingFocusWithoutUserActivation` lets no page take the focus. The
 * browser counts a press for five seconds, also after the person went on to write elsewhere:
 * so what is left of a press is ended as they go, and a page that takes the keyboard by no
 * press the person is just making loses it again at once.
 *
 * Of a press irori hears twice. The host tells the window of every mouse button before any
 * frame has the event: when, not where. The page's own word (irori's script in it) follows the
 * focus by a moment, or by as long as the page chooses to be busy; it says which page it was
 * and how long ago, so it settles whose a press is, and alone tells of a finger or a pen.
 * Neither is the page's to make up or to hold back to its gain: a word that comes after the
 * person went on tells only that the page was late.
 */
import { hostEvents } from './host-events';

const pressHeld = 5000;
/** How long after a press is over the page may still take the keyboard by it. */
const pressOver = 300;
/** A press on the window comes to it as the host's word and as its own event, this close. */
const sameEvent = 50;
/** How long a press that no page answered may still be some page's, busy since. */
const unansweredFor = 60_000;
/** A page that takes the keyboard this often in so short a time is stopped. */
const grabLimit = 5;
const grabsWithin = 2000;

interface Page {
  stop: () => void;
  /** Whether irori's script is in it, which tells of a press; one written as XML has none. */
  tells: boolean;
  /** When the person last pressed in it, and whether its word says they still do. */
  pressed: number;
  down: boolean;
  /** When its word of a press or of letting go last came. */
  heard: number;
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
/** A press in the window that is not over yet, and whether it ends what the pages hold. */
let pressing = false;
let ending = false;
/** The page the person is in, and the look that sees another take the keyboard from it. */
let using: HTMLIFrameElement | undefined;
let looking: ReturnType<typeof setInterval> | undefined;
const lookEvery = 50;
/**
 * The host's word of the last mouse press that was not on the window: when it came, whether
 * the button is still down and when it went up, and the page it proved to be in.
 */
let told = -Infinity;
let toldDown = false;
let toldUp = -Infinity;
let owner: HTMLIFrameElement | undefined;
/** The last such press that nothing answered: a page busy then has it when it comes to. */
let loose = -Infinity;
/** The window's own last press, and whether it was by a finger or a pen, of which the host tells nothing. */
let ownPress = -Infinity;
let touching = false;
/** When a press was last known to be in a page. */
let pagePress = -Infinity;
/** The page the keyboard was last taken back from, should its word of a press still come. */
let bounced: { frame: HTMLIFrameElement; at: number } | undefined;
/** Whether irori itself is moving the focus just now. */
let giving = false;
let stopHearing: (() => void) | undefined;
/**
 * What the host was last told of where the keyboard is, a page's token or none, and whether
 * it may hold something else since: it lets each key through by that (`page-typing.ts`).
 */
let said: string | null = null;
let unsure = false;
/** The last press the host told of, by the time it told with it. */
let heardPress = 0;
function say(frame?: HTMLIFrameElement) {
  let page: string | null = null;
  try {
    if (frame) page = new URL(frame.src).hostname;
  } catch {
    // No page then.
  }
  // That a page has it is said each time: the host lets no key through to one it was not told of.
  if (!page && !said && !unsure) return;
  said = page;
  unsure = false;
  void window.irori.pageKeyboard(page, heardPress).catch(() => {});
}
/** The person is in this page. */
function use(frame: HTMLIFrameElement) {
  using = frame;
  say(frame);
}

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
/** The person is in the window now: what a page was pressed for before gives it nothing more. */
function gone(now: number) {
  left = now;
  for (const page of pages.values()) page.down = false;
  inPage = false;
  using = undefined;
}

function leave(event: Event) {
  if (giving) return;
  const now = performance.now();
  const page = pages.get(event.target as HTMLIFrameElement);
  if (page) {
    // A press on a page just drawn may still come to the window, on its frame.
    if (event.type === 'pointerdown') page.pressed = page.heard = now;
    return;
  }
  const wasIn = inPage;
  if (event.type === 'pointerdown') {
    pressing = true;
    // When the person pressed, not when the window came to hear of it.
    ownPress = event.timeStamp;
    touching = (event as PointerEvent).pointerType !== 'mouse';
    // The host's word of this same press is no page's.
    if (Math.abs(ownPress - told) < sameEvent) told = -Infinity;
    gone(ownPress);
  } else gone(now);
  if (wasIn || held(now)) {
    until = now + pressHeld;
    if (event.target instanceof Element && event.target.closest(written)) forget();
    else forgetSoon();
  }
  if (event.type === 'focusin') writing = event.target as HTMLElement;
  say();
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
  // The host saw this key go to the window, and Tab as what may take the keyboard on.
  said = null;
  unsure = event.key === 'Tab';
  if (event.key === 'Tab') tabbed = now;
  // A page pressed a while ago that has not taken the keyboard yet takes it no more: the
  // person went on writing here, and a page that was busy may not pull the keys from under them.
  if (now - pagePress < pressOver) return;
  gone(now);
  if (!held(now)) return;
  until = now + pressHeld;
  // After what this key does in the window, which may need the press it counts as.
  setTimeout(forget);
}

/** The host tells of a mouse button, before the window or any frame has the event. */
function mouse(down: boolean, sent: number) {
  // By the clock the two share, and counted from the press as a page's word of it is.
  const now = performance.now() - Math.max(0, Date.now() - sent);
  if (!down) {
    toldDown = false;
    toldUp = now;
    // A page that tells of no letting go: what another still holds of a press ends after the click.
    const page = owner && pages.get(owner);
    if (page && !page.tells && held(now, page)) setTimeout(forget, sameEvent * 2);
    return;
  }
  touching = false;
  unsure = true;
  heardPress = sent;
  // On the window itself: its own event of it came just now, or comes next.
  if (Math.abs(now - ownPress) < sameEvent) return say();
  told = pagePress = now;
  toldDown = true;
  owner = undefined;
  const at = using;
  setTimeout(() => {
    if (told !== now || owner) return;
    // In the page the person is in, which takes no focus anew; or one too busy to answer yet.
    if (at && document.activeElement === at) owner = at;
    else loose = now;
  }, sameEvent);
}

/**
 * Gives the keyboard back to a page, and the person to the field they were writing in there;
 * `text` is what they wrote meanwhile, which the host let go nowhere.
 */
function inside(frame: HTMLIFrameElement, text?: string) {
  if (!frame.contentWindow) return frame.focus({ preventScroll: true });
  frame.contentWindow.focus();
  // The browser took the field from the page when the other took the keyboard: irori's script
  // in the page puts the person back in it, with the letter the host held back meanwhile.
  frame.contentWindow.postMessage({ irori: 'preview-field', ...(text && { text }) }, '*');
}
/**
 * Takes the keyboard from a page: back to the page the person was in (`to`), or to what they
 * were writing in the window. `sure` when the host saw a key bound for the page: what the
 * window holds as active tells nothing then. Having given the keyboard to a page's frame
 * itself, it goes on naming that frame whichever page has the keyboard since.
 */
function giveBack(frame: HTMLIFrameElement, sure = false, to = using, text?: string) {
  const active = document.activeElement;
  if (!sure && active !== frame) return;
  giving = true;
  try {
    // Straight to the other page: through the window, a key on its way would be the window's.
    if (to && to !== frame && to.isConnected) {
      use(to);
      return inside(to, text);
    }
    if (active instanceof HTMLElement) active.blur();
    inPage = false;
    using = undefined;
    unsure = true;
    say();
    window.focus();
    writing?.focus({ preventScroll: true });
  } finally {
    giving = false;
  }
}
/** A page took the keyboard by no press the person is just making in it. */
function grabbed(frame: HTMLIFrameElement, page: Page, sure = false, to = using, text?: string) {
  const now = performance.now();
  until = now + pressHeld;
  page.grabs = [...page.grabs.filter((at) => now - at < grabsWithin), now];
  bounced = { frame, at: now };
  forgetSoon();
  if (page.grabs.length >= grabLimit) page.stop();
  giveBack(frame, sure, to, text);
}
/** The frame of the page a preview's token names. */
function frameOf(token: string | null) {
  if (token)
    for (const frame of pages.keys())
      try {
        if (new URL(frame.src).hostname === token) return frame;
      } catch {
        // Not that one.
      }
  return undefined;
}
/**
 * The host let a key bound for a page go nowhere: the page has the keyboard by nothing the
 * person did. It goes back to the page the host last let keys through to, or to the window.
 */
function refused(token: string, typing: string | null, text: string | null) {
  const frame = frameOf(token);
  const page = frame && pages.get(frame);
  if (page) grabbed(frame, page, true, frameOf(typing), text ?? undefined);
}
/** Whether a word of a press made at `made` comes too late: the person pressed elsewhere since. */
function late(made: number) {
  return made < left || made < told - sameEvent;
}
/**
 * Whether a press in the page is going on or just over, with nothing pressed or written
 * elsewhere since: it gives the keyboard, as anywhere.
 */
function pressedNow(frame: HTMLIFrameElement, page: Page, now: number) {
  // The host's word, of a press that is no other page's.
  if (
    told > left &&
    (!owner || owner === frame) &&
    (toldDown || now - Math.max(told, toldUp) < pressOver)
  ) {
    owner = frame;
    if (loose === told) loose = -Infinity;
    page.pressed = Math.max(page.pressed, told);
    return true;
  }
  // The page's own, of a press no older than the last the host told of: that one was elsewhere.
  return (
    page.pressed >= Math.max(left, told - sameEvent) && (page.down || now - page.heard < pressOver)
  );
}

/** Whether the page that has the keyboard now came by it as a person gives it. */
function taken(frame: HTMLIFrameElement, page: Page, from?: HTMLIFrameElement) {
  const now = performance.now();
  // From the window, with nothing left of a press and none still to be answered: by a key,
  // or irori brings them.
  if (!from && now > until && !held(now) && now - loose > unansweredFor && !(told > left && !owner))
    return true;
  if (now - tabbed < 200 || pressedNow(frame, page, now)) return true;
  // A finger on one that tells of no press: the host tells of none either.
  if (!page.tells && touching && frame.matches(':hover')) return true;
  if (page.judged) return false;
  page.judged = true;
  // Not before the browser is through with giving the focus away, or the keys still go to
  // the page; the page's word of a finger's press, on its way, is here by then too.
  setTimeout(() => {
    page.judged = false;
    if (document.activeElement !== frame) return;
    if (pressedNow(frame, page, performance.now())) use(frame);
    else grabbed(frame, page);
  });
  return false;
}

/** While a page has the keyboard: another that takes it tells the window nothing. */
function look() {
  const frame = document.activeElement as HTMLIFrameElement | null;
  const page = frame && pages.get(frame);
  if (!page || frame === using) return;
  if (taken(frame, page, using)) use(frame);
}

/** The window loses the focus, to a page when that is what is active in it now. */
function enter() {
  const frame = document.activeElement as HTMLIFrameElement | null;
  const page = frame && pages.get(frame);
  if (!page) return;
  inPage = true;
  // Back in the page the person is in, as irori gives it back after another took it.
  if (frame === using || taken(frame, page)) use(frame);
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
    stopHearing = hostEvents.onEvent((event) => {
      if (event.type === 'mouse') mouse(event.down, event.at);
      if (event.type === 'keyRefused') refused(event.page, event.typing, event.text);
    });
  }
  const page: Page = {
    stop,
    tells,
    pressed: -Infinity,
    down: false,
    heard: -Infinity,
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
  /** A word that came after the person went on: the page was busy, and has their press only now. */
  const tooLate = () => {
    page.down = false;
    forget();
    giveBack(frame);
  };
  return {
    /** The person pressed in it. */
    pressed: (ago: number) => {
      const now = performance.now();
      const made = now - Math.max(0, ago);
      if (late(made)) return tooLate();
      page.pressed = made;
      page.heard = pagePress = now;
      page.down = true;
      if (told > left) owner = frame;
      if (loose === told) loose = -Infinity;
      // Taken back a moment ago, before this word of a finger's press was here.
      if (bounced?.frame === frame && now - bounced.at < pressOver) {
        page.grabs.pop();
        inside(frame);
      }
      bounced = undefined;
      // The keyboard is the page's once it has the focus, by this press or not at all.
      if (document.activeElement === frame) use(frame);
    },
    /** They pressed Tab in it, which may take them to the next page. */
    tabbed: (ago: number) => {
      const now = performance.now();
      if (late(now - Math.max(0, ago))) return;
      tabbed = now;
      unsure = true;
    },
    /** They let go: what another page still holds of a press ends here. */
    released: (ago: number) => {
      const now = performance.now();
      if (late(now - Math.max(0, ago))) return tooLate();
      page.down = false;
      page.heard = now;
      if (held(now, page)) forget();
    },
    leave: () => {
      pages.delete(frame);
      if (using === frame) using = undefined;
      if (owner === frame) owner = undefined;
      if (bounced?.frame === frame) bounced = undefined;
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
      stopHearing?.();
      // Keys in the window go unheard from here on.
      said = null;
      unsure = true;
    },
  };
}
