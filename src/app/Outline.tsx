import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../domain/i18n';
import './outline.css';

interface Heading {
  element: HTMLElement;
  level: number;
  text: string;
}

/** A page with fewer has nothing to find one's way in. */
const fewest = 3;
/** What the dashes need beside the text, so they never touch it. */
const beside = 40;

/** The headings the person wrote: not those a preview or an embed draws inside the page. */
function headingsOf(page: Element): Heading[] {
  return [...page.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')]
    .filter((element) => !element.closest('[contenteditable="false"]'))
    .map((element) => ({
      element,
      level: Number(element.tagName[1]),
      text: element.textContent?.trim() ?? '',
    }))
    .filter((heading) => heading.text);
}

const same = (a: Heading[], b: Heading[]) =>
  a.length === b.length &&
  a.every(
    (heading, index) =>
      heading.element === b[index].element &&
      heading.level === b[index].level &&
      heading.text === b[index].text,
  );

/**
 * A long page's headings as short dashes at its right edge, the one being read darker.
 * The pointer or the keyboard opens them into their words in place (ADR 104). It reads
 * the drawn page, so it stands first in the view that scrolls it.
 */
export function Outline() {
  const anchor = useRef<HTMLElement>(null);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [current, setCurrent] = useState(0);
  const [room, setRoom] = useState(false);
  const latest = useRef(headings);
  latest.current = headings;

  useEffect(() => {
    const scroller = anchor.current!.parentElement!;
    let pending = 0;
    /** Where the reading is: the last heading that has come up to the top. */
    const place = () => {
      const all = latest.current;
      const top = scroller.getBoundingClientRect().top + 96;
      let at = 0;
      for (let index = 0; index < all.length; index++)
        if (all[index].element.getBoundingClientRect().top <= top) at = index;
      // The last headings of a page may never reach the top.
      const end = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      setCurrent(end && scroller.scrollTop ? all.length - 1 : at);
    };
    const read = () => {
      pending = 0;
      const page = scroller.querySelector('.document-editor .ProseMirror');
      const next = page ? headingsOf(page) : [];
      if (!same(latest.current, next)) setHeadings((latest.current = next));
      if (page) {
        const text =
          page.getBoundingClientRect().right - parseFloat(getComputedStyle(page).paddingRight);
        setRoom(scroller.getBoundingClientRect().left + scroller.clientWidth - text >= beside);
      }
      scroller.style.setProperty('--outline-height', `${scroller.clientHeight}px`);
      place();
    };
    // Once for the changes of a moment: typing changes the page at every key.
    const soon = () => {
      pending ||= window.setTimeout(read, 150);
    };
    const changed = new MutationObserver((records) => {
      if (records.some((record) => !anchor.current?.contains(record.target))) soon();
    });
    changed.observe(scroller, { childList: true, subtree: true, characterData: true });
    const resized = new ResizeObserver(soon);
    resized.observe(scroller);
    scroller.addEventListener('scroll', place, { passive: true });
    soon();
    return () => {
      clearTimeout(pending);
      changed.disconnect();
      resized.disconnect();
      scroller.removeEventListener('scroll', place);
    };
  }, []);

  const jump = ({ element }: Heading) => {
    const scroller = anchor.current!.parentElement!;
    scroller.scrollTo({
      top:
        scroller.scrollTop +
        element.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        24,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  };
  const move = (event: KeyboardEvent<HTMLElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = {
      ArrowUp: at - 1,
      ArrowDown: at + 1,
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    buttons[to]?.focus();
  };
  const shown = room && headings.length >= fewest;
  const first = Math.min(...headings.map((heading) => heading.level));

  return (
    <nav ref={anchor} className="outline" aria-label={t('目次', 'Outline')} hidden={!shown}>
      {shown && (
        <ul onKeyDown={move}>
          {headings.map((heading, index) => (
            <li key={index}>
              <button
                type="button"
                data-depth={Math.min(heading.level - first, 3)}
                aria-current={index === current ? 'location' : undefined}
                // One stop for Tab; the arrows go along the headings.
                tabIndex={index === Math.min(current, headings.length - 1) ? 0 : -1}
                title={heading.text}
                // The pointer leaves the focus where it is, so the list closes behind it.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => jump(heading)}
              >
                <span className="outline-text">{heading.text}</span>
                <span className="outline-dash" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
