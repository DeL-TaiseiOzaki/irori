import { useEffect, useId, useRef, useState } from 'react';
import { Spinner } from '@astryxdesign/core/Spinner';
import { t } from '../domain/i18n';
import { resultOf, type ResultPlace } from '../domain/task';
import type { Space } from '../domain/types';
import { BrainTile } from './BrainTile';
import { Dialog } from './Dialog';
import { errorText } from './ErrorMessage';
import { Icon } from './Icon';
import { Button } from './controls';
import { fileIcon } from './PageMark';
import { firstPlace, placeWords } from './result-place';
import { useAction } from './useAction';
import { useResource } from './useResource';
import type { TakeOut } from './SandboxFrame';
import type { HeldSandbox } from './useSandboxes';

const host = window.irori;
const baseName = (file: string) => file.slice(file.lastIndexOf('/') + 1);
const folderOf = (file: string) => file.slice(0, Math.max(0, file.lastIndexOf('/')));

/** A place as it is being chosen: in which vault, and the path there once one is known. */
type Chosen = Pick<ResultPlace, 'scopeId'> & { path?: string };

/** A place in a vault: which one, when there are several, and the path there. */
function PlaceFields({
  name,
  place,
  vaults,
  label,
  disabled = false,
  autoFocus = false,
  onChange,
}: {
  /** The file's own name, for the place offered first. */
  name: string;
  place: Chosen;
  vaults: Space[];
  label: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onChange: (place: Chosen) => void;
}) {
  const list = useId();
  const { scopeId, path = '' } = place;
  const folder = folderOf(path);
  const open = place.path === undefined;
  useEffect(() => {
    const space = open && vaults.find((item) => item.scopeId === scopeId);
    if (!space) return;
    let current = true;
    void firstPlace(space, name)
      .catch(() => ({ scopeId, path: name }))
      .then((first) => current && onChange(first));
    return () => {
      current = false;
    };
  }, [scopeId, open]);
  // The folders beside what is typed, each offered with the file's name in it.
  const folders = useResource(
    () => host.entries(scopeId, folder).catch(() => []),
    [scopeId, folder],
  );
  return (
    <span className="sandbox-place-fields">
      {vaults.length > 1 && (
        <select
          aria-label={t('vault', 'Vault')}
          value={scopeId}
          disabled={disabled}
          onChange={(event) => onChange({ scopeId: event.target.value })}
        >
          {vaults.map((space) => (
            <option key={space.scopeId} value={space.scopeId}>
              {space.name}
            </option>
          ))}
        </select>
      )}
      <input
        aria-label={label}
        value={path}
        list={list}
        disabled={disabled}
        autoFocus={autoFocus}
        spellCheck={false}
        required
        onChange={(event) => onChange({ scopeId, path: event.target.value })}
      />
      <datalist id={list}>
        {folders.data
          ?.filter((entry) => entry.directory && !entry.blocked && entry.layer !== 'schema')
          .map((entry) => (
            <option key={entry.path} value={`${entry.path}/${name}`} />
          ))}
      </datalist>
    </span>
  );
}

/** What is typed as a path inside the vault: no slash before it. */
const typed = ({ scopeId, path = '' }: Chosen): ResultPlace => ({
  scopeId,
  path: path.trim().replace(/^\/+/, ''),
});

/** Where a file leaves the Sandbox to, when its agent named no place or the person wants another. */
export function TakeOutDialog({
  file,
  directory,
  vaults,
  named,
  onTake,
  onClose,
}: {
  file: string;
  directory: boolean;
  vaults: Space[];
  named?: ResultPlace;
  onTake: (to: ResultPlace) => Promise<void>;
  onClose: () => void;
}) {
  const [place, setPlace] = useState<Chosen>(named ?? { scopeId: vaults[0].scopeId });
  const { busy, error, setError, run } = useAction();
  const title = t('取り出す', 'Take out');
  return (
    <Dialog label={title} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void run(() => onTake(typed(place)));
        }}
      >
        <h2>{title}</h2>
        <p className="sandbox-from" title={file}>
          <Icon name={directory ? 'folder' : fileIcon(file)} size={14} />
          {file}
        </p>
        <label>
          {t('取り出す先', 'Destination')}
          <PlaceFields
            name={baseName(file)}
            place={place}
            vaults={vaults}
            label={t('取り出す先', 'Destination')}
            disabled={busy}
            autoFocus
            onChange={(next) => {
              setPlace(next);
              setError('');
            }}
          />
        </label>
        {error && (
          <p className="entry-error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            onClick={onClose}
          />
          <Button type="submit" variant="primary" size="md" label={title} disabled={busy} />
        </div>
      </form>
    </Dialog>
  );
}

interface Row {
  held: HeldSandbox;
  file: string;
  directory: boolean;
  named?: ResultPlace;
}
const keyOf = ({ held, file }: Pick<Row, 'held' | 'file'>) =>
  `${held.scopeId}:${held.task.id}:${file}`;

/**
 * What is still in a Sandbox, as the person decides of it while closing the task: every file
 * a destination was named for, and what else stands at the top, a folder as one.
 */
function rowsOf(held: HeldSandbox): Row[] {
  const named = held.files.filter((file) => {
    const result = resultOf(held.task, file.path);
    return result?.to && !result.taken;
  });
  return held.files
    .filter(
      (file) =>
        named.includes(file) ||
        (!file.path.includes('/') &&
          !named.some((other) => other.path.startsWith(`${file.path}/`))),
    )
    .map((file) => ({
      held,
      file: file.path,
      directory: file.directory,
      named: named.includes(file) ? resultOf(held.task, file.path)!.to : undefined,
    }));
}

type Choice = 'leave' | 'named' | 'other';

/**
 * Closes a task (ADR 112 decision 6). What its agent named no place for, it is asked as this
 * opens; the person confirms or corrects, the files move, and the task is closed. What is
 * left stays in the Sandbox until its time.
 */
export function CloseTaskDialog({
  own,
  parts,
  vaults,
  here,
  onTakeOut,
  onClosed,
  onClose,
}: {
  own: HeldSandbox;
  parts: HeldSandbox[];
  vaults: Space[];
  here?: string;
  onTakeOut: TakeOut;
  onClosed: () => void;
  onClose: () => void;
}) {
  const rows = [own, ...parts].flatMap(rowsOf);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [others, setOthers] = useState<Record<string, Chosen>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useAction();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    const open = [own, ...parts].filter((held) => rowsOf(held).some((row) => !row.named));
    if (!open.length) return;
    setAsking(true);
    // One that cannot be asked now leaves the choice to the person, as it is.
    void Promise.allSettled(
      open.map((held) => host.proposeDestinations(held.scopeId, held.task.id, held.workspaceId)),
    ).then(() => setAsking(false));
  }, []);
  const choiceOf = (row: Row): Choice => choices[keyOf(row)] ?? (row.named ? 'named' : 'leave');
  const placeOf = (row: Row): Chosen =>
    others[keyOf(row)] ??
    row.named ?? {
      scopeId: (vaults.find((item) => item.scopeId === row.held.scopeId) ?? vaults[0]).scopeId,
    };
  const title = t('タスクを閉じる', 'Close the task');
  async function submit() {
    const problems: Record<string, string> = {};
    setFailed({});
    for (const row of rows) {
      const choice = choiceOf(row);
      if (choice === 'leave') continue;
      const { held, file } = row;
      const to = choice === 'named' ? row.named! : typed(placeOf(row));
      try {
        await onTakeOut(held, file, to);
      } catch (reason) {
        problems[keyOf(row)] = errorText(reason);
      }
    }
    setFailed(problems);
    // What could not be taken out is the person's to settle before the task is closed.
    if (Object.keys(problems).length) return;
    await host.closeTask(own.scopeId, own.task.id, own.workspaceId);
    onClosed();
    onClose();
  }
  return (
    <Dialog label={title} busy={busy} onClose={onClose}>
      <form
        className="modal sandbox-close"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void run(submit);
        }}
      >
        <h2>{title}</h2>
        {!!rows.length && (
          <ul className="sandbox-close-rows">
            {rows.map((row) => {
              const key = keyOf(row);
              const choice = choiceOf(row);
              const words = row.named && placeWords(row.named, vaults, here);
              const space =
                row.held !== own && vaults.find((item) => item.scopeId === row.held.scopeId);
              return (
                <li key={key}>
                  <div className="sandbox-close-row">
                    <span className="sandbox-close-file" title={row.file}>
                      {space && <BrainTile space={space} size={16} lamps={false} />}
                      <Icon name={row.directory ? 'folder' : fileIcon(row.file)} size={14} />
                      <span>{row.file}</span>
                    </span>
                    <Icon name="arrow" size={13} />
                    <select
                      aria-label={t(`${row.file} の取り出す先`, `Destination of ${row.file}`)}
                      value={choice}
                      disabled={busy}
                      onChange={(event) =>
                        setChoices((all) => ({ ...all, [key]: event.target.value as Choice }))
                      }
                    >
                      <option value="leave">{t('取り出さない', 'Leave it')}</option>
                      {words && (
                        <option value="named">
                          {row.named!.scopeId === here ? row.named!.path : words.full}
                        </option>
                      )}
                      <option value="other">{t('別の場所…', 'Elsewhere…')}</option>
                    </select>
                  </div>
                  {choice === 'other' && (
                    <PlaceFields
                      name={baseName(row.file)}
                      place={placeOf(row)}
                      vaults={vaults}
                      label={t(`${row.file} を置く場所`, `Where ${row.file} goes`)}
                      disabled={busy}
                      autoFocus
                      onChange={(place) => setOthers((all) => ({ ...all, [key]: place }))}
                    />
                  )}
                  {failed[key] && (
                    <p className="entry-error" role="alert">
                      {failed[key]}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {error && (
          <p className="entry-error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          {asking && (
            <span className="sandbox-asking" role="status">
              <Spinner size="sm" aria-hidden />
              {t('取り出す先を聞いています…', 'Asking for destinations…')}
            </span>
          )}
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            onClick={onClose}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={t('閉じる', 'Close')}
            disabled={busy}
          />
        </div>
      </form>
    </Dialog>
  );
}
