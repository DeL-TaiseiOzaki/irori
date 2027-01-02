import { Badge } from '@astryxdesign/core/Badge';
import {
  memo,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type SyntheticEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { agentNames, type Space } from '../domain/types';
import { conversationTitle } from '../domain/conversation';
import { t } from '../domain/i18n';
import {
  boardCards,
  laneCount,
  sessionLaneWords,
  sessionLanes,
  type SessionCard,
  type SessionLane,
  type SessionState,
  type SubAgent,
} from '../domain/session-board';
import { runStateWords } from '../domain/run-state';
import { plainMarkdown } from '../domain/markdown-text';
import { BrainTile } from './BrainTile';
import { IconButton } from './controls';
import { Icon } from './Icon';
import { countLabel, sinceWords } from './display';
import { shortcut } from './shortcuts';
import { useLanguage } from './useLanguage';
import type { BoardStore } from './useSessionBoard';
import './session-board.css';

/** A card's or a sub-agent's state in words: a sub-agent at work runs. */
const stateWords = (state: SessionState | SubAgent['state'], queued = 0) =>
  runStateWords(state === 'working' ? 'running' : state, queued);

function Dot({ state, queued }: { state: SessionState | SubAgent['state']; queued?: number }) {
  return <i className={`session-dot ${state}`} role="img" aria-label={stateWords(state, queued)} />;
}

/** So on a card, in the fewest words: how long it has run, or how long ago it changed. */
function shortElapsed(item: SessionCard, now: number) {
  const running = item.state === 'running' || item.state === 'waiting';
  const words = sinceWords(running ? (item.startedAt ?? item.changedAt) : item.changedAt, now);
  if (words === t('今', 'now')) return running ? '' : words;
  return running ? words : t(`${words}前`, `${words} ago`);
}

/** How long the run on show has gone on, or when an ended one last changed. */
function elapsedWords(item: SessionCard, now: number) {
  const running = item.state === 'running' || item.state === 'waiting';
  const words = sinceWords(running ? (item.startedAt ?? item.changedAt) : item.changedAt, now);
  const fresh = words === t('今', 'now');
  if (running) return fresh ? t('1分未満', 'under a minute') : words;
  return fresh
    ? t('たった今更新', 'updated just now')
    : t(`${words}前に更新`, `updated ${words} ago`);
}

/** The card a pointer or the keyboard is on, and where its panel stands. */
interface Detail {
  id: string;
  top: number;
  /** Left of the board, or right of one that stands at the window's left (ADR 102). */
  left?: number;
  right?: number;
}

/** The detail's width, and its distance from the card. */
const detailWidth = 300;
const detailGap = 6;

/**
 * The session board (ADR 069): a narrow column, by default right of the agents', that
 * holds every conversation of the workspace that is doing something, as a small
 * card in its lane. A hand-off and a CLI's own sub-agent show under the card of
 * the conversation that started them, framed in the sub-session colour.
 */
export const SessionBoard = memo(function SessionBoard({
  lanes,
  spaces,
  youId,
  current,
  onOpen,
  onClose,
  onHide,
}: {
  lanes: Record<SessionLane, SessionCard[]>;
  spaces: Space[];
  youId?: string;
  /** The conversations on show in a column. */
  current: readonly string[];
  /** Shows a conversation in a column; a sub-agent opens the conversation it works for. */
  onOpen: (card: SessionCard) => void;
  /** Closes a conversation: stops its run, closes it in every column and takes its card off. */
  onClose: (card: SessionCard) => void;
  /** Takes the board off the window until it is asked for again. */
  onHide: () => void;
}) {
  useLanguage();
  // The idle lane folds away on request, as Orca keeps its idle lane out of the way.
  const [openLane, setOpenLane] = useState(true);
  // Times say "how long ago": they move on once a minute.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const shown = sessionLanes
    .filter((lane) => lanes[lane].length)
    .map((lane) => ({ lane, cards: boardCards(lanes, lane) }));
  const all = shown.flatMap(({ cards }) => cards);
  const total = all.length;
  // A card names only what was asked, by whom and on which CLI; pointing at it,
  // or focusing it, shows the rest beside the board.
  const [detail, setDetail] = useState<Detail>();
  const shownDetail = detail && all.find((item) => item.id === detail.id);
  const showDetail = (id: string) => (event: SyntheticEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setDetail({
      id,
      top: Math.max(8, Math.min(box.top, window.innerHeight - 280)),
      ...(box.left - detailGap >= detailWidth
        ? { right: window.innerWidth - box.left + detailGap }
        : { left: box.right + detailGap }),
    });
  };
  const hideDetail = () => setDetail(undefined);
  const owner = (scopeId: string) =>
    scopeId === youId ? undefined : spaces.find((space) => space.scopeId === scopeId);

  const renderCard = (item: SessionCard, sub = false) => {
    const space = owner(item.scopeId);
    const working = item.state === 'running' || item.state === 'waiting';
    // A conversation has one name; what it was asked since says so under it.
    const latest =
      item.request !== item.title && conversationTitle(item.request) !== item.title
        ? item.request
        : undefined;
    // What it says of itself: the question it waits on, why it failed, or its newest message.
    const says = item.ask ?? item.error ?? (item.says && plainMarkdown(item.says));
    // Its last run's sub-agents, while that run is on show or is news.
    const subAgents = item.state === 'queued' || item.state === 'idle' ? [] : item.subAgents;
    // The run stops with it; a queue waits, kept, for the conversation's next opening.
    const closeWords = working ? t('停止して閉じる', 'Stop and close') : t('閉じる', 'Close');
    return (
      <li key={item.id}>
        <div className="session-card-row">
          <button
            className={`session-card ${item.state} ${sub ? 'sub hand-off' : ''} ${current.includes(item.id) ? 'current' : ''}`}
            aria-label={[
              item.title,
              latest,
              space?.name ?? 'irori agent',
              agentNames[item.agent],
              stateWords(item.state, item.queued),
            ]
              .filter(Boolean)
              .join(' · ')}
            aria-describedby={detail?.id === item.id ? 'session-detail' : undefined}
            onClick={() => onOpen(item)}
            onMouseEnter={showDetail(item.id)}
            onMouseLeave={hideDetail}
            onFocus={showDetail(item.id)}
            onBlur={hideDetail}
          >
            <span className="session-card-head">
              {space ? (
                <BrainTile space={space} size={16} />
              ) : (
                <span className="session-owner-mark" aria-hidden="true">
                  <Icon name="agent" size={10} strokeWidth={2.2} />
                </span>
              )}
              <span className="session-card-title">{item.title}</span>
              <Dot state={item.state} queued={item.queued} />
            </span>
            <span className="session-card-foot">
              {item.state !== 'idle' && (
                <span className={`session-card-state ${item.state}`}>
                  {stateWords(item.state, item.queued)}
                </span>
              )}
              {shortElapsed(item, now) && <span>{shortElapsed(item, now)}</span>}
              <span className="session-card-cli">{agentNames[item.agent]}</span>
            </span>
            {says ? (
              <span className={`session-card-says ${item.state}`}>{says}</span>
            ) : (
              latest && <span className="session-card-request">{latest}</span>
            )}
          </button>
          <button
            className="session-close"
            aria-label={`${closeWords}: ${item.title}`}
            title={closeWords}
            onClick={() => {
              hideDetail();
              onClose(item);
            }}
          >
            <Icon name="close" size={11} strokeWidth={2.2} />
          </button>
        </div>
        {(item.children.length > 0 || subAgents.length > 0) && (
          <ul
            className="session-subs"
            aria-label={t(`${item.title} のサブセッション`, `${item.title}'s sub-sessions`)}
          >
            {item.children.map((child) => renderCard(child, true))}
            {subAgents.map((agent) => (
              <li key={agent.call}>
                <button
                  className={`session-card sub sub-agent ${agent.state}`}
                  title={t(
                    `${item.title} のサブエージェント · 親の会話を開きます`,
                    `A sub-agent of ${item.title} · opens its conversation`,
                  )}
                  aria-label={`${agent.label || agent.kind || t('サブエージェント', 'Sub-agent')} · ${stateWords(agent.state)}`}
                  onClick={() => onOpen(item)}
                >
                  <span className="session-card-head">
                    <Icon name="users" size={12} className="session-sub-mark" />
                    <span className="session-card-title">
                      {agent.label || agent.kind || t('サブエージェント', 'Sub-agent')}
                    </span>
                    <Dot state={agent.state} />
                  </span>
                  <span className="session-card-foot">
                    <span className="session-kind">{t('サブエージェント', 'Sub-agent')}</span>
                    {agent.kind && agent.label && <span>{agent.kind}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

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
              {!folded && <ul>{lanes[lane].map((item) => renderCard(item))}</ul>}
            </section>
          );
        })}
      </div>
      {shownDetail &&
        createPortal(
          <div
            id="session-detail"
            className="session-detail"
            role="tooltip"
            style={{ top: detail.top, left: detail.left, right: detail.right, width: detailWidth }}
          >
            <p className="session-detail-request">{shownDetail.request}</p>
            {shownDetail.ask && (
              <p className="session-detail-ask">
                <Icon name="question" size={12} />
                <span>{shownDetail.ask}</span>
              </p>
            )}
            {shownDetail.error && <p className="session-detail-error">{shownDetail.error}</p>}
            {shownDetail.reply && (
              <p className="session-detail-reply">{plainMarkdown(shownDetail.reply)}</p>
            )}
            <p className="session-detail-meta">
              <span>
                <span className={`session-detail-state ${shownDetail.state}`}>
                  {stateWords(shownDetail.state, shownDetail.queued)}
                </span>
                {' · '}
                {elapsedWords(shownDetail, now)}
              </span>
              {shownDetail.model && <span>{shownDetail.model}</span>}
            </p>
          </div>,
          document.body,
        )}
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
