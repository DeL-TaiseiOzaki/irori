import { Badge } from '@astryxdesign/core/Badge';
import { memo, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { t } from '../domain/i18n';
import {
  boardCards,
  laneCount,
  sessionLaneWords,
  sessionLanes,
  type SessionCard,
  type SessionLane,
} from '../domain/session-board';
import { runStateWords } from '../domain/run-state';
import { IconButton } from './controls';
import { Icon } from './Icon';
import { countLabel } from './display';
import { shortcut } from './shortcuts';
import { useLanguage } from './useLanguage';
import type { BoardStore } from './useSessionBoard';
import { useSessionCards, type SessionCardsProps } from './SessionCards';

/**
 * The session board (ADR 069): a narrow column, by default right of the agents', that
 * holds every conversation of the workspace that is doing something, as a small
 * card in its lane. A hand-off and a CLI's own sub-agent show under the card of
 * the conversation that started them, framed in the sub-session colour.
 */
export const SessionBoard = memo(function SessionBoard({
  lanes,
  onHide,
  ...props
}: SessionCardsProps & {
  lanes: Record<SessionLane, SessionCard[]>;
  /** Takes the board off the window until it is asked for again. */
  onHide: () => void;
}) {
  useLanguage();
  // The idle lane folds away on request, as Orca keeps its idle lane out of the way.
  const [openLane, setOpenLane] = useState(true);
  const shown = sessionLanes
    .filter((lane) => lanes[lane].length)
    .map((lane) => ({ lane, cards: boardCards(lanes, lane) }));
  const all = shown.flatMap(({ cards }) => cards);
  const total = all.length;
  const { card, detail } = useSessionCards(all, props);

  return (
    <aside className="session-board" aria-label={t('セッションボード', 'Session board')}>
      <header className="session-board-head">
        <span>{t('セッション', 'Sessions')}</span>
        {total > 0 && <Badge variant="neutral" label={countLabel(total)} />}
        <IconButton
          className="session-board-hide"
          label={t('セッションボードを隠す', 'Hide the session board')}
          title={t(
            `セッションボードを隠す（${shortcut('Shift+B')}）`,
            `Hide the session board (${shortcut('Shift+B')})`,
          )}
          icon={<Icon name="boardHide" size={15} />}
          onClick={onHide}
        />
      </header>
      <div className="session-lanes">
        {!shown.length && (
          <div className="session-empty" role="status">
            <span className="sr-only">{runStateWords('idle')}</span>
            <Icon name="agent" size={24} />
          </div>
        )}
        {shown.map(({ lane }) => {
          const folded = lane === 'open' && !openLane;
          return (
            <section
              key={lane}
              className={`session-lane ${lane}`}
              aria-label={sessionLaneWords(lane)}
            >
              <h3>
                {lane === 'open' ? (
                  <button aria-expanded={!folded} onClick={() => setOpenLane((value) => !value)}>
                    <Icon name="chevron" size={11} className="session-lane-chevron" />
                    {sessionLaneWords(lane)}
                  </button>
                ) : (
                  <span>{sessionLaneWords(lane)}</span>
                )}
                <Badge variant="neutral" label={countLabel(laneCount(lanes, lane, lane))} />
              </h3>
              {!folded && <ul>{lanes[lane].map(card)}</ul>}
            </section>
          );
        })}
      </div>
      {detail}
    </aside>
  );
});

/** The board drawn from its store (`boardStore`): it alone draws again as runs go on. */
export function LiveSessionBoard({
  store,
  ...props
}: Omit<ComponentProps<typeof SessionBoard>, 'lanes'> & { store: BoardStore }) {
  const { lanes } = useSyncExternalStore(store.subscribe, store.get);
  return <SessionBoard lanes={lanes} {...props} />;
}
