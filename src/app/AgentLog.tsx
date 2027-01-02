import {
  Fragment,
  lazy,
  memo,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AgentAnswers, AgentEvent, Question, RequestDecision, Space } from '../domain/types';
import { mayNotHaveArrived, type SubSession } from '../domain/conversation';
import { answerSummary, questionsAnswered } from '../domain/questions';
import { stepView } from '../domain/agent-steps';
import { cutJson, inputTarget } from '../domain/event-target';
import { pathsInside } from '../domain/path-links';
import { MessageAttachments } from './Attachments';
import { RedoneRun } from './RedoneRun';
import { FilePicture, KeptPictures } from './StepPictures';
import { RunChanges } from './RunChanges';
import { MessageAbout } from './MessageAbout';
import { pictureFile } from '../domain/tool-pictures';
import { agentNames } from '../domain/types';
import {
  eventTarget,
  logItems,
  type AgentRow,
  type LogItem,
  type LogStep,
} from '../domain/agent-log';
import { quietItems } from '../domain/quiet-log';
import { t } from '../domain/i18n';
import { outcomeState, runStateWords } from '../domain/run-state';
import { Icon } from './Icon';
import { Button } from './controls';
import { sendOnEnter } from './display';
import { BrainTile } from './BrainTile';
import { LogFold } from './LogFold';
import { atWork, LiveLine, PastTasks, TaskList, type OpenWork } from './SessionWork';
import { useLanguage } from './useLanguage';
import { PathBase, useBaseFolder, ReplyNote } from './path-links';

const host = window.irori;
// A reply is Markdown, but its renderer is the heaviest thing a session that
// never opens the assistant would otherwise load. The reply's own text is the
// fallback, so nothing disappears while that code arrives.
const RenderedMarkdown = lazy(() =>
  import('./AgentMarkdown').then((m) => ({ default: m.AgentMarkdown })),
);
export function AgentMarkdown({ text, live }: { text: string; live?: boolean }) {
  return (
    <Suspense fallback={<span>{text}</span>}>
      <RenderedMarkdown text={text} live={live} />
    </Suspense>
  );
}

/** How long a reply still arriving may show its last parsed text before it is parsed again. */
const streamingParseInterval = 150;

/**
 * A reply still being streamed is parsed a few times a second rather than at
 * every fragment; once it has settled, its text renders exactly as it stands.
 */
function StreamingMarkdown({ text, live }: { text: string; live: boolean }) {
  const [shown, setShown] = useState(text);
  const latest = useRef(text);
  latest.current = text;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!live || timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setShown(latest.current);
    }, streamingParseInterval);
  }, [text, live]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <AgentMarkdown text={live ? shown : text} live={live} />;
}

/** What the person chose and wrote for one question, before it is sent. */
interface Draft {
  chosen: string[];
  /** Words of their own, for a question that takes them. */
  own: string;
  /** "Other" is picked among the options, so their words are the answer. */
  other: boolean;
}
const emptyDraft: Draft = { chosen: [], own: '', other: false };
/** The answer each question sends: the labels chosen, and the person's own words. */
function draftAnswers(questions: Question[], drafts: Record<string, Draft>): AgentAnswers {
  return Object.fromEntries(
    questions.map((q) => {
      const draft = drafts[q.id] ?? emptyDraft;
      const own = draft.own.trim();
      // Without options, the words are the answer; with them, only when "Other" is picked.
      const words = !q.options?.length || draft.other ? own : '';
      if (q.multiple) {
        const lines = q.options?.length ? (words ? [words] : []) : words.split('\n');
        return [q.id, [...draft.chosen, ...lines].filter((value) => value.trim())];
      }
      return [q.id, words || draft.chosen[0] || ''];
    }),
  );
}

/** One question: its options with what each means, and a field for the person's own answer. */
function QuestionField({
  question: q,
  number,
  draft,
  onChange,
  onPick,
  onSubmit,
}: {
  question: Question;
  /** Shown when the request asks more than one question. */
  number?: number;
  draft: Draft;
  onChange: (draft: Draft) => void;
  /** A single choice was picked: the request may be answered at once. */
  onPick?: (label: string) => void;
  /** Enter in a one-line answer: as the answer button. */
  onSubmit: () => void;
}) {
  const options = q.options ?? [];
  const preview = options.find((o) => o.preview && draft.chosen.includes(o.label))?.preview;
  const ownField = (props: { autoFocus?: boolean }) => {
    const common = {
      'aria-label': options.length ? t(`${q.title}（その他）`, `${q.title} (other)`) : q.title,
      placeholder: options.length
        ? t('自由に入力…', 'Your own answer…')
        : q.multiple
          ? t('1行に1つ', 'One per line')
          : t('回答を入力…', 'Type an answer…'),
      value: draft.own,
      autoFocus: props.autoFocus,
    };
    return q.multiline || (q.multiple && !options.length) ? (
      <textarea
        {...common}
        rows={3}
        onChange={(e) => onChange({ ...draft, own: e.target.value })}
      />
    ) : (
      <input
        {...common}
        type={q.secret ? 'password' : 'text'}
        autoComplete="off"
        onChange={(e) => onChange({ ...draft, own: e.target.value })}
        onKeyDown={sendOnEnter(onSubmit)}
      />
    );
  };
  return (
    <fieldset className="agent-question">
      <legend>
        {number !== undefined && <span className="question-number">{number}</span>}
        {q.header && <span className="question-header">{q.header}</span>}
        <span className="question-title">{q.title}</span>
        {q.optional && <small>{t('任意', 'Optional')}</small>}
      </legend>
      {options.length > 0 && (
        <div
          className={`choices ${q.multiple ? 'multiple' : 'single'}`}
          role={q.multiple ? 'group' : 'radiogroup'}
          aria-label={q.title}
        >
          {options.map((o, index) => {
            const chosen = draft.chosen.includes(o.label);
            return (
              <button
                key={`${index}:${o.label}`}
                type="button"
                className="choice"
                role={q.multiple ? 'checkbox' : 'radio'}
                aria-checked={chosen}
                onClick={() => {
                  if (q.multiple)
                    onChange({
                      ...draft,
                      chosen: chosen
                        ? draft.chosen.filter((v) => v !== o.label)
                        : [...draft.chosen, o.label],
                    });
                  else {
                    onChange({ ...draft, chosen: [o.label], other: false });
                    onPick?.(o.label);
                  }
                }}
              >
                <span className="choice-mark" aria-hidden="true">
                  {chosen && <Icon name="check" size={11} strokeWidth={2.4} />}
                </span>
                <span className="choice-text">
                  <span className="choice-label">{o.label}</span>
                  {o.description && <small className="choice-description">{o.description}</small>}
                </span>
              </button>
            );
          })}
          {q.other && (
            <button
              type="button"
              className="choice"
              role={q.multiple ? 'checkbox' : 'radio'}
              aria-checked={draft.other}
              onClick={() =>
                onChange({
                  ...draft,
                  other: !draft.other || !q.multiple,
                  chosen: q.multiple ? draft.chosen : [],
                })
              }
            >
              <span className="choice-mark" aria-hidden="true">
                {draft.other && <Icon name="check" size={11} strokeWidth={2.4} />}
              </span>
              <span className="choice-text">
                <span className="choice-label">{t('その他', 'Other')}</span>
                <small className="choice-description">
                  {t('自分の言葉で答える', 'Answer in your own words')}
                </small>
              </span>
            </button>
          )}
        </div>
      )}
      {preview && <pre className="choice-preview">{preview}</pre>}
      {(!options.length || (q.other && draft.other)) && ownField({ autoFocus: draft.other })}
    </fieldset>
  );
}

/** What was decided about a request, in its closed line. */
function decisionWords(decision?: RequestDecision) {
  switch (decision) {
    case 'allowed':
      return t('今回のみ許可', 'Allowed this time');
    case 'denied':
      return t('拒否', 'Denied');
    case 'answered':
      return t('回答済み', 'Answered');
    case 'declined':
      return t('回答しなかった', 'Declined');
    case 'unanswered':
      return t('未回答', 'Unanswered');
    // A record from before decisions were kept.
    default:
      return t('終了', 'Ended');
  }
}

/**
 * Whether a request is about its files or its grants, a line each, rather than a command,
 * which its folder or its other fields follow in the details.
 */
const isList = ({ details }: AgentEvent, about: string) =>
  details === about || !!details?.startsWith(`${about}\n\n`);
/** Several files or grants, a line each. */
const listLines = (about: string) =>
  about.split('\n').map((line, index) => <span key={index}>{line}</span>);

/** A permission or a question from a run, answered here or wherever else it shows. */
export function AgentRequest({
  event,
  ended,
  closed,
  brain,
  onError,
}: {
  event: AgentEvent;
  ended: boolean;
  /** The event that ended it, or its saved record, saying what was decided. */
  closed?: AgentEvent;
  /** The brain whose sub-agent asks, when your AI handed work to it. */
  brain?: Space;
  onError: (e: unknown) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  // What the person decided here, shown before the host says it ended.
  const [done, setDone] = useState<AgentEvent>();
  const [sending, setSending] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  const questions = event.questions;
  const target = event.target ?? eventTarget(event.details);
  const base = useBaseFolder();
  async function reply(allow: boolean, answers?: AgentAnswers) {
    if (sending) return;
    setSending(true);
    try {
      await host.respond(event.requestId!, allow, answers);
      const answered = questions && answers && allow ? answerSummary(questions, answers) : '';
      setDone({
        ...event,
        decision: questions ? (allow ? 'answered' : 'declined') : allow ? 'allowed' : 'denied',
        target: answered || (questions ? undefined : target),
      });
    } catch (e) {
      onError(e);
    } finally {
      setSending(false);
    }
  }
  if (done || ended) {
    const end = closed ?? done;
    const decision = end?.decision;
    // A permission names its file or command; a question, the answer given.
    const about = end?.target ?? (decision === 'answered' || decision === 'declined' ? '' : target);
    const files = isList(event, about) || inputTarget(cutJson(event.details ?? '')).path;
    // Its files as the steps name them; a command of several lines stays one line here.
    const words = files ? pathsInside(about, brain?.root ?? base) : about.replaceAll('\n', ' · ');
    const list = files && about.includes('\n');
    return (
      <div className="request resolved">
        <Icon
          name={
            decision === 'allowed' || decision === 'answered'
              ? 'checkCircle'
              : decision
                ? 'close'
                : 'minus'
          }
          size={13}
        />
        {decisionWords(decision)}
        {about && (
          <span
            className={
              questions || decision === 'answered'
                ? undefined
                : `mono ${list ? 'request-list' : files ? 'path' : ''}`
            }
            title={about}
          >
            {list ? listLines(words) : files ? <bdi dir="ltr">{words}</bdi> : words}
          </span>
        )}
      </div>
    );
  }
  // What the details hold beyond the target the card shows whole: a command's folder, a
  // patch, the call's other fields. Nothing, when they only repeat it.
  const more =
    event.details && event.details !== target
      ? target && event.details.startsWith(`${target}\n`)
        ? event.details.slice(target.length + 1).trimStart()
        : event.details
      : undefined;
  const list = target.includes('\n') && isList(event, target);
  const answers = questions ? draftAnswers(questions, drafts) : undefined;
  const answerable = !!questions && questionsAnswered(questions, answers!);
  // One question with one choice to make is answered by making it, as in Claude Code.
  const quick =
    questions?.length === 1 &&
    !questions[0].multiple &&
    !!questions[0].options?.length &&
    !questions[0].options.some((o) => o.preview);
  return (
    <div
      className={`request ${questions ? 'question' : ''}`}
      role="group"
      aria-label={
        questions
          ? t('エージェントからの質問', 'Question from the agent')
          : t('許可の要求', 'Permission request')
      }
    >
      {brain && (
        <span className="request-brain">
          <BrainTile space={brain} size={16} />
          {t(`${brain.name} agent から`, `From the ${brain.name} agent`)}
        </span>
      )}
      <strong className="request-title">
        <Icon name={questions ? 'question' : 'shield'} size={16} />
        {event.text}
      </strong>
      {target && (
        <div className={`request-target ${list ? 'request-list' : ''}`}>
          {list ? listLines(target) : target}
        </div>
      )}
      {questions?.map((q, index) => (
        <QuestionField
          key={q.id}
          question={q}
          number={questions.length > 1 ? index + 1 : undefined}
          draft={drafts[q.id] ?? emptyDraft}
          onChange={(draft) => setDrafts((all) => ({ ...all, [q.id]: draft }))}
          onPick={quick ? (label) => void reply(true, { [q.id]: label }) : undefined}
          onSubmit={() => {
            if (answerable) void reply(true, answers);
          }}
        />
      ))}
      {more && (
        <details
          className="request-details"
          // Opened, the details push the buttons down: they stay where they can be pressed.
          onToggle={(e) => {
            if (e.currentTarget.open) actions.current?.scrollIntoView({ block: 'nearest' });
          }}
        >
          <summary>{t('操作の詳細', 'Operation details')}</summary>
          <pre>{more}</pre>
        </details>
      )}
      <div className="request-actions" ref={actions}>
        <Button
          label={questions ? t('回答しない', 'Decline') : t('拒否', 'Deny')}
          disabled={sending}
          onClick={() => void reply(false)}
        />
        {(!quick || Object.values(drafts).some((draft) => draft.other)) && (
          <Button
            variant="primary"
            label={questions ? t('回答する', 'Answer') : t('今回のみ許可', 'Allow this time')}
            disabled={sending || (!!questions && !answerable)}
            onClick={() => void reply(true, answers)}
          />
        )}
      </div>
    </div>
  );
}

// The log's parts are memoised: a fragment of the reply still arriving changes
// one message, and the hundreds before it keep their rendered form. Each reads
// the language itself, since a language change reaches it through no prop.
const Step = memo(function Step({
  event,
  result,
  running,
  active,
  brain,
  asked,
}: {
  event: AgentEvent;
  /** The call's result, when the CLI reported it apart from the call. */
  result?: AgentEvent;
  running: boolean;
  /** Who takes it is at work: a step still waiting for its result is being taken. */
  active: boolean;
  /** The brain a sub-agent's step works in. */
  brain?: Space;
  /** What the CLI's own sub-agent that took the step was asked. */
  asked?: string;
}) {
  useLanguage();
  const base = useBaseFolder();
  const view = useMemo(() => stepView(event, result), [event, result]);
  const target = view.path ? pathsInside(view.target, brain?.root ?? base) : view.target;
  // Cut, one path keeps its end, the file's name; several keep the first.
  const one = view.path && !target.includes(' · ');
  // Done once its result came: a step that failed, or that its run ended before, is not.
  const pending = view.awaits && !result;
  const taking = running || (pending && active);
  const kept = (result ?? event).attachments;
  // A call still running has not seen its picture yet.
  const file = kept || pending ? undefined : pictureFile(view);
  // A picture is named by its step's words; a tool of an MCP server by the server and tool.
  const words = [
    view.verb.replace(
      /^mcp__(.+?)__(.+)$/,
      (_, server, tool) => `${server}: ${tool.replaceAll('_', ' ')}`,
    ),
    target,
  ]
    .filter(Boolean)
    .join(' ');
  const exit =
    view.exitCode === undefined
      ? ''
      : t(` · 終了コード ${view.exitCode}`, ` · exit code ${view.exitCode}`);
  return (
    <>
      <details className="step">
        <summary>
          <Icon
            name={taking ? 'loader' : view.failed || pending ? 'close' : 'checkCircle'}
            size={15}
            className={taking ? 'step-icon running' : 'step-icon'}
          />
          {brain && <BrainTile space={brain} size={14} className="step-brain" />}
          {asked !== undefined && (
            <span className="step-agent" title={asked}>
              <Icon name="users" size={13} />
            </span>
          )}
          <span className="step-verb">{view.verb}</span>
          {view.target && (
            <span className={`step-target ${one ? 'path' : ''}`} title={view.target}>
              {one ? <bdi dir="ltr">{target}</bdi> : target}
            </span>
          )}
        </summary>
        {view.call && <pre>{view.call}</pre>}
        {(result || view.output !== undefined || exit) && (
          <>
            <small className="step-result">
              {result?.cut
                ? t(
                    `結果（保存は先頭 1 MiB / ${(result.cut / 1048576).toFixed(1)} MiB）${exit}`,
                    `Result (first 1 MiB of ${(result.cut / 1048576).toFixed(1)} MiB kept)${exit}`,
                  )
                : t(`結果${exit}`, `Result${exit}`)}
            </small>
            {view.output && <pre>{view.output}</pre>}
          </>
        )}
      </details>
      {kept && (
        <KeptPictures attachments={kept} scopeId={event.scopeId} name={words} run={event.runId} />
      )}
      {file && <FilePicture path={file} name={words} run={event.runId} />}
    </>
  );
});

const Steps = memo(function Steps({
  steps,
  running,
  active,
  brains,
  asked,
}: {
  steps: LogStep[];
  /** The step among these being taken now, if any. */
  running?: AgentEvent;
  /** Their run goes on. */
  active: boolean;
  brains: Space[];
  asked?: ReadonlyMap<string, AgentRow>;
}) {
  return (
    <div className="steps">
      {steps.map(({ key, event, result }) => {
        const row = event.parent === undefined ? undefined : asked?.get(event.parent);
        return (
          <Step
            key={key}
            event={event}
            result={result}
            brain={brainOf(brains, event)}
            asked={asked && event.parent !== undefined ? (row?.label ?? '') : undefined}
            running={event === running}
            active={active && (!row || atWork(row))}
          />
        );
      })}
    </div>
  );
});

const Report = memo(function Report({
  event,
  brain,
  folded,
}: {
  event: AgentEvent;
  brain?: Space;
  /** In a conversation: its row, opening to its words. */
  folded?: boolean;
}) {
  useLanguage();
  // A vault agent's report names files in its vault; without one, the column's writer stands.
  const writer = useContext(PathBase);
  const from = brain
    ? t(`${brain.name} agent から`, `From the ${brain.name} agent`)
    : t('報告', 'Report');
  const words = (
    <PathBase.Provider value={event.delegate?.scopeId ?? writer}>
      <AgentMarkdown text={event.text} />
    </PathBase.Provider>
  );
  const state = event.delegate?.state ?? '';
  // A failure is not left behind a fold.
  if (folded && state !== 'failed')
    return (
      <LogFold
        className={`report ${state}`}
        label={from}
        marks={brain && <BrainTile space={brain} size={14} />}
      >
        {words}
      </LogFold>
    );
  return (
    <div className={`message report ${state}`}>
      <span className="report-from">
        {brain && <BrainTile space={brain} size={16} />}
        {from}
      </span>
      {words}
    </div>
  );
});

const Message = memo(function Message({
  event,
  live,
  action,
}: {
  event: AgentEvent;
  live: boolean;
  action?: ReactNode;
}) {
  return (
    <div className={`message ${event.type}`}>
      {event.type === 'done' && (
        <Icon name={event.outcome === 'completed' ? 'checkCircle' : 'close'} size={13} />
      )}
      {event.type === 'text' ? (
        <StreamingMarkdown text={event.text} live={live} />
      ) : (
        <span>
          {/* A run's end in the words its state has everywhere, whatever its record says. */}
          {event.type === 'done' && event.outcome
            ? runStateWords(outcomeState(event.outcome))
            : event.text}
        </span>
      )}
      {action}
    </div>
  );
});

/** What the person can do with a message of the log (ADR 017 D6). */
export interface LogActions {
  /** Edit one of the person's messages that started a run, and go on from before it. */
  edit?: (event: AgentEvent) => void;
  /** Put words that may not have arrived back in the composer, to be sent as a new message. */
  sendAgain?: (event: AgentEvent) => void;
  /** Copy the conversation through the end of a run into a new one. */
  fork?: (event: AgentEvent) => void;
  /** Why no edit or copy can be made now (a run or a queue), shown on the buttons. */
  blocked?: string;
  /** Stop one sub-session of the conversation, by its task (ADR 114). */
  stopSubSession?: (task: string) => void;
  /** Open the details of a run's work. With it the log is a conversation's own, without steps. */
  openWork?: OpenWork;
}

const none: Space[] = [];
const noSubSessions: readonly SubSession[] = [];
function brainOf(brains: Space[], event: AgentEvent) {
  return event.delegate
    ? brains.find((space) => space.scopeId === event.delegate!.scopeId)
    : undefined;
}

/**
 * One brain's conversation: the person's messages, and for each run the agent's words, a
 * row per sub-agent, its requests and how it ended, with one line for what it does now
 * (ADR 117). Where no details can be opened from it, as in those details themselves, it
 * lists the steps too, as a timeline. Items are keyed by their events, so the log keeps its
 * nodes — and the details the person opened — as new events arrive and the oldest leave.
 */
export const AgentLog = memo(function AgentLog({
  events,
  activeRun,
  brains = none,
  actions,
  editing,
  onError,
  opened,
  bare,
  asked,
  subSessions = noSubSessions,
}: {
  events: AgentEvent[];
  /** The conversation's sub-sessions at work now, or ended and not yet reported (ADR 114). */
  subSessions?: readonly SubSession[];
  /** The message in the composer to be edited, marked here. */
  editing?: string;
  /** A replaced exchange, opened. */
  opened?: boolean;
  /** The details of a run: what it changed is under its reply, and not again here. */
  bare?: boolean;
  /** The sub-agents of the run, to tell whose step is whose. */
  asked?: ReadonlyMap<string, AgentRow>;
  /** The run still in progress, whose latest step is the one being taken. */
  activeRun?: string;
  /** The brains your AI hands work to, for their names and tiles. */
  brains?: Space[];
  actions?: LogActions;
  onError: (e: unknown) => void;
}) {
  useLanguage();
  // Which group each step was shown in, so a group outlives its first step.
  const groups = useRef(new Map<string, string>());
  const quiet = !!actions?.openWork;
  const items = useMemo(
    () =>
      quiet
        ? quietItems(events, activeRun, subSessions)
        : logItems(events, activeRun, groups.current, opened, subSessions),
    [events, activeRun, opened, quiet, subSessions],
  );
  const last = events.at(-1);
  // The newest event of the run in progress: a step being taken, or a reply still arriving.
  const current = last && activeRun && last.runId === activeRun ? last : undefined;
  // The person's messages that started a run: the ones a rewind can go back to.
  const starts = useMemo(() => {
    const seen = new Set<string>();
    const ids = new Set<string>();
    for (const event of events)
      if (event.role === 'user' && !event.delegate && !seen.has(event.runId)) {
        seen.add(event.runId);
        ids.add(event.id!);
      } else seen.add(event.runId);
    return ids;
  }, [events]);
  // The note each run was asked about, beside which a page in its reply is kept.
  const notes = useMemo(
    () =>
      new Map(
        events.flatMap((event) => {
          const note = event.about?.find((file) => file.kind === 'note');
          return note && note.scopeId === event.scopeId ? [[event.runId, note.path]] : [];
        }),
      ),
    [events],
  );
  // A run's own words, to tell what of its changes they already draw.
  const replyOf = (runId: string) =>
    items
      .map((item) =>
        (item.kind === 'report' || (item.kind === 'message' && item.event.type === 'text')) &&
        item.event.runId === runId
          ? item.event.text
          : '',
      )
      .filter(Boolean)
      .join('\n\n');
  const show = (item: LogItem): ReactNode => {
    switch (item.kind) {
      case 'user':
        return (
          <Fragment key={item.key}>
            <div
              className="message user"
              data-editing={(!!editing && item.event.id === editing) || undefined}
            >
              <MessageAttachments attachments={item.event.attachments} onError={onError} />
              <span>{item.event.text}</span>
              {actions?.edit && starts.has(item.event.id!) && !item.event.unconfirmed && (
                <button
                  type="button"
                  className="message-action edit"
                  aria-label={t(
                    'この指示を編集してやり直す',
                    'Edit this message and go on from it',
                  )}
                  title={
                    actions.blocked ??
                    t(
                      'この指示を編集して、ここから会話をやり直します',
                      'Edit this message and go on from here',
                    )
                  }
                  disabled={!!actions.blocked}
                  onClick={() => actions.edit!(item.event)}
                >
                  <Icon name="penLine" size={12} />
                </button>
              )}
            </div>
            {item.event.unconfirmed && (
              <div className="message-unconfirmed">
                <Icon name="question" size={13} />
                <span>{mayNotHaveArrived()}</span>
                {actions?.sendAgain && (
                  <Button
                    variant="ghost"
                    label={t('もう一度送る', 'Send again')}
                    onClick={() => actions.sendAgain!(item.event)}
                  />
                )}
              </div>
            )}
            {item.event.about && <MessageAbout about={item.event.about} />}
          </Fragment>
        );
      case 'redone':
        return (
          <RedoneRun key={item.key} files={item.files.length}>
            <AgentLog events={item.events} brains={brains} onError={onError} opened />
          </RedoneRun>
        );
      case 'label':
        return (
          <div className="agent-label" key={item.key}>
            <Icon name="agent" size={12} />
            {item.event.agent ? agentNames[item.event.agent] : 'AI'}
          </div>
        );
      case 'tasks':
        return (
          <TaskList
            key={item.key}
            tasks={item.tasks}
            brains={brains}
            live={subSessions}
            onStop={actions?.stopSubSession}
          />
        );
      case 'agents': {
        const list = {
          tasks: item.rows,
          brains,
          live: subSessions,
          onOpen: actions?.openWork,
        };
        return item.past ? (
          <PastTasks key={item.key} {...list} />
        ) : (
          <TaskList key={item.key} {...list} onStop={actions?.stopSubSession} />
        );
      }
      case 'interim':
        return (
          <LogFold
            key={item.key}
            label={t(
              `途中 ${item.count} 件`,
              `${item.count} earlier ${item.count === 1 ? 'message' : 'messages'}`,
            )}
          >
            {item.items.map(show)}
          </LogFold>
        );
      case 'live':
        return (
          <LiveLine
            key={item.key}
            event={item.event}
            at={item.at}
            onOpen={() => actions?.openWork?.(item.runId)}
          />
        );
      case 'report':
        return (
          <Report
            key={item.key}
            event={item.event}
            brain={brainOf(brains, item.event)}
            folded={quiet}
          />
        );
      case 'steps':
        return (
          <Steps
            key={item.key}
            steps={item.steps}
            running={
              current?.type === 'tool' && item.steps.some((step) => step.event === current)
                ? current
                : undefined
            }
            active={!!activeRun && item.steps[0].event.runId === activeRun}
            brains={brains}
            asked={asked}
          />
        );
      case 'request':
        return (
          <AgentRequest
            key={item.key}
            event={item.event}
            ended={item.ended}
            closed={item.closed}
            brain={brainOf(brains, item.event)}
            onError={onError}
          />
        );
      case 'message':
        return (
          <Fragment key={item.key}>
            {item.event.changes && !bare && (
              <RunChanges
                changes={item.event.changes}
                reply={replyOf(item.event.runId)}
                // Of what a rewind replaced, nothing can be acted on (ADR 106).
                scopeId={actions && item.event.scopeId}
                runId={item.event.runId}
                onError={onError}
              />
            )}
            <ReplyNote.Provider value={notes.get(item.event.runId)}>
              <Message
                event={item.event}
                live={item.event.type === 'text' && item.event === current}
                action={
                  <>
                    {item.steps && actions?.openWork && (
                      <button
                        type="button"
                        className="message-action work"
                        onClick={() => actions.openWork!(item.event.runId)}
                      >
                        {t('作業の詳細', 'Work details')}
                      </button>
                    )}
                    {actions?.fork &&
                      item.event.type === 'done' &&
                      item.event.runId !== activeRun && (
                        <button
                          type="button"
                          className="message-action fork"
                          aria-label={t('ここから分岐', 'Branch from here')}
                          title={t(
                            'ここまでの会話を新しい会話として複製します',
                            'Copies the conversation up to here into a new conversation',
                          )}
                          onClick={() => actions.fork!(item.event)}
                        >
                          <Icon name="branch" size={12} />
                          {t('ここから分岐', 'Branch from here')}
                        </button>
                      )}
                  </>
                }
              />
            </ReplyNote.Provider>
          </Fragment>
        );
    }
  };
  return (
    <>
      {items.map(show)}
      {/* What a sub-session at work asks the person, answered here as in its own conversation. */}
      {subSessions.flatMap((sub) =>
        (sub.requests ?? []).map((event) => (
          <AgentRequest
            key={`sub-${event.requestId}`}
            event={event}
            ended={false}
            brain={brains.find((space) => space.scopeId === sub.scopeId)}
            onError={onError}
          />
        )),
      )}
    </>
  );
});
