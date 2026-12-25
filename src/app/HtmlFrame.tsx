import {
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';
import { t } from '../domain/i18n';
import { baseName } from '../domain/paths';
import { Button, IconButton } from './controls';
import { errorText } from './ErrorMessage';
import { hostEvents } from './host-events';
import { Icon } from './Icon';
import { watchPage } from './page-keys';
import { PathOpenerContext } from './path-links';
import './html-frame.css';

const host = window.irori;

/** How long a page's words rest before it is drawn again. */
const settle = 300;
/** How many pages beside the one on the stage run at once. */
const liveLimit = 6;
/**
 * What the pages together may tell the window in a second, and how long that may take to
 * hear, in ms: past it the one that said most is stopped.
 */
const messageLimit = 1000;
const hearLimit = 200;
/** An address a page made is on show this long before a press or a key opens it. */
const readFirst = 800;
/** How often a page is asked whether it still runs, and how many times it may not answer. */
const askEvery = 2000;
const unanswered = 4;
/** The same for one that has not begun: its files may come from a slow host. */
const notBegun = 15;
/** The width a still is drawn at before it is scaled down to its card. */
const stillWidth = 800;

const takeKeys = (box: HTMLElement | null) => box?.focus();

/** What each page on show said in the second that runs, and how to stop it. */
interface Said {
  count: number;
  took: number;
  stop: () => void;
}
const saying = { since: 0, pages: new Set<Said>() };
/** Counts a message for its page; false once the pages together said too much. */
function hear(said: Said, now: number) {
  if (now - saying.since > 1000) {
    for (const page of saying.pages) page.count = page.took = 0;
    saying.since = now;
    saying.pages.clear();
  }
  saying.pages.add(said);
  said.count++;
  let count = 0;
  let took = 0;
  for (const page of saying.pages) {
    count += page.count;
    took += page.took;
  }
  if (count <= messageLimit && took <= hearLimit) return true;
  const by = count > messageLimit ? 'count' : 'took';
  const most = [...saying.pages].sort((a, b) => b[by] - a[by])[0];
  most.count = most.took = 0;
  saying.pages.delete(most);
  most.stop();
  return most !== said;
}

interface Framed {
  near: boolean;
  live: boolean;
  seen: number;
  set: (live: boolean) => void;
}
const framed = new Set<Framed>();
/** Gives the pages near the view their places; the one longest out of view gives up its own. */
function arrange() {
  let live = [...framed].filter((frame) => frame.live);
  for (const frame of framed) {
    if (!frame.near || frame.live) continue;
    if (live.length >= liveLimit) {
      const spare = live.filter((other) => !other.near).sort((a, b) => a.seen - b.seen)[0];
      if (!spare) return;
      spare.live = false;
      spare.set(false);
      live = live.filter((other) => other !== spare);
    }
    frame.live = true;
    frame.set(true);
    live.push(frame);
  }
}

/** Whether a page is to be drawn now: near the view, and among the few that may run. */
function useLive(place: React.RefObject<HTMLElement | null>, always: boolean) {
  const [live, setLive] = useState(always);
  useEffect(() => {
    if (always || !place.current) return;
    const frame: Framed = { near: false, live: false, seen: 0, set: setLive };
    framed.add(frame);
    const observer = new IntersectionObserver(
      ([entry]) => {
        frame.near = entry.isIntersecting;
        if (frame.near) frame.seen = performance.now();
        arrange();
      },
      { rootMargin: '400px 0px', scrollMargin: '400px 0px' } as IntersectionObserverInit,
    );
    observer.observe(place.current);
    return () => {
      observer.disconnect();
      framed.delete(frame);
      arrange();
    };
  }, [always]);
  return always || live;
}

export interface HtmlFrameHandle {
  /** Draws the page anew, from its start. */
  reload: () => void;
}

/** How high a page may stand in a note, in px; what is longer scrolls inside. */
const highest = 640;

/**
 * A web page drawn as a browser would draw it (ADR 098, 105): a page file of a vault, or
 * one given as text, standing at `path` for its relative addresses. Its frame reaches no
 * network; irori serves it the vault's files and the libraries its files name.
 *
 * `fill` takes the room it is given. `fit` is as high as the page, up to `highest`.
 * `still` is the page's first screen made small, for a card: nothing in it is pressed.
 * The frame is white, as a browser's page is, whatever irori's theme.
 */
export function HtmlFrame({
  scopeId,
  path,
  text,
  version,
  shape = 'fit',
  label,
  full = false,
  onLeaveFull,
  onOpen,
  onTitle,
  onError,
  ref,
}: {
  scopeId: string;
  path: string;
  /** The page itself; absent, the file is read. */
  text?: string;
  /** Changes when the vault's files may have changed: the page is drawn again if its own did. */
  version?: unknown;
  shape?: 'fill' | 'fit' | 'still';
  /** The frame's name; the file's path without one. */
  label?: string;
  /** Over the whole window, until Escape. */
  full?: boolean;
  onLeaveFull?: () => void;
  /** A link to another file of the vault; without it, the file opens where replies' paths do. */
  onOpen?: (path: string) => void;
  onTitle?: (title: string) => void;
  onError?: (error: unknown) => void;
  ref?: Ref<HtmlFrameHandle>;
}) {
  const id = useId();
  const [round, setRound] = useState(0);
  const slot = `${id}${round}`;
  const place = useRef<HTMLDivElement>(null);
  const live = useLive(place, shape === 'fill');
  const opener = useContext(PathOpenerContext);
  // The page on show, and the next drawing of it behind, until it has loaded.
  const [shown, setShown] = useState<string>();
  const [next, setNext] = useState<string>();
  const [failure, setFailure] = useState('');
  const [height, setHeight] = useState<number>();
  // An address to show before it is opened.
  const [asking, setAsking] = useState('');
  const [scale, setScale] = useState(0);
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const heights = useRef(new Map<string, number>());
  const said = useRef<Said>({ count: 0, took: 0, stop: () => {} });
  const keys = useRef<ReturnType<typeof watchPage>>(undefined);
  const askedAt = useRef(0);
  const answers = useRef(new Map<string, { begun: boolean; missed: number }>());
  // Taken away for what it did to the window around it, until the person asks for it again.
  const [stopped, setStopped] = useState(false);
  const stop = () => {
    loaded.current.clear();
    current.current.shown = current.current.next = undefined;
    setShown(undefined);
    setNext(undefined);
    setStopped(true);
  };
  const blanks = useRef(new Set<string>());
  /** The addresses whose frames have loaded: only those have a process that can end. */
  const loaded = useRef(new Set<string>());
  const [blank, setBlank] = useState(false);
  const scrolled = useRef({ x: 0, y: 0 });
  const proof = useRef('');
  const current = useRef({ shown, next, slot });
  current.current = { shown, next, slot };
  const stopping = useRef(stop);
  stopping.current = stop;
  said.current.stop = stop;
  const reload = () => {
    setStopped(false);
    setRound((n) => n + 1);
  };
  // Escape closes a shown address before it leaves the full window.
  const asked = useRef(false);
  asked.current = !!asking;
  useImperativeHandle(ref, () => ({ reload }), []);

  useEffect(() => {
    if (!live || stopped) return;
    let on = true;
    const timer = setTimeout(
      () =>
        void host.htmlPreview(scopeId, path, text ?? null, slot).then(
          ({ address, proof: held }) => {
            if (!on) return;
            proof.current = held;
            setFailure('');
            const { shown, next } = current.current;
            if (!shown) setShown(address);
            else if (address !== shown && address !== next) setNext(address);
          },
          (reason) => on && setFailure(errorText(reason)),
        ),
      // The first drawing comes at once; later ones wait for the words to rest.
      current.current.shown ? settle : 0,
    );
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [live, stopped, scopeId, path, text, version, slot]);
  // Other words may be right where those were not.
  useEffect(() => setStopped(false), [scopeId, path, text]);
  // A page no longer drawn, or drawn anew, is forgotten by the host.
  useEffect(() => {
    if (!live) return;
    return () => {
      void host.closeHtmlPreview(slot).catch(() => {});
      current.current.shown = current.current.next = undefined;
      frames.current.clear();
      loaded.current.clear();
      setShown(undefined);
      setNext(undefined);
      setAsking('');
    };
  }, [live, slot]);

  useEffect(() => {
    const message = (event: MessageEvent) => {
      // A page inside a page speaks for the one it stands in.
      let address: string | undefined;
      let from = event.source as Window | null;
      let nested = false;
      for (let depth = 0; from && from !== window && depth < 8 && !address; depth++) {
        for (const [drawn, frame] of frames.current)
          if (frame.contentWindow === from) address = drawn;
        if (address) break;
        nested = true;
        from = from.parent;
      }
      if (!address) return;
      // Before its words are looked at: a flood of them would fill the window's memory.
      const began = performance.now();
      if (!hear(said.current, began)) return;
      try {
        heard(event.data, address, nested);
      } finally {
        said.current.took += performance.now() - began;
      }
    };
    const heard = (told: unknown, address: string, nested: boolean) => {
      const data = (told ?? {}) as Record<string, unknown>;
      // A page's script can post any of these itself. What a press asks for carries the
      // proof that only irori's script in the page holds.
      const pressed = !!proof.current && data.proof === proof.current;
      if (address === current.current.shown && pressed) {
        // Each with when the person did it, by the clock the page and the window share: how
        // long ago that is counts from now, however long the word was on its way. One that
        // does not say did it long ago.
        const ago = typeof data.at === 'number' ? Math.max(0, Date.now() - data.at) : Infinity;
        if (data.irori === 'preview-press') keys.current?.pressed(ago);
        if (data.irori === 'preview-release') keys.current?.released(ago);
        if (data.irori === 'preview-tab') keys.current?.tabbed(ago);
      }
      if (nested) return;
      // Whatever it says first tells that it began.
      if (data.irori === 'preview-pong' || !answers.current.get(address)?.begun)
        answers.current.set(address, { begun: true, missed: 0 });
      const here = address === current.current.shown;
      if (data.irori === 'preview-size' && Number.isFinite(data.height)) {
        const height = data.height as number;
        heights.current.set(address, height);
        if (here) setHeight(height);
      } else if (data.irori === 'preview-empty') {
        if (data.empty === true) blanks.current.add(address);
        else blanks.current.delete(address);
        if (here) setBlank(blanks.current.has(address));
      } else if (data.irori === 'preview-title' && typeof data.title === 'string')
        onTitle?.(data.title.slice(0, 200));
      else if (!here) return;
      else if (
        data.irori === 'preview-scrolled' &&
        typeof data.x === 'number' &&
        typeof data.y === 'number'
      )
        scrolled.current = { x: data.x, y: data.y };
      else if (data.irori === 'preview-key' && data.key === 'Escape') {
        if (asked.current) setAsking('');
        else onLeaveFull?.();
      } else if (data.irori === 'preview-link' && typeof data.href === 'string' && pressed) {
        const href = data.href;
        if (!/^https?:/i.test(href) || href.length > 8192) return;
        // An address the page's files have whole opens; one its script made is shown first.
        void host
          .htmlPreviewWrote(current.current.slot, href)
          .then((written) => {
            if (written) return host.openUrl(href);
            askedAt.current = performance.now();
            setAsking(href);
          })
          .catch(onError);
      } else if (data.irori === 'preview-open' && typeof data.path === 'string' && pressed) {
        let target: string;
        try {
          target = data.path.split('/').slice(1).map(decodeURIComponent).join('/');
        } catch {
          return;
        }
        if (onOpen) onOpen(target);
        else opener?.open({ scopeId, path: target });
      }
    };
    window.addEventListener('message', message);
    return () => window.removeEventListener('message', message);
  }, [scopeId, opener, onOpen, onTitle, onError, onLeaveFull]);

  // The host ended it, or it ended by itself: nothing of it is left to answer.
  useEffect(
    () =>
      hostEvents.onEvent((event) => {
        if (event.type !== 'pageEnded') return;
        // One being drawn again just now is not the one that ended.
        const { shown, next } = current.current;
        if (
          [shown, next].some(
            (address) =>
              address && loaded.current.has(address) && new URL(address).hostname === event.token,
          )
        )
          stopping.current();
      }),
    [],
  );

  useEffect(() => {
    const frame = shown && frames.current.get(shown);
    if (!frame) return;
    // irori's script, which tells of a press, is not in one written as XML.
    keys.current = watchPage(frame, !/\.xhtml$/i.test(path), () => stopping.current());
    return () => {
      keys.current?.leave();
      keys.current = undefined;
    };
  }, [shown, path]);

  // A page that never comes to rest would keep a processor busy, unseen in a card.
  useEffect(() => {
    // irori's script, which answers, is not in one written as XML.
    if (!shown || /\.xhtml$/i.test(path)) return;
    const timer = setInterval(() => {
      // A window out of sight is slowed as a whole, the page and this count alike.
      if (document.hidden) return;
      for (const [address, frame] of frames.current) {
        const answer = answers.current.get(address) ?? { begun: false, missed: 0 };
        answers.current.set(address, answer);
        if (answer.missed++ >= (answer.begun ? unanswered : notBegun)) return stopping.current();
        frame.contentWindow?.postMessage({ irori: 'preview-ping' }, '*');
      }
    }, askEvery);
    return () => clearInterval(timer);
  }, [shown, next, path]);

  // Over the window in the top layer, without moving the frame, which would load it again.
  useEffect(() => {
    const element = place.current;
    if (!full || !element) return;
    element.popover = 'manual';
    element.showPopover();
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (asked.current) setAsking('');
      else onLeaveFull?.();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      element.removeAttribute('popover');
    };
  }, [full, onLeaveFull]);

  useEffect(() => {
    if (shape !== 'still' || !place.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setScale(entry.contentRect.width / stillWidth),
    );
    observer.observe(place.current);
    return () => observer.disconnect();
  }, [shape]);

  /** The next drawing takes the place of the one on show, scrolled where that one was. */
  const reveal = (address: string) => {
    const frame = frames.current.get(address);
    if (current.current.next !== address || !frame) return;
    frame.contentWindow?.postMessage({ irori: 'preview-scroll', ...scrolled.current }, '*');
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (current.current.next !== address) return;
        setShown(address);
        setNext(undefined);
        setHeight(heights.current.get(address));
        setBlank(blanks.current.has(address));
      }),
    );
  };
  const style: CSSProperties | undefined =
    shape === 'fit' && !full
      ? { height: blank ? 40 : Math.min(Math.max(height ?? highest, 24), highest) }
      : undefined;
  return (
    <div
      ref={place}
      className={`html-frame ${shape}`}
      style={style}
      inert={shape === 'still'}
      aria-hidden={shape === 'still' || undefined}
    >
      {[shown, next].map(
        (address) =>
          address && (
            <iframe
              key={address}
              ref={(frame) => {
                if (!frame) return;
                frames.current.set(address, frame);
                return () => void frames.current.delete(address);
              }}
              className={address === next ? 'behind' : undefined}
              title={label ?? path}
              aria-hidden={address === next || undefined}
              tabIndex={shape === 'still' || address === next ? -1 : undefined}
              src={address}
              sandbox="allow-scripts"
              // A still page is a picture: it shows no scrollbar.
              scrolling={shape === 'still' ? 'no' : undefined}
              referrerPolicy="no-referrer"
              style={shape === 'still' ? { transform: `scale(${scale})` } : undefined}
              onLoad={() => {
                loaded.current.add(address);
                reveal(address);
              }}
            />
          ),
      )}
      {stopped && (
        <span className="html-frame-quiet">
          <Button
            variant="secondary"
            label={t('もう一度表示', 'Show again')}
            title={t('ページを停止しました', 'The page was stopped')}
            icon={<Icon name="refresh" size={14} />}
            onClick={reload}
          />
        </span>
      )}
      {stopped ? undefined : !shown ? (
        <span className="html-frame-quiet" title={failure || undefined}>
          <Icon name="web" size={14} />
          {baseName(path)}
        </span>
      ) : (
        blank && (
          <span className="html-frame-quiet empty">
            <Icon name="web" size={14} />
            {t('空のページ', 'Empty page')}
          </span>
        )
      )}
      {full && (
        <IconButton
          className="html-frame-leave"
          variant="secondary"
          label={t('閉じる', 'Close')}
          title={t('閉じる (Esc)', 'Close (Esc)')}
          icon={<Icon name="close" size={16} />}
          onClick={onLeaveFull}
        />
      )}
      {asking && (
        <div
          className="html-frame-ask"
          role="dialog"
          aria-label={t('リンクを開く', 'Open link')}
          // The box has the keyboard, not its button: what is being typed opens nothing.
          ref={takeKeys}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            setAsking('');
          }}
        >
          <span title={asking}>{asking}</span>
          <Button
            variant="primary"
            label={t('開く', 'Open')}
            onClick={() => {
              // One of the presses meant for the page: the wait begins again.
              const now = performance.now();
              if (now - askedAt.current < readFirst) {
                askedAt.current = now;
                return;
              }
              setAsking('');
              void host.openUrl(asking).catch(onError);
            }}
          />
          <IconButton
            label={t('閉じる', 'Close')}
            icon={<Icon name="close" size={14} />}
            onClick={() => setAsking('')}
          />
        </div>
      )}
    </div>
  );
}
