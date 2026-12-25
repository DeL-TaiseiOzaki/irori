import { Spinner } from '@astryxdesign/core/Spinner';
import { useEffect, useRef, useState } from 'react';
import type { Space } from '../domain/types';
import { agentNames } from '../domain/types';
import type { YourAi } from '../domain/you';
import { t } from '../domain/i18n';
import { runStateWords } from '../domain/run-state';
import {
  iroriStepNotice,
  routineKey,
  stepAccessLabel,
  stepLabel,
  type Routine,
  type RoutineAgentInfo,
  type RoutineReviewFile,
  type RoutineRun,
  type RoutineRunState,
  type RoutineRuntime,
  type RoutineStep,
  type RoutineStepRun,
  type RunRoutine,
} from '../domain/routines';
import { AgentMarkdown, AgentRequest } from './AgentLog';
import { RoutineEditor, type EditorTarget } from './RoutineEditor';
import { SecretDialog, SecretsDialog } from './RoutineKeys';
import { BrainTile } from './BrainTile';
import { Dialog } from './Dialog';
import { errorText } from './ErrorMessage';
import { hostEvents } from './host-events';
import { Icon } from './Icon';
import { Button, IconButton } from './controls';
import { chooseRoutineRuntimes, currentRoutineRuntimes } from './device-settings';
import { openRequest, useBrainAi } from './useBrainAi';
import { useAction } from './useAction';
import { useResource } from './useResource';
import { useConversationStates, type BoardStore } from './useSessionBoard';
import { shortWhen as when } from './display';
import './routines.css';

const host = window.irori;
type Conversation = NonNullable<RoutineStepRun['conversation']>;

/** Runs listed under an opened routine; older records stay on the device. */
const shownRuns = 3;

// A run's and a step's states in the words they have everywhere (`runStateWords`).
const runWords: Record<RoutineRunState, () => string> = {
  running: () => runStateWords('running'),
  succeeded: () => runStateWords('done'),
  nothing: () => t('対象なし', 'Nothing to do'),
  failed: () => runStateWords('failed'),
  stopped: () => runStateWords('stopped'),
  unknown: () => t('不明', 'Unknown'),
};
const stepWords: Record<RoutineStepRun['state'], () => string> = {
  pending: () => t('未実行', 'Not run'),
  // Another run holds its agent: it waits to be sent, as an instruction in a queue does.
  waiting: () => runStateWords('queued'),
  running: () => runStateWords('running'),
  succeeded: () => runStateWords('done'),
  failed: () => runStateWords('failed'),
  stopped: () => runStateWords('stopped'),
  unknown: () => t('不明', 'Unknown'),
};

/** Whether a step's agent waits for the person: a permission or a question is open in its conversation. */
type Asks = (step: RoutineStepRun) => boolean;
/** A state on show, by the name its colour and mark follow, in words. */
interface Shown {
  name: RoutineRunState | RoutineStepRun['state'] | 'asks';
  words: string;
}
const asking = (): Shown => ({ name: 'asks', words: runStateWords('waiting') });

const stepShown = (step: RoutineStepRun, asks: Asks): Shown =>
  asks(step) ? asking() : { name: step.state, words: stepWords[step.state]() };

/**
 * A run's state as its heading and the history say it: while it runs, what its step waits
 * for, the person first, then another run of its agent.
 */
function runShown(
  run: Pick<RoutineRun, 'state'> & { steps?: RoutineStepRun[] },
  asks: Asks,
): Shown {
  if (run.state === 'running') {
    if (run.steps?.some(asks)) return asking();
    if (run.steps?.some((step) => step.state === 'waiting'))
      return { name: 'waiting', words: stepWords.waiting() };
  }
  return { name: run.state, words: runWords[run.state]() };
}

/** The mark before a state's words: work moves, what waits its turn or for the person stays still. */
function StateMark({ name }: Pick<Shown, 'name'>) {
  if (name === 'running') return <Spinner size="md" shade="inherit" aria-hidden className="spin" />;
  if (name === 'waiting') return <Icon name="clock" size={12} />;
  return name === 'asks' && <i />;
}

/** The vaults, CLI and effective access of an agent step. */
function agentMeta(step: RoutineAgentInfo) {
  const vaults =
    step.vaults === 'all' ? t('すべての vault', 'all vaults') : step.vaults?.join(', ');
  return [vaults, step.cli && agentNames[step.cli], stepAccessLabel(step)]
    .filter(Boolean)
    .join(' · ');
}

/** The request a running agent step waits on, answered here as in its conversation. */
function StepRequest({
  conversation,
  onError,
}: {
  conversation: Conversation;
  onError: (error: unknown) => void;
}) {
  const ai = useBrainAi(conversation.scopeId, conversation.agent, 0, conversation.conversationId);
  const request = openRequest(ai);
  if (!request || request.runId !== conversation.runId) return null;
  return <AgentRequest key={request.requestId} event={request} ended={false} onError={onError} />;
}

function Step({
  index,
  definition,
  record,
  asks,
  onOpenConversation,
  onError,
}: {
  index: number;
  definition?: RoutineStep;
  record?: RoutineStepRun;
  asks: Asks;
  onOpenConversation: (conversation: Conversation) => void;
  onError: (error: unknown) => void;
}) {
  const kind = record?.kind ?? definition?.kind ?? 'run';
  const label = record?.label ?? (definition ? stepLabel(definition) : '');
  // A later edit to the file must not change the permissions shown for past runs.
  const info = record ? record.agentInfo : definition?.kind === 'agent' ? definition : undefined;
  const meta = info
    ? agentMeta(info)
    : record?.conversation && agentNames[record.conversation.agent];
  const state = record?.state;
  const shown = record && stepShown(record, asks);
  return (
    <li className={`routine-step ${state ?? ''}`}>
      <div className="routine-step-head">
        <span className="routine-step-number">{index + 1}</span>
        <Icon
          name={kind === 'agent' ? 'agent' : 'terminal'}
          size={13}
          className={kind === 'agent' ? 'routine-step-agent' : undefined}
        />
        <span className="routine-step-label">
          <span className={kind === 'run' ? 'mono' : undefined}>{label}</span>
          {meta && <small>{meta}</small>}
        </span>
        {shown && (
          <span className={`routine-state ${shown.name}`}>
            <StateMark name={shown.name} />
            {shown.words}
          </span>
        )}
        {record?.conversation && (
          <button className="routine-link" onClick={() => onOpenConversation(record.conversation!)}>
            {t('会話', 'Conversation')}
          </button>
        )}
      </div>
      {/* What a step waited for stays in its record when it is stopped there. */}
      {record?.detail && (state === 'waiting' || state === 'failed') && (
        <p className="routine-step-detail">{record.detail}</p>
      )}
      {record?.conversation && state === 'running' && (
        <StepRequest conversation={record.conversation} onError={onError} />
      )}
      {record?.output && (
        <details className="routine-output">
          <summary>{kind === 'agent' ? t('報告', 'Report') : t('出力', 'Output')}</summary>
          {/* An agent's report reads as its conversation shows it, from a whole line where
              its start was cut; a program's output stays as it printed. */}
          {kind === 'agent' ? (
            <div className="routine-report" tabIndex={0}>
              {record.truncated && '…'}
              <AgentMarkdown
                text={
                  record.truncated
                    ? record.output.slice(record.output.indexOf('\n') + 1)
                    : record.output
                }
              />
            </div>
          ) : (
            <pre tabIndex={0}>
              {record.truncated ? '…\n' : ''}
              {record.output}
            </pre>
          )}
        </details>
      )}
    </li>
  );
}

/** A routine opened: its steps as the shown run left them, what changed, and earlier runs. */
function RoutineDetail({
  routine,
  live,
  asks,
  onOpenConversation,
  onError,
}: {
  routine: Routine;
  live?: RoutineRun;
  asks: Asks;
  onOpenConversation: (conversation: Conversation) => void;
  onError: (error: unknown) => void;
}) {
  const key = routineKey(routine.ref);
  // Earlier runs are read again when the live one ends.
  const runs = useResource(() => host.routineRuns(routine.ref), [key], {
    refresh: live?.endedAt ? Date.parse(live.endedAt) : 0,
  });
  const [picked, setPicked] = useState<string>();
  useEffect(() => setPicked(undefined), [live?.id]);
  const history = runs.data ?? [];
  const chosen = picked ? history.find((run) => run.id === picked) : undefined;
  const current = (chosen && live?.id === chosen.id ? live : chosen) ?? live ?? history[0];
  const count = current?.steps.length ?? routine.steps.length;
  const changed = current?.changes.reduce((sum, item) => sum + item.paths.length, 0) ?? 0;
  return (
    <div className="routine-detail">
      <p className="routine-path mono">{routine.path}</p>
      <ol className="routine-steps">
        {Array.from({ length: count }, (_, index) => (
          <Step
            key={index}
            index={index}
            definition={routine.steps[index]}
            record={current?.steps[index]}
            asks={asks}
            onOpenConversation={onOpenConversation}
            onError={onError}
          />
        ))}
      </ol>
      {current?.detail && (
        <p className="routine-problem" role="alert">
          {current.detail}
        </p>
      )}
      {changed > 0 && (
        <details className="routine-changes">
          <summary>{t(`変更 ${changed} 件`, `${changed} changed`)}</summary>
          {current!.changes.map((item) => (
            <div key={item.scopeId}>
              <strong>{item.name}</strong>
              <ul>
                {item.paths.map((file) => (
                  <li key={file} className="mono">
                    {file}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      )}
      {history.length > 1 && (
        <div className="routine-history" role="group" aria-label={t('履歴', 'History')}>
          {history.slice(0, shownRuns).map((run) => {
            const shown = runShown(run.id === live?.id ? live : run, asks);
            return (
              <button
                key={run.id}
                aria-pressed={run.id === current?.id}
                aria-label={`${when(run.startedAt)} ${shown.words}`}
                onClick={() => setPicked(run.id)}
              >
                <time dateTime={run.startedAt}>{when(run.startedAt)}</time>
                <span className={`routine-state ${shown.name}`}>{shown.words}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ReviewFile({ file, compared }: { file: RoutineReviewFile; compared: boolean }) {
  const status = {
    added: t('追加', 'Added'),
    changed: t('変更', 'Changed'),
    removed: t('削除', 'Removed'),
    same: t('変更なし', 'Unchanged'),
  }[file.status];
  return (
    <section className={`review-file ${file.status}`} aria-label={file.path}>
      <header>
        <span className="mono">{file.path}</span>
        {compared && <small>{status}</small>}
      </header>
      {file.diff ? (
        <pre className="review-diff" tabIndex={0}>
          {file.diff.map((line, index) => (
            <span
              key={index}
              className={
                line.kind === '+'
                  ? 'add'
                  : line.kind === '-'
                    ? 'del'
                    : line.kind === '…'
                      ? 'gap'
                      : ''
              }
            >
              {line.kind === '…' ? '…' : `${line.kind} ${line.text}`}
              {'\n'}
            </span>
          ))}
        </pre>
      ) : file.text !== undefined ? (
        <pre tabIndex={0}>{file.text}</pre>
      ) : (
        file.opaque && (
          <p className="review-opaque">
            {t(`テキストではありません · ${file.size} バイト`, `Not text · ${file.size} bytes`)}
          </p>
        )
      )}
    </section>
  );
}

/** What the eye on a routine says: it is not what was last saved or run here. */
const reviewWords = (review: Routine['review']) =>
  review === 'changed' ? t('変更あり', 'Changed') : t('未確認', 'Not reviewed');

/** The files as they are now, with what changed since the last review; the run follows the confirmation (D4). */
function ReviewDialog({
  routine,
  onCancel,
  onConfirm,
}: {
  routine: Routine;
  onCancel: () => void;
  onConfirm: (digest: string) => Promise<void>;
}) {
  const review = useResource(() => host.reviewRoutine(routine.ref), [routineKey(routine.ref)]);
  const { busy, error, run } = useAction();
  const data = review.data;
  return (
    <Dialog label={t('ルーティンの確認', 'Review the routine')} busy={busy} onClose={onCancel}>
      <div className="modal routine-review">
        <header>
          <h2>{routine.name}</h2>
          <IconButton
            label={t('閉じる', 'Close')}
            icon={<Icon name="close" size={14} />}
            disabled={busy}
            onClick={onCancel}
          />
        </header>
        <p className="routine-path mono">{routine.path}</p>
        {data?.agents.some((agent) => agent.agent === 'irori') ? (
          <p className="routine-access">{iroriStepNotice()}</p>
        ) : (
          data?.agents.map((agent) => (
            <p className="routine-access" key={agent.step}>
              {t(`ステップ ${agent.step}`, `Step ${agent.step}`)} · vault agent ·{' '}
              {agent.cli && `${agentNames[agent.cli]} · `}
              {stepAccessLabel(agent)}
            </p>
          ))
        )}
        {!!data?.secrets.length && (
          <p className="review-secrets">
            {t('受け取るシークレット', 'Secrets it receives')}:{' '}
            <span className="mono">{data.secrets.join(', ')}</span>
          </p>
        )}
        {review.loading && <p role="status">{t('読み込み中…', 'Loading…')}</p>}
        {(review.error || data?.problem || error) && (
          <p className="routine-problem" role="alert">
            {error || review.error || data?.problem}
          </p>
        )}
        <div className="review-files">
          {data?.files
            .filter((file) => file.status !== 'same')
            .map((file) => (
              <ReviewFile key={file.path} file={file} compared={data.confirmedBefore} />
            ))}
          {data?.files.some((file) => file.status === 'same') && (
            <p className="review-same">
              {t('変更なし', 'Unchanged')}:{' '}
              <span className="mono">
                {data.files
                  .filter((file) => file.status === 'same')
                  .map((file) => file.path)
                  .join(', ')}
              </span>
            </p>
          )}
        </div>
        <div className="actions">
          <Button
            variant="primary"
            size="md"
            label={t('実行', 'Run')}
            disabled={busy || !data || !!data.problem}
            onClick={() => void run(() => onConfirm(data!.digest))}
          />
        </div>
      </div>
    </Dialog>
  );
}

function RoutineCard({
  routine,
  live,
  asks,
  open,
  error,
  onToggle,
  onRun,
  onStop,
  onClose,
  onAddRuntime,
  onEnterSecret,
  onEdit,
  onOpenConversation,
  onError,
}: {
  routine: Routine;
  live?: RoutineRun;
  asks: Asks;
  open: boolean;
  error?: string;
  onToggle: () => void;
  onRun: () => void;
  onStop: () => void;
  onClose: (runId: string) => void;
  onAddRuntime: (runtime: RoutineRuntime) => Promise<unknown>;
  onEnterSecret: (name: string) => void;
  onEdit: () => void;
  onOpenConversation: (conversation: Conversation) => void;
  onError: (error: unknown) => void;
}) {
  const running = live?.state === 'running' || (!!routine.running && !live);
  const last = live ?? routine.last;
  const shown = last && runShown(last, asks);
  // An agent step's failure is closed with its conversation's card on the board.
  const closable =
    last?.state === 'failed' &&
    !last.closed &&
    !('steps' in last
      ? last.steps.find((step) => step.state === 'failed')?.conversation
      : last.failedConversation);
  // Python is downloaded, which can take a while; the button waits with it.
  const adding = useAction();
  return (
    <article className={`routine ${running ? 'running' : ''}`} aria-label={routine.name}>
      <header className="routine-head">
        <button
          className="routine-toggle"
          title={routine.name}
          aria-expanded={open}
          onClick={onToggle}
        >
          <Icon name={open ? 'chevronDown' : 'chevron'} size={12} />
          <strong>{routine.name}</strong>
        </button>
        {!open &&
          routine.owner === 'irori' &&
          routine.steps.some((step) => step.kind === 'agent') && (
            <span className="routine-state" title={iroriStepNotice()}>
              {t('フルアクセス', 'Full access')}
            </span>
          )}
        {routine.problem ? (
          <span className="routine-state invalid">{t('無効', 'Invalid')}</span>
        ) : routine.review !== 'reviewed' ? (
          <span
            className="routine-state review"
            role="img"
            aria-label={reviewWords(routine.review)}
            title={reviewWords(routine.review)}
          >
            <Icon name="eye" size={14} />
          </span>
        ) : null}
        {last && shown && (
          <span className={`routine-state ${shown.name}${last.closed ? ' closed' : ''}`}>
            <StateMark name={shown.name} />
            {shown.words}
            <time dateTime={last.startedAt}>{when(last.startedAt)}</time>
          </span>
        )}
        {closable && (
          <IconButton
            label={t(`${routine.name} の失敗を閉じる`, `Close the failure of ${routine.name}`)}
            title={t('閉じる', 'Close')}
            icon={<Icon name="close" size={13} />}
            onClick={() => onClose(last.id)}
          />
        )}
        <span className="routine-space" />
        <IconButton
          label={t(`${routine.name} を編集`, `Edit ${routine.name}`)}
          title={t('編集', 'Edit')}
          icon={<Icon name="penLine" size={14} />}
          disabled={running}
          onClick={onEdit}
        />
        {running ? (
          <Button
            label={t('停止', 'Stop')}
            icon={<Icon name="close" size={13} />}
            onClick={onStop}
          />
        ) : (
          <Button
            variant="primary"
            label={t('実行', 'Run')}
            icon={<Icon name="play" size={13} />}
            disabled={!!routine.problem || !!routine.needs}
            onClick={onRun}
          />
        )}
      </header>
      {routine.problem && (
        <p className="routine-problem" role="alert">
          {routine.problem}
        </p>
      )}
      {!routine.problem && routine.needs && (
        <p className="routine-needs">
          {routine.needs.text}
          {routine.needs.runtime && (
            <Button
              label={
                routine.needs.runtime === 'python'
                  ? adding.busy
                    ? t('Python を追加中…', 'Adding Python…')
                    : t('Python を追加', 'Add Python')
                  : t('JavaScript を追加', 'Add JavaScript')
              }
              icon={<Icon name="plus" size={13} />}
              disabled={adding.busy}
              onClick={() => void adding.run(() => onAddRuntime(routine.needs!.runtime!))}
            />
          )}
          {routine.needs.secrets?.map((name) => (
            <Button
              key={name}
              label={t(`${name} を入力`, `Enter ${name}`)}
              icon={<Icon name="lock" size={13} />}
              onClick={() => onEnterSecret(name)}
            />
          ))}
        </p>
      )}
      {error && (
        <p className="routine-problem" role="alert">
          {error}
        </p>
      )}
      {open && (
        <RoutineDetail
          routine={routine}
          live={live}
          asks={asks}
          onOpenConversation={onOpenConversation}
          onError={onError}
        />
      )}
    </article>
  );
}

/** Where a new routine can live: the irori agent's folder once it is set up, and each vault. */
export function routineOwners(you: YourAi | undefined, spaces: Space[]) {
  return [
    ...(you?.state === 'ready'
      ? [{ id: you.id, name: 'irori agent', kind: 'irori' as const }]
      : []),
    ...spaces.map((space) => ({ id: space.scopeId, name: space.name, kind: 'vault' as const })),
  ];
}

/**
 * The rail's routines page (ADR 016): the irori agent's routines and each
 * vault's, started and stopped only here. The page's header offers a new
 * routine and the device's secrets (`sheet`), and asking the irori agent to
 * write a routine.
 */
export function RoutinesView({
  workspaceId,
  spaces,
  you,
  revision,
  sessions,
  sheet,
  onCloseSheet,
  choices,
  onOpenConversation,
  onError,
}: {
  workspaceId: string;
  spaces: Space[];
  you?: YourAi;
  revision: number;
  /** The session board's store, which knows the conversations that wait for the person (ADR 069). */
  sessions: BoardStore;
  /** The header's 新しいルーティン or シークレット was pressed. */
  sheet?: 'create' | 'secrets';
  onCloseSheet: () => void;
  /** The CLI and model chosen in each agent's panel, for steps that name none. */
  choices: () => RunRoutine['agents'];
  onOpenConversation: (conversation: Conversation) => void;
  onError: (error: unknown) => void;
}) {
  const [reads, setReads] = useState(0);
  const reread = () => setReads((value) => value + 1);
  // Read again now and then: nothing watches the irori agent's folder, and an agent may edit a routine.
  const list = useResource(() => host.routines(workspaceId), [workspaceId], {
    refresh: revision + reads,
    interval: 5000,
  });
  const [live, setLive] = useState<Record<string, RoutineRun>>({});
  const [open, setOpen] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState<Routine>();
  // A secret's value to enter: for its name, or `''` for a new one named in the sheet.
  const [entering, setEntering] = useState<string>();
  const [editing, setEditing] = useState<EditorTarget>();
  const secrets = useResource(() => host.secrets(), [], { refresh: reads });
  const conversations = useConversationStates(sessions);
  const asks: Asks = ({ state, conversation }) =>
    state === 'running' &&
    !!conversation?.conversationId &&
    conversations[conversation.conversationId] === 'waiting';
  useEffect(
    () =>
      hostEvents.onEvent((event) => {
        if (event.type !== 'routine') return;
        const key = routineKey(event.run.routine);
        setLive((all) => ({ ...all, [key]: event.run }));
        // A run's end changes the routine's review and last run.
        if (event.run.state !== 'running') reread();
      }),
    [],
  );
  // A run that began before the page opened is read from its record, as its steps are, so
  // that its heading says what they say before its next event.
  useEffect(() => {
    for (const routine of list.data ?? []) {
      const key = routineKey(routine.ref);
      const id = routine.running;
      if (!id || live[key]?.id === id) continue;
      void host.routineRuns(routine.ref).then((runs) => {
        const run = runs.find((item) => item.id === id);
        if (run) setLive((all) => (all[key]?.id === id ? all : { ...all, [key]: run }));
      }, onError);
    }
  }, [list.data]);
  const routines = list.data ?? [];
  // A routine found waiting for the person is open when they come back to the page.
  const waiting = routines
    .map((routine) => routineKey(routine.ref))
    .find((key) => live[key]?.state === 'running' && live[key].steps?.some(asks));
  const shownWaiting = useRef(false);
  useEffect(() => {
    if (!waiting || shownWaiting.current) return;
    shownWaiting.current = true;
    setOpen((value) => value ?? waiting);
  }, [waiting]);
  async function start(routine: Routine, digest?: string) {
    const key = routineKey(routine.ref);
    setErrors((all) => ({ ...all, [key]: '' }));
    await host.runRoutine(routine.ref, { workspaceId, digest, agents: choices() });
    setOpen(key);
    reread();
  }
  const act = (routine: Routine, action: () => Promise<void>) =>
    action().catch((error) =>
      setErrors((all) => ({ ...all, [routineKey(routine.ref)]: errorText(error) })),
    );
  const groups = [
    ...(you ? [{ id: you.id, space: undefined as Space | undefined }] : []),
    ...spaces.map((space) => ({ id: space.scopeId, space })),
  ]
    .map((group) => ({
      ...group,
      routines: routines.filter((routine) => routine.ref.owner === group.id),
    }))
    .filter((group) => group.routines.length);
  return (
    <section className="routines-view" aria-label={t('ルーティン', 'Routines')}>
      {list.error && (
        <p className="routine-problem" role="alert">
          {list.error}
        </p>
      )}
      {list.loading && <p className="routines-note">{t('読み込み中…', 'Loading…')}</p>}
      {list.data && !routines.length && <p className="routines-empty">—</p>}
      {groups.map((group) => (
        <section
          key={group.id}
          className="routine-group"
          aria-label={group.space?.name ?? 'irori agent'}
        >
          <h2>
            {group.space ? (
              <BrainTile space={group.space} size={20} />
            ) : (
              <span className="routine-orb" aria-hidden="true">
                <Icon name="agent" size={11} strokeWidth={2.2} />
              </span>
            )}
            {group.space?.name ?? 'irori agent'}
          </h2>
          {group.routines.map((routine) => {
            const key = routineKey(routine.ref);
            return (
              <RoutineCard
                key={key}
                routine={routine}
                live={live[key]}
                asks={asks}
                open={open === key}
                error={errors[key]}
                onToggle={() => setOpen((value) => (value === key ? undefined : key))}
                onRun={() =>
                  routine.review === 'reviewed'
                    ? act(routine, () => start(routine))
                    : setReviewing(routine)
                }
                onStop={() => act(routine, () => host.stopRoutine(routine.ref))}
                onClose={(id) => act(routine, () => host.closeRoutineRun(routine.ref, id))}
                onAddRuntime={(runtime) =>
                  act(routine, async () => {
                    if (runtime === 'python') await host.installPython();
                    await chooseRoutineRuntimes([
                      ...new Set([...currentRoutineRuntimes(), runtime]),
                    ]);
                    reread();
                  })
                }
                onEnterSecret={setEntering}
                onEdit={() =>
                  setEditing({
                    kind: 'edit',
                    ref: routine.ref,
                    name: routine.name,
                    owner: routine.owner,
                    path: routine.path,
                  })
                }
                onOpenConversation={onOpenConversation}
                onError={onError}
              />
            );
          })}
        </section>
      ))}
      {sheet === 'secrets' && (
        <SecretsDialog
          list={secrets.data}
          routines={routines}
          onEnter={(name) => setEntering(name ?? '')}
          onChanged={reread}
          onClose={onCloseSheet}
        />
      )}
      {(sheet === 'create' || editing) && (
        <RoutineEditor
          target={editing ?? { kind: 'create', owners: routineOwners(you, spaces) }}
          vaults={spaces.map((space) => space.name)}
          secrets={secrets.data}
          onEnterSecret={setEntering}
          onClose={() => (editing ? setEditing(undefined) : onCloseSheet())}
          onSaved={(ref) => {
            reread();
            setOpen(routineKey(ref));
          }}
          onDeleted={(ref) => {
            const key = routineKey(ref);
            setOpen((value) => (value === key ? undefined : value));
            setLive(({ [key]: _, ...rest }) => rest);
            reread();
          }}
        />
      )}
      {entering !== undefined && (
        <SecretDialog
          name={entering || undefined}
          onClose={() => setEntering(undefined)}
          onSaved={reread}
        />
      )}
      {reviewing && (
        <ReviewDialog
          routine={reviewing}
          onCancel={() => setReviewing(undefined)}
          onConfirm={async (digest) => {
            await start(reviewing, digest);
            setReviewing(undefined);
          }}
        />
      )}
    </section>
  );
}
