import type { ReactNode } from 'react';
import { t } from '../domain/i18n';
import { outcomeState, runStateWords } from '../domain/run-state';
import type { PlacedTask, ResultPlace } from '../domain/task';
import { agentNames, type Space } from '../domain/types';
import type { WorkLogEntry } from '../domain/work-log';
import { AgentMarkdown } from './AgentLog';
import { IconButton, NONE } from './controls';
import { shortWhen } from './display';
import { ErrorMessage } from './ErrorMessage';
import { Icon, type IconName } from './Icon';
import { Crumbs } from './NoteBar';
import { fileIcon } from './PageMark';
import { placeWords } from './result-place';
import { StageView } from './StageView';
import { useAction } from './useAction';
import { useResource } from './useResource';
import './sandbox.css';

const host = window.irori;
const more = (count?: number) =>
  count ? <li className="task-log-more">{t(`ほか ${count} 件`, `${count} more`)}</li> : null;

/** A file the log names, opened where it is. */
function Place({
  to,
  vaults,
  here,
  onOpen,
}: {
  to: ResultPlace;
  vaults: Space[];
  here?: string;
  onOpen?: (to: ResultPlace) => void;
}) {
  const words = placeWords(to, vaults, here);
  const known = vaults.some((space) => space.scopeId === to.scopeId);
  return (
    <button
      type="button"
      className="task-log-file"
      title={words.full}
      disabled={!known || !onOpen}
      onClick={() => onOpen?.(to)}
    >
      <Icon name={fileIcon(to.path)} size={13} />
      <bdi dir="ltr">{words.short}</bdi>
    </button>
  );
}

/** One entry of the log: when, what, and the files it names. */
function Entry({
  at,
  icon,
  name,
  aside,
  failed = false,
  children,
}: {
  at: string;
  icon: IconName;
  name: ReactNode;
  aside?: ReactNode;
  failed?: boolean;
  children?: ReactNode;
}) {
  return (
    <li className={`task-log-entry${failed ? ' failed' : ''}`}>
      <Icon name={icon} size={15} />
      <div>
        <p className="task-log-line">
          <strong>{name}</strong>
          {aside && <span>{aside}</span>}
          <time dateTime={at}>{shortWhen(at)}</time>
        </p>
        {children}
      </div>
    </li>
  );
}

/**
 * What was done for a task, as its work log has it (ADR 112 decision 9), oldest first:
 * the requests with what they saved, the results, its closing and what it came to.
 */
export function TaskLogView({
  held,
  vaults,
  here,
  onOpenFile,
  onClose,
}: {
  held: PlacedTask;
  vaults: Space[];
  here?: string;
  onOpenFile: (place: ResultPlace) => void;
  onClose: () => void;
}) {
  const { scopeId, workspaceId, task } = held;
  const read = useResource(
    () => host.taskLog(scopeId, task.id, workspaceId),
    [scopeId, workspaceId, task.id],
    { interval: 15000 },
  );
  const { error, run } = useAction();
  const space = vaults.find((item) => item.scopeId === scopeId);
  const title = t('ログ', 'Log');
  const entry = (item: WorkLogEntry, key: number) => {
    const place = (to: ResultPlace, gone = false) => (
      <Place to={to} vaults={vaults} here={here} onOpen={gone ? undefined : onOpenFile} />
    );
    switch (item.type) {
      case 'run':
        return (
          <Entry
            key={key}
            at={item.at}
            icon={item.origin === 'routine' ? 'routine' : 'comment'}
            name={item.session.title || NONE}
            failed={item.outcome === 'failed'}
            aside={
              <>
                {agentNames[item.session.agent]}
                {item.outcome !== 'completed' && ` · ${runStateWords(outcomeState(item.outcome))}`}
              </>
            }
          >
            {item.request.trim() !== item.session.title.trim() && (
              <p className="task-log-request" title={item.request}>
                {item.request}
              </p>
            )}
            {!!item.changes.length && (
              <ul className="task-log-files">
                {item.changes.map((change) => (
                  <li key={`${change.scopeId}:${change.path}`} className={change.kind}>
                    {place(change, change.kind === 'deleted')}
                  </li>
                ))}
                {more(item.more?.changes)}
              </ul>
            )}
          </Entry>
        );
      case 'destination':
        return (
          <Entry key={key} at={item.at} icon="arrow" name={item.file}>
            <ul className="task-log-files">
              <li>{place(item.to, true)}</li>
            </ul>
          </Entry>
        );
      case 'taken-out':
        return (
          <Entry
            key={key}
            at={item.at}
            icon="takeOut"
            name={item.file ?? item.to.path.slice(item.to.path.lastIndexOf('/') + 1)}
            aside={
              item.by === 'person' ? t('取り出し', 'Taken out') : t('保存', 'Saved by the agent')
            }
          >
            <ul className="task-log-files">
              <li>{place(item.to)}</li>
            </ul>
          </Entry>
        );
      case 'closed':
        return (
          <Entry
            key={key}
            at={item.at}
            icon="checkCircle"
            name={t('タスクを閉じました', 'The task was closed')}
          />
        );
      case 'summary':
        return (
          <Entry key={key} at={item.at} icon="file" name={t('要約', 'Summary')}>
            <div className="task-log-summary">
              <AgentMarkdown text={item.text} />
            </div>
          </Entry>
        );
      case 'deleted':
        return (
          <Entry
            key={key}
            at={item.at}
            icon="trash"
            name={t('Sandbox を消しました', 'The Sandbox was deleted')}
          >
            {!!item.files.length && (
              <ul className="task-log-files gone">
                {item.files.map((file) => (
                  <li key={file} title={file}>
                    {file}
                  </li>
                ))}
                {more(item.more)}
              </ul>
            )}
          </Entry>
        );
    }
  };
  return (
    <StageView
      label={title}
      className="task-log"
      onClose={onClose}
      crumbs={
        <Crumbs
          space={space}
          items={[{ icon: 'sandbox', label: task.title }]}
          here={title}
          hereIcon="history"
        />
      }
      actions={
        read.data?.file && (
          <IconButton
            label={t('ログのファイルを開く', 'Open the log file')}
            icon={<Icon name="external" size={15} />}
            onClick={() => void run(() => host.openTaskLog(scopeId, task.id, workspaceId))}
          />
        )
      }
    >
      <div className="task-log-body">
        <h1>{task.title}</h1>
        {(error || read.error) && <ErrorMessage text={error || read.error!} />}
        {read.data && !read.data.entries.length && <p className="hint">{NONE}</p>}
        <ol>{read.data?.entries.map(entry)}</ol>
        {!!read.data?.damaged && (
          <p className="hint">
            {t(
              `読み取れない記録: ${read.data.damaged} 件`,
              `Entries that do not read: ${read.data.damaged}`,
            )}
          </p>
        )}
      </div>
    </StageView>
  );
}
