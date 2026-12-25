import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Spinner } from '@astryxdesign/core/Spinner';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  Group as PaneGroup,
  Separator as PaneSeparator,
  usePanelRef,
} from 'react-resizable-panels';
import type { overviewViews } from '../domain/workspace-tabs';
import { agentWord, hasLayer, knowledgeFolder } from '../domain/layers';
import type { AgentAccess, AgentId, Entry, Space, WorkspaceProfile } from '../domain/types';
import { agentNames } from '../domain/types';
import { conversationAccess } from '../domain/agent-access';
import { categoryIcon, categoryName } from '../domain/brains';
import {
  board,
  mapLayout,
  mapRowSize,
  noteLabel,
  referenceLinks,
  type MapHostArea,
} from '../domain/overview';
import { linePath, mapLine, placeLabels, type LabelPlace } from '../domain/overview-map';
import { t } from '../domain/i18n';
import { clipEnd } from '../domain/clip-text';
import { promptLimit, type QueuedMessage } from '../domain/conversation';
import { AgentRequest } from './AgentLog';
import { stepView } from '../domain/agent-steps';
import { pathsInside } from '../domain/path-links';
import { anyRevision, scopeRevision, type ScopeRevisions } from '../domain/revisions';
import { firstEntries, knowledgeInFolder } from './BrainHome';
import { BrainTile } from './BrainTile';
import { RemoteVaultPlace } from './RemoteHosts';
import { usePanelLayout, usePaneRoom } from './usePanelLayout';
import { ColumnDrag, ColumnGrip, ColumnPane, type ColumnMoves } from './columns';
import { Icon } from './Icon';
import { Button, IconButton, Segmented } from './controls';
import { sendOnEnter } from './display';
import { runStateWords, type RunState } from '../domain/run-state';
import type { OwnerState, StateMark } from '../domain/session-board';
import { AccessWords, MessageQueue } from './MessageQueue';
import { useQueueHeld, type BoardStore } from './useSessionBoard';
import { useAction } from './useAction';
import { useDraft } from './useDraft';
import { usePromptPaste } from './usePromptPaste';
import { composerDraft } from '../domain/drafts';
import { shortcut } from './shortcuts';
import { useResource } from './useResource';
import { useHiddenFiles } from './useHiddenFiles';
import { shownEntries } from '../domain/hidden-entries';
import {
  currentStep,
  lastRun,
  openRequest,
  openTasks,
  useBrainAi,
  type BrainAi,
} from './useBrainAi';
import type { YourAi } from '../domain/you';
import { routineOwners, RoutinesView } from './RoutinesView';
import type { RunRoutine } from '../domain/routines';
import './overview.css';

const host = window.irori;
export type OverviewView = (typeof overviewViews)[number];
const idle: BrainAi = {
  events: [],
  queued: [],
  pending: 0,
  running: false,
  ready: false,
  error: '',
};

/** A vault's agent as its conversations on the session board have it (ADR 069). */
const stateOf = (owner: OwnerState | undefined): RunState => owner?.state ?? 'idle';

function StateWord({ state, queued }: StateMark) {
  return (
    <span className={`ai-state ${state}`}>
      {state === 'running' ? (
        <Spinner size="md" shade="inherit" aria-hidden className="spin" />
      ) : state === 'queued' ? (
        <Icon name="clock" size={12} />
      ) : (
        <i />
      )}
      {runStateWords(state, queued)}
    </span>
  );
}
/** The vault's state, and beside it what another of its conversations left for the person. */
function StateWords({ owner }: { owner?: OwnerState }) {
  return (
    <span className="ai-states">
      <StateWord state={stateOf(owner)} queued={owner?.queued ?? 0} />
      {owner?.also && <StateWord {...owner.also} />}
    </span>
  );
}

/** Reads one brain's vault agent and hands it up, so every view of the Overview shares one reading. */
function AiWatch({
  scopeId,
  agent,
  conversationId,
  workspaceId,
  refresh,
  onChange,
}: {
  scopeId: string;
  agent: AgentId;
  /** The conversation to follow; the owner's on show when absent. */
  conversationId?: string;
  /** For the irori agent: the workspace whose conversations it keeps. */
  workspaceId?: string;
  refresh: number;
  onChange: (scopeId: string, ai: BrainAi) => void;
}) {
  const ai = useBrainAi(scopeId, agent, refresh, conversationId, workspaceId);
  useEffect(() => onChange(scopeId, ai), [scopeId, ai]);
  return null;
}

interface Actions {
  onEnter: (
    space: Space,
    options?: { ai?: boolean; entry?: Entry; origin?: { x: number; y: number } },
  ) => void;
  /** Shows one of a vault's conversations in its column, as its card on the board does. */
  onOpen: (space: Space, conversationId: string, agent: AgentId) => void;
  /** Lets the held queue of the conversation the card follows go on; the brain's others stay held. */
  onResume: (
    scopeId: string,
    conversationId: string,
    /** The instructions shown as waiting there: no other may run with them. */
    shown: readonly QueuedMessage[],
  ) => Promise<void>;
  /** Stops the run of the conversation the card follows; the brain's others go on. */
  onStop: (scopeId: string, conversationId?: string) => Promise<void>;
  onError: (error: unknown) => void;
}

/**
 * A brain's vault agent in a few lines, from the conversation that gives its state:
 * the request it waits on, the step it is taking, what waits to be sent, or the last
 * thing it was asked.
 */
function AiCard({
  space,
  ai,
  owner,
  agent,
  named,
  onEnter,
  onOpen,
  onResume,
  onStop,
  onError,
}: {
  space: Space;
  ai: BrainAi;
  owner?: OwnerState;
  agent: AgentId;
  /** Names the brain, where the card stands among other brains' cards. */
  named?: boolean;
} & Actions) {
  const request = openRequest(ai);
  const step = currentStep(ai);
  // A step in the words the log gives it, whichever CLI or version reported it.
  const view = step?.type === 'tool' ? stepView(step) : undefined;
  const last = lastRun(ai);
  const { busy, run } = useAction({ onError });
  const act = (action: () => Promise<void>) => void run(action);
  return (
    <section
      className={`ai-card ${stateOf(owner)}`}
      role="group"
      aria-label={`${space.name} agent`}
    >
      <header>
        {named && <BrainTile space={space} size={22} />}
        <Icon name="agent" size={13} className="ai-card-spark" />
        <span className="ai-card-name">{named ? `${space.name} agent` : agentNames[agent]}</span>
        <StateWords owner={owner} />
      </header>
      {ai.error ? (
        <p className="ai-card-line error" role="alert">
          {ai.error}
        </p>
      ) : request ? (
        <AgentRequest key={request.requestId} event={request} ended={false} onError={onError} />
      ) : ai.running ? (
        <>
          <p className="ai-card-line shimmer">
            {step ? clipEnd(view?.verb ?? step.text, 160) : t('準備しています…', 'Getting ready…')}
            {view?.target && (
              <span className="mono" title={view.target}>
                {view.path ? pathsInside(view.target, space.root) : view.target}
              </span>
            )}
          </p>
          <div className="ai-card-actions">
            <Button
              label={t('停止', 'Stop')}
              icon={<Icon name="close" size={13} />}
              disabled={busy}
              onClick={() => act(() => onStop(space.scopeId, ai.id))}
            />
          </div>
        </>
      ) : ai.queued.length ? (
        <>
          {/* Every one of them: 送信を再開 runs them all, each with its own access. */}
          <ul className="ai-card-queue">
            {ai.queued.map((item) => (
              <li key={item.id}>
                <Icon name="clock" size={13} />
                <span>
                  <span className="ai-card-prompt" title={item.prompt}>
                    {item.prompt}
                  </span>
                  {item.access === 'full-access' && (
                    <AccessWords agent={ai.agent ?? agent} access={item.access} />
                  )}
                </span>
              </li>
            ))}
          </ul>
          {stateOf(owner) !== 'queued' && (
            <div className="ai-card-actions">
              <Button
                label={t('送信を再開', 'Resume sending')}
                disabled={busy}
                onClick={() => act(() => onResume(space.scopeId, ai.id!, ai.queued))}
              />
            </div>
          )}
        </>
      ) : (
        <>
          <p className="ai-card-line last">{last.request ? last.request : '—'}</p>
          <div className="ai-card-actions">
            <Button
              label={agentWord(space)}
              icon={<Icon name="agent" size={13} />}
              // The conversation the card tells of, not another one the vault has on show.
              onClick={() =>
                ai.id ? onOpen(space, ai.id, ai.agent ?? agent) : onEnter(space, { ai: true })
              }
            />
          </div>
        </>
      )}
    </section>
  );
}

const at = (point: { x: number; y: number }): CSSProperties => ({
  left: `${(point.x / board.width) * 100}%`,
  top: `${(point.y / board.height) * 100}%`,
});
const labelAt = ({ x, y, width }: LabelPlace): CSSProperties => ({
  left: x,
  top: y,
  maxWidth: width,
});
const areaBox = (area: MapHostArea): CSSProperties => ({
  ...at(area),
  width: `${(area.width / board.width) * 100}%`,
  height: `${(area.height / board.height) * 100}%`,
});
/** The least height a row of the map keeps on screen: vaults with two lines of state never overlap. */
const rowPixels = 160;

// Sparks travel along hand-offs unless the reader asks for less motion.
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function OverviewMap({
  spaces,
  owners,
  refresh,
  you,
  yourAis,
  onShowYou,
  onEnter,
}: {
  spaces: Space[];
  owners: Record<string, OwnerState>;
  refresh: number;
  you?: YourAi;
  /** The irori agent's conversations followed here: those on show and those running. */
  yourAis: BrainAi[];
  onShowYou: () => void;
  onEnter: Actions['onEnter'];
}) {
  const hearth = !!you;
  const canvas = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>();
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const fit = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // A row takes as many vaults as the map's width keeps apart; a narrow map takes more rows.
  const rowSize = size && mapRowSize(size.width, { hearth });
  const layout = useMemo(() => mapLayout(spaces, { hearth, rowSize }), [spaces, hearth, rowSize]);
  const ids = spaces.map((space) => space.scopeId);
  // A vault can leave the workspace while its hand-off is still running.
  const tasks = yourAis.flatMap(openTasks).filter((task) => ids.includes(task.scopeId));
  const working = yourAis.some((ai) => ai.running);
  const histories = useResource(
    async () =>
      Object.fromEntries(
        await Promise.all(
          ids.map(async (id) => [
            id,
            (await host.knowledgeHistory(id).catch(() => undefined))?.runs ?? [],
          ]),
        ),
      ),
    [ids.join()],
    { refresh },
  );
  const links = referenceLinks(histories.data ?? {}, ids);
  const node = (id: string) => layout.nodes.find((item) => item.scopeId === id)!;
  const space = (id: string) => spaces.find((item) => item.scopeId === id)!;
  // A vault on an SSH host is described by its host's area, read with its name.
  const areaId = `${useId()}-host-`;
  // A row's hand-offs come from the hearth outwards: the label beside a vault is its own.
  const handOffs = layout.nodes.flatMap((item) =>
    tasks
      .filter((task) => layout.hearth && task.scopeId === item.scopeId)
      .map((task) => ({ ...task, line: mapLine(layout.hearth!, item) })),
  );
  const reads = links.map((link) => ({
    ...link,
    id: `${link.from}>${link.to}`,
    line: mapLine(node(link.from), node(link.to)),
  }));
  // Names and states take the room they need, so the labels' places are read from the map as drawn.
  const [places, setPlaces] = useState<Record<string, LabelPlace>>({});
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const map = element.getBoundingClientRect();
    const { clientWidth: width, clientHeight: height } = element;
    // On the way into or out of a vault the map is drawn larger or smaller than it is.
    const zoom = map.width / width || 1;
    const marks = [
      ...element.querySelectorAll('.map-node-body > *, .map-hearth > *, .map-host-name'),
    ].map((mark) => {
      const box = mark.getBoundingClientRect();
      return {
        left: (box.left - map.left) / zoom,
        top: (box.top - map.top) / zoom,
        right: (box.right - map.left) / zoom,
        bottom: (box.bottom - map.top) / zoom,
      };
    });
    const next = placeLabels([...handOffs, ...reads], { width, height }, marks);
    setPlaces((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  });
  return (
    <section className="map-board" aria-label={t('vault マッピング', 'Vault mapping')}>
      <div
        ref={canvas}
        className="map-canvas"
        // Many rows make the map taller and scroll, rather than pile up.
        style={{ minHeight: Math.max(420, Math.ceil((rowPixels * board.height) / layout.rowStep)) }}
      >
        {layout.hosts.map((area) => (
          <div key={area.host.id} className="map-host" style={areaBox(area)}>
            <span id={areaId + area.host.id} className="map-host-name">
              <Icon name="server" size={12} />
              <strong>{area.host.name}</strong>
            </span>
          </div>
        ))}
        <svg
          className="map-lines"
          viewBox={`0 0 ${board.width} ${board.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {reads.map((read) => (
            <path
              key={read.id}
              className="map-reference"
              d={linePath(read.line)}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {handOffs.map((task) => {
            const d = linePath(task.line);
            return (
              <g key={task.id} className={`map-hand-off ${task.state}`}>
                <path d={d} vectorEffect="non-scaling-stroke" />
                {!reducedMotion.matches && (
                  <circle r="4" className="map-spark">
                    <animateMotion dur="2.6s" repeatCount="indefinite" path={d} />
                  </circle>
                )}
              </g>
            );
          })}
        </svg>
        {handOffs.map(
          (task) =>
            places[task.id] && (
              <span
                key={task.id}
                className={`map-pill hand-off ${task.state}`}
                style={labelAt(places[task.id])}
                title={task.label}
              >
                <Icon name="arrow" size={11} strokeWidth={2.4} />
                <span className="map-pill-text">{task.label}</span>
              </span>
            ),
        )}
        {layout.hearth && you && (
          <button
            className={`map-hearth ${working ? 'working' : ''}`}
            style={at(layout.hearth)}
            aria-label={t('irori agent の Schema を開く', "Open the irori agent's Schema")}
            onClick={onShowYou}
          >
            <span className="map-orb" aria-hidden="true">
              <Icon name="agent" size={30} strokeWidth={1.9} />
            </span>
            <strong>{t('irori agent', 'irori agent')}</strong>
            {you.state !== 'ready' && (
              <small>
                <Icon name="schema" size={11} />
                {t('未設定', 'Not set up')}
              </small>
            )}
          </button>
        )}
        {reads.map(
          (read) =>
            places[read.id] && (
              <span
                key={read.id}
                className="map-pill"
                style={labelAt(places[read.id])}
                title={read.path}
              >
                <BrainTile space={space(read.from)} size={14} />
                <span className="map-pill-text">{noteLabel(read.path)}</span>
              </span>
            ),
        )}
        {layout.nodes.map((item, index) => {
          const brain = space(item.scopeId);
          const owner = owners[item.scopeId];
          const handed = tasks.some((task) => task.scopeId === item.scopeId);
          return (
            <button
              key={item.scopeId}
              className={`map-node ${stateOf(owner)} ${handed ? 'handed' : ''}`}
              style={at(item)}
              aria-label={t(`${brain.name} を開く`, `Open ${brain.name}`)}
              aria-describedby={brain.host ? areaId + brain.host.id : undefined}
              onClick={(event) => {
                // The Overview zooms away around the brain that was chosen.
                const box = event.currentTarget.getBoundingClientRect();
                onEnter(brain, {
                  origin: { x: box.left + box.width / 2, y: box.top + box.height / 2 },
                });
              }}
            >
              {/* The brain floats inside a still button, so a pointer can hold on to it. */}
              <span className="map-node-body" style={{ animationDelay: `${-index * 1.3}s` }}>
                <BrainTile space={brain} size={64} />
                <strong title={brain.name}>{brain.name}</strong>
                <StateWords owner={owner} />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function BrainColumn({
  space,
  ai,
  owner,
  agent,
  vaultAgent,
  revisions,
  onConnect,
  ...actions
}: {
  space: Space;
  ai: BrainAi;
  owner?: OwnerState;
  agent: AgentId;
  /** The AI and Schema rows show only with the vault agent (ADR 021). */
  vaultAgent: boolean;
  revisions: ScopeRevisions;
  onConnect: (space: Space) => void;
} & Actions) {
  // This brain's changes alone; another brain's leave its columns as they are.
  const revision = scopeRevision(revisions, space.scopeId);
  const roots = useResource(() => host.entries(space.scopeId, ''), [space.scopeId], {
    refresh: revision,
  });
  const hiddenFiles = useHiddenFiles();
  const rootKnowledge = shownEntries(
    roots.data?.filter((entry) => entry.layer === 'Knowledge_Base') ?? [],
    hiddenFiles,
    space,
  );
  // As on the vault's home: notes the folder already had beside the knowledge folder stay.
  const knowledgeRoot =
    hasLayer(space, 'Knowledge_Base') && knowledgeInFolder(space, rootKnowledge);
  const knowledgeRead = useResource(
    () => host.entries(space.scopeId, knowledgeFolder(space)),
    [space.scopeId, knowledgeFolder(space)],
    { enabled: !!knowledgeRoot, refresh: revision },
  );
  const skills = useResource(() => host.skills(space.scopeId), [space.scopeId], {
    enabled: vaultAgent,
    refresh: revision,
  });
  const connections = useResource(() => host.cloudConnections(space.scopeId), [space.scopeId], {
    refresh: revision,
  });
  const schema = shownEntries(
    (roots.data ?? []).filter((entry) => entry.layer === 'schema' && !entry.directory),
    hiddenFiles,
    space,
  );
  const knowledge = firstEntries(
    knowledgeRoot ? shownEntries(knowledgeRead.data ?? [], hiddenFiles, space) : rootKnowledge,
    6,
  );
  const open = (entry: Entry) => actions.onEnter(space, { entry });
  const contents = hasLayer(space, 'contents');
  return (
    <section className={`brain-column ${stateOf(owner)}`} aria-label={space.name}>
      <header className="column-head">
        <button
          className="column-brain"
          aria-label={t(`${space.name} を開く`, `Open ${space.name}`)}
          onClick={() => actions.onEnter(space)}
        >
          <BrainTile space={space} size={30} />
          <span>
            <strong title={space.name}>{space.name}</strong>
            {space.host ? (
              <small>
                <RemoteVaultPlace space={space} />
              </small>
            ) : (
              space.category && (
                <small>
                  <Icon name={categoryIcon(space.category)} size={11} />
                  {categoryName(space.category)}
                </small>
              )
            )}
          </span>
        </button>
      </header>
      {vaultAgent && (
        <div className="column-cell">
          <AiCard space={space} ai={ai} owner={owner} agent={agent} {...actions} />
        </div>
      )}
      {vaultAgent && (
        <div className="column-cell">
          {roots.error && <small className="column-note">{roots.error}</small>}
          {schema.map((entry) => (
            <button key={entry.path} className="column-row" onClick={() => open(entry)}>
              <Icon name="file" size={14} className="layer-icon schema" />
              {entry.name}
            </button>
          ))}
          {!roots.loading && !schema.length && !roots.error && (
            <small className="column-note">—</small>
          )}
          {!!skills.data?.skills.length && (
            <div className="column-skills">
              {skills.data.skills.map((skill) => (
                <span key={skill.name}>{skill.name}</span>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="column-cell">
        {!hasLayer(space, 'Knowledge_Base') && (
          <small className="column-note">{noLayerNote()}</small>
        )}
        {knowledge.shown.map((entry) =>
          entry.directory ? (
            <div key={entry.path} className="column-row">
              <Icon name="folder" size={14} />
              {entry.name}
            </div>
          ) : (
            <button key={entry.path} className="column-row" onClick={() => open(entry)}>
              <Icon name="file" size={14} />
              {entry.name.replace(/\.md$/, '')}
            </button>
          ),
        )}
        {knowledge.more > 0 && (
          <small className="column-note">
            {t(`ほか ${knowledge.more} 件`, `${knowledge.more} more`)}
          </small>
        )}
      </div>
      <div className="column-cell">
        {!contents && <small className="column-note">{noLayerNote()}</small>}
        {((contents && connections.data) || []).map((connection) => (
          <div key={connection.mountId} className="column-row">
            <Icon name="cloud" size={14} className="layer-icon contents" />
            <span className="column-row-name">{connection.name}</span>
            {connection.access === 'read-only' && (
              <span>
                <Icon name="lock" size={12} />
              </span>
            )}
          </div>
        ))}
        {contents && connections.data && !connections.data.length && (
          <Button
            className="column-connect"
            icon={<Icon name="cloudConnect" size={14} />}
            label={t('フォルダを接続', 'Connect a folder')}
            onClick={() => onConnect(space)}
          />
        )}
      </div>
    </section>
  );
}

/** What a column shows in the row of a layer its vault left out (ADR 070). */
const noLayerNote = () => '—';

function OverviewColumns({
  spaces,
  ais,
  owners,
  agentFor,
  vaultAgent,
  revisions,
  onConnect,
  ...actions
}: {
  spaces: Space[];
  ais: Record<string, BrainAi>;
  owners: Record<string, OwnerState>;
  agentFor: (scopeId: string) => AgentId;
  vaultAgent: boolean;
  revisions: ScopeRevisions;
  onConnect: (space: Space) => void;
} & Actions) {
  return (
    <div
      className={`overview-columns ${vaultAgent ? '' : 'without-agents'}`}
      role="region"
      aria-label={t('vault を並べて表示', 'vaults side by side')}
      style={{ '--columns': spaces.length } as CSSProperties}
    >
      <div className="columns-gutter" aria-hidden="true">
        <span />
        {vaultAgent && (
          <span>
            <Icon name="agent" size={15} className="ai-card-spark" />
            AI
          </span>
        )}
        {vaultAgent && (
          <span>
            <Icon name="schema" size={15} className="layer-icon schema" />
            Schema
          </span>
        )}
        <span>
          <Icon name="book" size={15} />
          Knowledge
        </span>
        <span>
          <Icon name="cloud" size={15} className="layer-icon contents" />
          Contents
        </span>
      </div>
      {spaces.map((space) => (
        <BrainColumn
          key={space.scopeId}
          space={space}
          ai={ais[space.scopeId] ?? idle}
          owner={owners[space.scopeId]}
          agent={agentFor(space.scopeId)}
          vaultAgent={vaultAgent}
          revisions={revisions}
          onConnect={onConnect}
          {...actions}
        />
      ))}
    </div>
  );
}

// The vault each workspace's composer sends to, for as long as the window is open (#893).
const composerTargets = new Map<string, string>();

/** The conversation a send to a vault enters: the one on show, else the host's pick of `agent`. */
export interface SendTarget {
  id?: string;
  agent: AgentId;
}
/** `shown` are the instructions the composer showed as waiting in the conversation it enters. */
type SendToVault = (
  scopeId: string,
  prompt: string,
  shown: readonly QueuedMessage[],
) => Promise<void>;
type CancelQueued = (scopeId: string, conversationId: string, id: string) => Promise<void>;

/**
 * Sends one instruction to the chosen brain's vault agent, or queues it behind the run in
 * progress. Before that it shows what the conversation the send enters (`sendsTo`), whichever
 * one the vault's card tells of, makes of it: the CLI and access it runs with, whether it goes
 * now or waits, and the instructions that run before it.
 */
function OverviewComposer({
  workspaceId,
  spaces,
  agentFor,
  sendsTo,
  sessions,
  accessChoice,
  preferredAccess,
  refresh,
  onSend,
  onResume,
  onCancelQueued,
}: {
  workspaceId: string;
  spaces: Space[];
  agentFor: (scopeId: string) => AgentId;
  sendsTo: (scopeId: string) => SendTarget;
  sessions: BoardStore;
  accessChoice: Record<string, AgentAccess>;
  preferredAccess: AgentAccess;
  /** The Overview changed a queue: the conversation is read again. */
  refresh: number;
  onSend: SendToVault;
  onResume: Actions['onResume'];
  onCancelQueued: CancelQueued;
}) {
  const [target, setTarget] = useState(() => composerTargets.get(workspaceId));
  const { busy: sending, error, run } = useAction();
  const [sendingTo, setSendingTo] = useState<string>();
  const space = spaces.find((item) => item.scopeId === target) ?? spaces[0];
  // The words wait as the draft of the vault agent's conversation they go to, the one
  // its first column shows, so a switch of view, vault or mode keeps them (#893).
  const draft = useDraft(
    space ? composerDraft(space.scopeId, agentFor(space.scopeId)) : null,
    space?.root,
  );
  const text = draft.text;
  const paste = usePromptPaste(text, space?.scopeId);
  const [read, setRead] = useState<{ of: string; ai: BrainAi }>();
  const queueHeld = useQueueHeld(sessions);
  if (!space) return null;
  const into = sendsTo(space.scopeId);
  // Another vault or conversation is read afresh, never shown with the last one's access or queue.
  const of = `${space.scopeId}:${into.agent}:${into.id ?? ''}`;
  const ai = read?.of === of ? read.ai : idle;
  // With none on show, the host's pick takes the send only when it is of the send's CLI;
  // otherwise the send begins a new conversation.
  const entered = ai.id && (into.id || ai.agent === into.agent) ? { ...ai, id: ai.id } : undefined;
  const queued = entered?.queued ?? [];
  // A send waits behind the run or the queue of the conversation it goes to.
  const behind = !!entered?.running || queued.length > 0;
  const disabled = !text.trim() || sending || !draft.ready || !!draft.error;
  function choose(scopeId: string) {
    composerTargets.set(workspaceId, scopeId);
    setTarget(scopeId);
  }
  async function send() {
    if (disabled) return;
    await run(async () => {
      setSendingTo(space.scopeId);
      let acknowledged: string | undefined;
      try {
        if (!(await draft.flush())) return;
        acknowledged = draft.snapshot().record?.revision;
        await onSend(space.scopeId, text, queued);
      } finally {
        // Accept the next draft as soon as the field clears, even while its write is pending.
        setSendingTo(undefined);
      }
      if (!(await draft.clear(acknowledged)))
        throw Error(t('指示は送信済みです。', 'The instruction was sent.'));
    });
  }
  return (
    <>
      <AiWatch
        key={of}
        scopeId={space.scopeId}
        agent={into.agent}
        conversationId={into.id}
        refresh={refresh}
        onChange={(_, ai) => setRead({ of, ai })}
      />
      <form
        className="overview-composer field-frame"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <fieldset className="overview-targets">
          <legend className="sr-only">{t('送信先の vault', 'vault to send to')}</legend>
          {spaces.map((item) => (
            <label
              key={item.scopeId}
              className={`target-chip ${item.scopeId === space.scopeId ? 'on' : ''}`}
            >
              <input
                type="radio"
                name="overview-target"
                checked={item.scopeId === space.scopeId}
                onChange={() => choose(item.scopeId)}
              />
              <BrainTile space={item} size={16} />
              {item.name}
            </label>
          ))}
        </fieldset>
        {entered && (
          <MessageQueue
            agent={into.agent}
            items={queued}
            held={!entered.running && queueHeld(entered.id)}
            busy={sending}
            onCancel={(item) => void run(() => onCancelQueued(space.scopeId, entered.id, item.id))}
            onResume={() => void run(() => onResume(space.scopeId, entered.id, queued))}
          />
        )}
        <textarea
          aria-label={t(`${space.name} agent への指示`, `Instruction for the ${space.name} agent`)}
          placeholder={t(`${space.name} agent に指示…`, `Instruct the ${space.name} agent…`)}
          rows={3}
          value={text}
          maxLength={promptLimit}
          disabled={!draft.ready}
          readOnly={sendingTo === space.scopeId}
          onPaste={paste.onPaste}
          onChange={(event) => draft.setText(event.target.value)}
          onKeyDown={sendOnEnter(() => void send())}
        />
        {paste.warning && (
          <p className="overview-error" role="alert">
            {paste.warning}
          </p>
        )}
        {error && (
          <p className="overview-error" role="alert">
            {error}
          </p>
        )}
        {draft.error && (
          <p className="overview-error" role="alert">
            {draft.error}
            <button type="button" onClick={() => void draft.retry()}>
              {t('再試行', 'Retry')}
            </button>
          </p>
        )}
        <footer>
          <small>
            {ai.ready && (
              <>
                <Icon name="agent" size={12} />
                <span>
                  {agentNames[into.agent]} ·{' '}
                  <AccessWords
                    agent={into.agent}
                    access={conversationAccess(
                      into.agent,
                      entered && accessChoice[entered.id],
                      entered?.access,
                      preferredAccess,
                    )}
                  />
                </span>
              </>
            )}
          </small>
          <IconButton
            type="submit"
            variant="primary"
            disabled={disabled}
            label={behind ? t('送信待ちに追加', 'Add to queue') : t('送信', 'Send')}
            icon={<Icon name={behind ? 'clock' : 'up'} size={15} strokeWidth={2.2} />}
          />
        </footer>
      </form>
    </>
  );
}

const mainMinimum = 360;

/**
 * The workspace at a glance: every brain and what its AI is doing, as a map or
 * side by side, with a way to answer, stop, resume and instruct each AI.
 */
export function Overview({
  routines,
  scene,
  workspace,
  spaces,
  view,
  revisions,
  agentFor,
  accessChoice,
  preferredAccess,
  vaultAgent,
  owners,
  onView,
  onConnect,
  onSend,
  onCancelQueued,
  sendsTo,
  sessions,
  you,
  onShowYou,
  yourDock,
  yourColumnCount,
  agentsFirst,
  moves,
  mainPanel,
  parts,
  onMainHidden,
  onToggleMain,
  onToggleAgents,
  island,
  onIslandChange,
  board,
  yourWatched,
  files,
  web,
  onAskYou,
  onShowConversation,
  routineChoices,
  ...actions
}: {
  /** The rail's dedicated routines page, sharing this workspace's agent panel. */
  routines: boolean;
  workspace: WorkspaceProfile;
  spaces: Space[];
  view: OverviewView;
  /** The host's file changes, counted per vault. */
  revisions: ScopeRevisions;
  agentFor: (scopeId: string) => AgentId;
  /** The access the person chose for each conversation, by its id. */
  accessChoice: Record<string, AgentAccess>;
  /** The access a new conversation starts in, from the settings. */
  preferredAccess: AgentAccess;
  /** Each vault's own agent is offered (ADR 021); otherwise the irori agent alone. */
  vaultAgent: boolean;
  /** What each vault's agent is doing, from its conversations on the session board. */
  owners: Record<string, OwnerState>;
  onView: (view: OverviewView) => void;
  onConnect: (space: Space) => void;
  onSend: SendToVault;
  /** Takes an instruction out of a conversation's queue. */
  onCancelQueued: CancelQueued;
  /** The conversation `onSend` enters for a vault. */
  sendsTo: (scopeId: string) => SendTarget;
  /** The session board's store, which knows the queues that are held (ADR 069). */
  sessions: BoardStore;
  /** Your AI, once its record is read; `state` says whether its folder is set up. */
  you?: YourAi;
  /** The zoom into a brain (from `origin`), or back from one. */
  scene?: { kind: 'leave' | 'return'; origin?: { x: number; y: number } };
  onShowYou: () => void;
  /** The irori agent's columns in this workspace (ADR 034), or the vault agents' list given. */
  yourDock: (vaultAgents: ReactNode) => ReactNode;
  yourColumnCount: number;
  /** The agents stand left of the main part (ADR 102). */
  agentsFirst: boolean;
  /** Moves the main part, keyed as a vault's page, and the agents' columns beside it. */
  moves: ColumnMoves;
  /** The main part (the map, the files or the routines), which folds beside the agents. */
  mainPanel: ReturnType<typeof usePanelRef>;
  /** What is shown beside the rail: either can be hidden, never both (ADR 089 D2). */
  parts: { main: boolean; agents: boolean };
  onMainHidden: (hidden: boolean) => void;
  onToggleMain: () => void;
  onToggleAgents: () => void;
  island: 'you' | 'brains';
  onIslandChange: (island: 'you' | 'brains') => void;
  /** The session board is among either tab's agents, with this room (ADR 069). */
  board?: { width: number; minimum: number };
  /** The irori agent's conversations the map follows: those on show and those running. */
  yourWatched: string[];
  /** The files view: a vault's trees and the file read beside the columns (ADR 068). */
  files: ReactNode;
  /** The web view: the window's web pages (ADR 100). */
  web: ReactNode;
  /** Puts words in the irori agent's first column, for the person to finish. */
  onAskYou: (text: string) => void;
  /** Shows one of an owner's conversations in its panel; `null` lets the host pick. */
  onShowConversation: (scopeId: string, id: string | null, agent: AgentId) => void;
  /** The CLI and model chosen in each agent's panel, for routine steps that name none. */
  routineChoices: () => RunRoutine['agents'];
} & Actions) {
  const [ais, setAis] = useState<Record<string, BrainAi>>({});
  const [routineSheet, setRoutineSheet] = useState<'create' | 'secrets'>();
  function showIroriAgent() {
    onIslandChange('you');
    if (!parts.agents) onToggleAgents();
  }
  // The irori agent's conversations as the map follows them.
  const [yourAis, setYourAis] = useState<Record<string, BrainAi>>({});
  const followed = yourWatched.flatMap((id) => yourAis[id] ?? []);
  // A column added in irori mode widens the island for it, as in the dock.
  const aiPane = usePanelRef();
  const shownColumns = useRef(yourColumnCount);
  useEffect(() => {
    const added = yourColumnCount - shownColumns.current;
    shownColumns.current = yourColumnCount;
    const width = aiPane.current?.getSize().inPixels;
    if (added > 0 && width) aiPane.current?.resize(width + 340 * added);
  }, [yourColumnCount]);
  // The session board coming or going widens or narrows the island for it, the map keeping
  // its width.
  const boardWidth = board?.width ?? 0;
  usePaneRoom(aiPane, boardWidth, mainPanel, mainMinimum);
  // What the Overview itself did (a send, a resume, a cancel) is read back at once.
  const [acted, setActed] = useState(0);
  const reread =
    <T extends unknown[]>(action: (...args: T) => Promise<void>) =>
    async (...args: T) => {
      try {
        await action(...args);
      } finally {
        setActed((value) => value + 1);
      }
    };
  const localSpaces = useMemo(() => spaces.filter((space) => !space.host), [spaces]);
  const shared = {
    ...actions,
    onResume: reread(actions.onResume),
    onStop: reread(actions.onStop),
  };
  // The AI island beside the map and the routines is as wide as the person drags it.
  const beside = routines || (view !== 'columns' && !!spaces.length);
  const agentsBeside = beside && parts.agents;
  const panes = useMemo(
    () => (agentsBeside ? ['overview-main', 'overview-ai'] : ['overview-main']),
    [agentsBeside],
  );
  // The main part's button, where the agents are when it is hidden.
  const mainLabel = parts.main
    ? t('メインを隠す', 'Hide the main part')
    : t('メインを表示', 'Show the main part');
  const hint = (words: string, key: string) =>
    t(`${words}（${shortcut(`Shift+${key}`)}）`, `${words} (${shortcut(`Shift+${key}`)})`);
  const layout = usePanelLayout(
    'irori-overview',
    panes,
    { 'overview-ai': 360 + boardWidth },
    undefined,
    agentsBeside && agentsFirst ? [...panes].reverse() : panes,
  );
  return (
    <div
      className={`overview chrome ${routines ? 'routines' : view} ${scene ? `level-${scene.kind}` : ''}`}
      inert={scene?.kind === 'leave'}
      style={
        scene?.origin
          ? ({
              '--zoom-x': `${scene.origin.x}px`,
              '--zoom-y': `${scene.origin.y}px`,
            } as CSSProperties)
          : undefined
      }
    >
      {spaces.map((space) => (
        <AiWatch
          key={`${space.scopeId}:${agentFor(space.scopeId)}`}
          scopeId={space.scopeId}
          agent={agentFor(space.scopeId)}
          // The conversation that gives the vault its state; else the host's pick.
          conversationId={owners[space.scopeId]?.conversationId}
          refresh={acted}
          onChange={(id, ai) => setAis((all) => ({ ...all, [id]: ai }))}
        />
      ))}
      {you?.state === 'ready' &&
        yourWatched.map((id) => (
          <AiWatch
            key={`you:${id}`}
            scopeId={you.id}
            // A named conversation is read with its own CLI.
            agent="claude"
            conversationId={id}
            workspaceId={workspace.id}
            refresh={acted}
            onChange={(_, ai) => setYourAis((all) => ({ ...all, [id]: ai }))}
          />
        ))}
      <PaneGroup
        className={`overview-panes ${agentsBeside ? 'movable-columns' : ''}`}
        orientation="horizontal"
        {...layout}
      >
        <ColumnPane
          column="page"
          name={t('メイン', 'Main')}
          place={agentsBeside && agentsFirst ? 1 : 0}
          id="overview-main"
          className="overview-main"
          minSize={mainMinimum}
          panelRef={mainPanel}
          collapsible={agentsBeside}
          onResize={(size) => onMainHidden(size.inPixels < 1)}
        >
          {agentsBeside && <ColumnGrip column="page" name={t('メイン', 'Main')} {...moves} />}
          <div className="overview-main-inner" inert={!parts.main}>
            <header className="overview-header">
              <h1>{routines ? t('ルーティン', 'Routines') : t('irori mode', 'irori mode')}</h1>
              <span className="overview-sub">
                {workspace.name} ·{' '}
                {t(
                  `${spaces.length} vault`,
                  `${spaces.length} vault${spaces.length === 1 ? '' : 's'}`,
                )}
              </span>
              {!routines && (
                <Segmented
                  className="overview-views"
                  label={t('irori mode の表示', 'irori mode layout')}
                  value={view}
                  onValueChange={onView}
                  options={[
                    {
                      value: 'map',
                      label: t('マッピング', 'Mapping'),
                      icon: <Icon name="map" size={14} />,
                    },
                    {
                      value: 'columns',
                      label: t('並列', 'Columns'),
                      icon: <Icon name="columns" size={14} />,
                    },
                    {
                      value: 'files',
                      label: t('ファイル', 'Files'),
                      icon: <Icon name="folderOpen" size={14} />,
                    },
                    {
                      value: 'web',
                      label: t('Web', 'Web'),
                      icon: <Icon name="web" size={14} />,
                    },
                  ]}
                />
              )}
              <span className="overview-space" />
              {routines && (
                <>
                  <Button
                    label={t('irori agent に頼む', 'Ask the irori agent')}
                    icon={<Icon name="agent" size={14} />}
                    onClick={() => {
                      showIroriAgent();
                      onAskYou(t('ルーティンを作って：', 'Write a routine: '));
                    }}
                  >
                    <span className="overview-label">
                      {t('irori agent に頼む', 'Ask the irori agent')}
                    </span>
                  </Button>
                  <Button
                    label={t('シークレット', 'Secrets')}
                    icon={<Icon name="lock" size={14} />}
                    onClick={() => setRoutineSheet('secrets')}
                  >
                    <span className="overview-label">{t('シークレット', 'Secrets')}</span>
                  </Button>
                  <Button
                    label={t('新しいルーティン', 'New routine')}
                    icon={<Icon name="plus" size={14} />}
                    disabled={!routineOwners(you, spaces).length}
                    onClick={() => setRoutineSheet('create')}
                  >
                    <span className="overview-label">{t('新しいルーティン', 'New routine')}</span>
                  </Button>
                </>
              )}
              {beside && (
                <div
                  className="overview-parts"
                  role="group"
                  aria-label={t('irori mode に出すもの', 'What irori mode shows')}
                >
                  {/* Icons only, so the header keeps one line; the hint says what each does. */}
                  <IconButton
                    label={t('メイン', 'Main')}
                    title={hint(mainLabel, 'P')}
                    icon={<Icon name="stageHide" size={15} />}
                    variant={parts.main ? 'secondary' : 'ghost'}
                    aria-pressed={parts.main}
                    onClick={onToggleMain}
                  />
                  <IconButton
                    label={t('エージェント', 'Agents')}
                    title={hint(
                      parts.agents
                        ? t('エージェントを隠す', 'Hide the agents')
                        : t('エージェントを表示', 'Show the agents'),
                      'A',
                    )}
                    icon={<Icon name="agent" size={15} />}
                    variant={parts.agents ? 'secondary' : 'ghost'}
                    aria-pressed={parts.agents}
                    onClick={onToggleAgents}
                  />
                </div>
              )}
            </header>
            {routines ? (
              <RoutinesView
                workspaceId={workspace.id}
                spaces={spaces}
                you={you}
                revision={scopeRevision(revisions, you?.id)}
                sessions={sessions}
                sheet={routineSheet}
                onCloseSheet={() => setRoutineSheet(undefined)}
                choices={routineChoices}
                onOpenConversation={(conversation) => {
                  if (conversation.conversationId)
                    onShowConversation(
                      conversation.scopeId,
                      conversation.conversationId,
                      conversation.agent,
                    );
                  const space = spaces.find((item) => item.scopeId === conversation.scopeId);
                  if (space) actions.onEnter(space, { ai: true });
                  else showIroriAgent();
                }}
                onError={actions.onError}
              />
            ) : !spaces.length ? (
              <div className="overview-empty">
                <EmptyState
                  headingLevel={2}
                  title={t(
                    'このワークスペースに vault がありません。',
                    'This workspace has no vault yet.',
                  )}
                />
              </div>
            ) : view === 'files' ? (
              files
            ) : view === 'web' ? (
              web
            ) : view === 'map' ? (
              <OverviewMap
                spaces={spaces}
                owners={owners}
                refresh={anyRevision(revisions)}
                you={you}
                yourAis={followed}
                onShowYou={onShowYou}
                onEnter={actions.onEnter}
              />
            ) : (
              <OverviewColumns
                spaces={spaces}
                ais={ais}
                owners={owners}
                agentFor={agentFor}
                vaultAgent={vaultAgent}
                revisions={revisions}
                onConnect={onConnect}
                {...shared}
              />
            )}
          </div>
        </ColumnPane>
        {agentsBeside && (
          <>
            <PaneSeparator
              className="island-handle"
              style={{ order: 1 }}
              aria-label={t('エージェントの幅', 'Agents width')}
            />
            <ColumnPane
              // The columns inside are moved themselves, and take it along.
              place={agentsFirst ? 0 : 1}
              id="overview-ai"
              className="overview-ai-pane"
              panelRef={aiPane}
              defaultSize={360 + boardWidth}
              minSize={300 + (board?.minimum ?? 0)}
            >
              {/* Each irori agent column, and the vault agents' list, is a landmark of its own.
                  The session board stands after either, the same board through a switch. */}
              <div
                className={
                  island === 'you' ? 'overview-ai your-columns chrome' : 'overview-ai chrome'
                }
              >
                {vaultAgent && (
                  <Segmented
                    className="overview-island-tabs"
                    layout="fill"
                    label={
                      routines
                        ? t('ルーティンの AI', 'Routine agents')
                        : t('irori mode の AI', 'AIs in irori mode')
                    }
                    value={island}
                    onValueChange={onIslandChange}
                    options={[
                      { value: 'you', label: t('irori agent', 'irori agent') },
                      { value: 'brains', label: t('vault agent', 'vault agents') },
                    ]}
                  />
                )}
                {yourDock(
                  island !== 'you' && (
                    <aside
                      className="vault-agents-list"
                      aria-label={t('vault agent', 'vault agents')}
                    >
                      <header className="overview-ai-head">
                        <span className="overview-orb" aria-hidden="true">
                          <Icon name="agent" size={15} strokeWidth={2.1} />
                        </span>
                        <span>
                          <strong>{t('vault agent', 'vault agents')}</strong>
                        </span>
                        {/* The irori agent's first column holds this button; here it is the head's. */}
                        {!parts.main && (
                          <IconButton
                            className="overview-ai-main"
                            aria-pressed
                            label={mainLabel}
                            icon={<Icon name="stageShow" size={16} />}
                            onClick={onToggleMain}
                          />
                        )}
                      </header>
                      <div className="overview-ai-list">
                        {spaces.map((space) => (
                          <AiCard
                            key={space.scopeId}
                            space={space}
                            ai={ais[space.scopeId] ?? idle}
                            owner={owners[space.scopeId]}
                            agent={agentFor(space.scopeId)}
                            named
                            {...shared}
                          />
                        ))}
                      </div>
                      <OverviewComposer
                        workspaceId={workspace.id}
                        // A vault on an SSH host takes work through the irori agent (ADR 061).
                        spaces={localSpaces}
                        agentFor={agentFor}
                        sendsTo={sendsTo}
                        sessions={sessions}
                        accessChoice={accessChoice}
                        preferredAccess={preferredAccess}
                        refresh={acted}
                        onSend={reread(onSend)}
                        onResume={shared.onResume}
                        onCancelQueued={reread(onCancelQueued)}
                      />
                    </aside>
                  ),
                )}
              </div>
            </ColumnPane>
          </>
        )}
      </PaneGroup>
      <ColumnDrag row={layout.elementRef} apart="page" onMove={moves.onMove} />
    </div>
  );
}
