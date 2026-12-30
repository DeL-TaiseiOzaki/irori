import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { currentLanguage, t } from '../domain/i18n';
import { findEmoji, loadEmoji, type Emoji, type EmojiGroup } from './emoji';
import { Icon } from './Icon';
import { IconButton, NONE } from './controls';
import './emoji-picker.css';

const columns = 9;
const recentKey = 'irori.recentEmoji';
/** The emoji chosen last, the newest first, on this device. */
function recentEmoji(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(recentKey) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}
function remember(char: string) {
  const list = [char, ...recentEmoji().filter((item) => item !== char)].slice(0, 2 * columns);
  localStorage.setItem(recentKey, JSON.stringify(list));
}

const groupNames: Record<string, [string, string]> = {
  'smileys-emotion': ['顔', 'Smileys'],
  'people-body': ['人', 'People'],
  'animals-nature': ['動物と自然', 'Nature'],
  'food-drink': ['食べ物', 'Food'],
  'travel-places': ['旅行', 'Travel'],
  activities: ['活動', 'Activities'],
  objects: ['物', 'Objects'],
  symbols: ['記号', 'Symbols'],
  flags: ['旗', 'Flags'],
};

const nameOf = (emoji: Emoji) => (currentLanguage() === 'ja' ? emoji.ja : emoji.en);

/**
 * Every emoji, searched by Japanese and English words or walked by group, with the
 * ones used last first. One cell takes the Tab; the arrows go through the grid.
 */
export function EmojiPicker({
  current,
  onPick,
  onRemove,
}: {
  current?: string;
  /** `stays` when the picker is to stay open, as for a random one. */
  onPick: (char: string, stays?: boolean) => void;
  onRemove?: () => void;
}) {
  const [groups, setGroups] = useState<EmojiGroup[]>();
  const [query, setQuery] = useState('');
  const [recent] = useState(recentEmoji);
  const [at, setAt] = useState({ row: 0, column: 0 });
  const grid = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => void loadEmoji().then(setGroups), []);
  useEffect(() => search.current?.focus(), []);

  const all = groups?.flatMap((group) => group.emoji) ?? [];
  const byChar = new Map(all.map((emoji) => [emoji.char, emoji]));
  const found = query.trim() && groups ? findEmoji(groups, query, 10 * columns) : undefined;
  const sections = found
    ? [{ name: t('検索結果', 'Results'), emoji: found }]
    : [
        ...(recent.length
          ? [{ name: t('最近', 'Recent'), emoji: recent.flatMap((c) => byChar.get(c) ?? []) }]
          : []),
        ...(groups ?? []).map(({ group, emoji }) => ({
          name: t(...(groupNames[group] ?? [group, group])),
          emoji,
        })),
      ];
  // The rows of every section, one after another, as the arrows walk them.
  let count = 0;
  const shown = sections.map((section) => {
    const rows: { emoji: Emoji[]; row: number }[] = [];
    for (let from = 0; from < section.emoji.length; from += columns)
      rows.push({ emoji: section.emoji.slice(from, from + columns), row: count++ });
    return { ...section, rows };
  });
  const rows = shown.flatMap((section) => section.rows);

  const pick = (char: string, stays?: boolean) => {
    remember(char);
    onPick(char, stays);
  };
  function move(row: number, column: number) {
    const target = rows[Math.max(0, Math.min(rows.length - 1, row))];
    if (!target) return;
    const next = {
      row: target.row,
      column: Math.max(0, Math.min(target.emoji.length - 1, column)),
    };
    setAt(next);
    grid.current?.querySelector<HTMLElement>(`[data-cell="${next.row}-${next.column}"]`)?.focus();
  }
  function keys(event: KeyboardEvent) {
    const { row, column } = at;
    const length = rows[row]?.emoji.length ?? 0;
    const to: Record<string, [number, number]> = {
      ArrowRight: column + 1 < length ? [row, column + 1] : [row + 1, 0],
      ArrowLeft: column ? [row, column - 1] : [row - 1, columns],
      ArrowDown: [row + 1, column],
      ArrowUp: [row - 1, column],
      Home: [row, 0],
      End: [row, columns],
      PageDown: [row + 7, column],
      PageUp: [row - 7, column],
    };
    const target = to[event.key];
    if (!target) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && row === 0) search.current?.focus();
    else if (target[0] >= 0 && target[0] < rows.length) move(...target);
  }

  return (
    <div className="emoji-picker">
      <div className="emoji-picker-top">
        <input
          ref={search}
          type="text"
          aria-label={t('絵文字を検索', 'Search emoji')}
          placeholder={t('検索', 'Search')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setAt({ row: 0, column: 0 });
            grid.current?.scrollTo(0, 0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              move(0, 0);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (query.trim() && rows[0]) pick(rows[0].emoji[0].char);
            }
          }}
        />
        <IconButton
          label={t('ランダム', 'Random')}
          icon={<Icon name="shuffle" size={15} />}
          disabled={!all.length}
          onClick={() => pick(all[Math.floor(Math.random() * all.length)].char, true)}
        />
        {onRemove && (
          <IconButton
            label={t('削除', 'Remove')}
            icon={<Icon name="trash" size={15} />}
            onClick={onRemove}
          />
        )}
      </div>
      <div
        ref={grid}
        className="emoji-grid"
        role="grid"
        aria-label={t('絵文字', 'Emoji')}
        aria-busy={!groups}
        onKeyDown={keys}
      >
        {shown.map((section) => (
          <Fragment key={section.name}>
            <div className="emoji-group" role="presentation">
              {section.name}
            </div>
            <div
              className="emoji-section"
              role="rowgroup"
              aria-label={section.name}
              // Sections out of sight are not drawn, and keep the room they will take.
              style={{ containIntrinsicSize: `auto ${section.rows.length * 34}px` }}
            >
              {section.rows.map(({ emoji, row }) => (
                <div key={row} className="emoji-row" role="row">
                  {emoji.map((entry, column) => (
                    <span key={entry.char} role="gridcell">
                      <button
                        type="button"
                        data-cell={`${row}-${column}`}
                        tabIndex={at.row === row && at.column === column ? 0 : -1}
                        aria-label={nameOf(entry)}
                        title={nameOf(entry)}
                        aria-pressed={entry.char === current || undefined}
                        onFocus={() => setAt({ row, column })}
                        onClick={() => pick(entry.char)}
                      >
                        {entry.char}
                      </button>
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </Fragment>
        ))}
        {found && !found.length && <p className="emoji-none">{NONE}</p>}
      </div>
    </div>
  );
}
