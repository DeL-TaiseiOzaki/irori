import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { t } from '../domain/i18n';
import { agentIds, agentNames, type AgentId } from '../domain/types';
import { agentAccessOptions } from '../domain/agent-access';
import {
  iroriStepNotice,
  routineKey,
  stepAccessLabel,
  type Routine,
  type RoutineRef,
  type SecretList,
} from '../domain/routines';
import {
  agentDraft,
  createsRoutine,
  draftFromYaml,
  formProblems,
  parseRoutine,
  routineSteps,
  runDraft,
  yamlFromDraft,
  type AgentDraft,
  type RoutineDraft,
  type RunDraft,
  type StepDraft,
} from '../domain/routine-file';
import { Dialog } from './Dialog';
import { errorText } from './ErrorMessage';
import { Icon } from './Icon';
import { Button, IconButton, Segmented } from './controls';
import { secretInput, validSecretName } from './RoutineKeys';
import { useAction } from './useAction';
import { useResource } from './useResource';

const host = window.irori;

/** A routine the editor opens, or the places a new one can go. */
export type EditorTarget =
  | { kind: 'create'; owners: { id: string; name: string; kind: Routine['owner'] }[] }
  | { kind: 'edit'; ref: RoutineRef; name: string; owner: Routine['owner']; path?: string };

/** What stops the routine at one of the form's fields: its attributes, and the words beside it. */
type FieldCheck = {
  attributes: { 'aria-invalid'?: true; 'aria-describedby'?: string };
  onBlur: () => void;
  note: ReactNode;
};

/** One of a few choices as pressed buttons. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <span className="routine-choice" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </span>
  );
}

/** The secrets a `run` step receives: stored ones checked, missing ones entered here. */
function StepSecrets({
  names,
  list,
  onChange,
  onEnter,
}: {
  names: string[];
  list?: SecretList;
  onChange: (names: string[]) => void;
  onEnter: (name: string) => void;
}) {
  const [adding, setAdding] = useState('');
  const options = useId();
  const add = () => {
    if (!validSecretName(adding) || names.includes(adding)) return;
    onChange([...names, adding]);
    setAdding('');
  };
  return (
    <div className="routine-draft-secrets" role="group" aria-label={t('シークレット', 'Secrets')}>
      <Icon name="lock" size={13} />
      {names.map((name) => {
        const kept = list?.names.includes(name);
        return (
          <span key={name} className={`routine-chip ${kept ? 'kept' : 'missing'}`}>
            <span className="mono">{name}</span>
            {kept ? (
              <span role="img" aria-label={t('保存済み', 'Stored')} title={t('保存済み', 'Stored')}>
                <Icon name="check" size={12} />
              </span>
            ) : (
              list?.available && (
                <button type="button" onClick={() => onEnter(name)}>
                  {t('値を入力', 'Enter value')}
                </button>
              )
            )}
            <button
              type="button"
              className="routine-chip-remove"
              aria-label={t(`${name} を外す`, `Remove ${name}`)}
              onClick={() => onChange(names.filter((item) => item !== name))}
            >
              <Icon name="close" size={11} />
            </button>
          </span>
        );
      })}
      <input
        className="mono"
        aria-label={t('シークレットの名前', 'Secret name')}
        list={options}
        maxLength={64}
        placeholder={t('名前を追加', 'Add a name')}
        autoComplete="off"
        spellCheck={false}
        value={adding}
        onChange={(event) => setAdding(secretInput(event.target.value))}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          add();
        }}
      />
      <datalist id={options}>
        {list?.names
          .filter((name) => !names.includes(name))
          .map((name) => (
            <option key={name} value={name} />
          ))}
      </datalist>
      <Button
        type="button"
        label={t('追加', 'Add')}
        disabled={!validSecretName(adding) || names.includes(adding) || names.length >= 20}
        onClick={add}
      />
    </div>
  );
}

function RunFields({
  step,
  files,
  secrets,
  check,
  onChange,
  onEnterSecret,
}: {
  step: RunDraft;
  files: string[];
  secrets?: SecretList;
  check: (key: string) => FieldCheck;
  onChange: (step: RunDraft) => void;
  onEnterSecret: (name: string) => void;
}) {
  const options = useId();
  const mode = step.file !== undefined ? 'file' : 'command';
  const run = check('run');
  return (
    <>
      <div className="routine-draft-run">
        <Choice
          label={t('実行するもの', 'What runs')}
          value={mode}
          options={[
            { value: 'command', label: t('コマンド', 'Command') },
            { value: 'file', label: t('ファイル', 'File') },
          ]}
          onChange={(next) =>
            onChange(
              next === 'file'
                ? { ...step, file: files[0] ?? '', command: undefined }
                : { ...step, file: undefined, command: '' },
            )
          }
        />
        {mode === 'command' ? (
          <input
            className="mono"
            aria-label={t('コマンド', 'Command')}
            placeholder="gh api notifications"
            spellCheck={false}
            value={step.command ?? ''}
            onChange={(event) => onChange({ ...step, command: event.target.value })}
            onBlur={run.onBlur}
            {...run.attributes}
          />
        ) : (
          <>
            <input
              className="mono"
              aria-label={t('ファイル', 'File')}
              placeholder="fetch.js"
              list={options}
              spellCheck={false}
              value={step.file ?? ''}
              onChange={(event) => onChange({ ...step, file: event.target.value })}
              onBlur={run.onBlur}
              {...run.attributes}
            />
            <datalist id={options}>
              {files.map((file) => (
                <option key={file} value={file} />
              ))}
            </datalist>
          </>
        )}
      </div>
      {run.note}
      <StepSecrets
        names={step.secrets}
        list={secrets}
        onChange={(names) => onChange({ ...step, secrets: names })}
        onEnter={onEnterSecret}
      />
      {check('secrets').note}
    </>
  );
}

function AgentFields({
  step,
  owner,
  vaults,
  check,
  onChange,
}: {
  step: AgentDraft;
  owner: Routine['owner'];
  vaults: string[];
  check: (key: string) => FieldCheck;
  onChange: (step: AgentDraft) => void;
}) {
  const prompt = check('prompt');
  const handedTo = check('vaults');
  const cli = check('cli');
  const access = check('access');
  const model = check('model');
  const accesses = step.cli ? agentAccessOptions(step.cli) : (['default', 'full-access'] as const);
  const handed = step.vaults === undefined ? 'none' : step.vaults === 'all' ? 'all' : 'some';
  const named = Array.isArray(step.vaults) ? step.vaults : [];
  const choices = [...new Set([...vaults, ...named])];
  return (
    <>
      <textarea
        aria-label={t('エージェントへの指示', 'Instruction to the agent')}
        placeholder={t('エージェントへの指示', 'Instruction to the agent')}
        rows={4}
        value={step.prompt}
        onChange={(event) => onChange({ ...step, prompt: event.target.value })}
        onBlur={prompt.onBlur}
        {...prompt.attributes}
      />
      {prompt.note}
      <div className="routine-draft-options">
        {owner === 'irori' && (
          <label>
            {t('渡す vault', 'Vaults')}
            <select
              value={handed}
              {...handedTo.attributes}
              onChange={(event) => {
                const next = event.target.value;
                onChange({
                  ...step,
                  vaults: next === 'none' ? undefined : next === 'all' ? 'all' : named,
                });
              }}
            >
              <option value="none">{t('なし', 'None')}</option>
              <option value="all">{t('すべて', 'All')}</option>
              <option value="some" disabled={!choices.length}>
                {t('選ぶ', 'Choose')}
              </option>
            </select>
          </label>
        )}
        {owner === 'vault' && (
          <label>
            {t('アクセス', 'Access')}
            <select
              value={step.access}
              {...access.attributes}
              onChange={(event) =>
                onChange({ ...step, access: event.target.value as AgentDraft['access'] })
              }
            >
              {accesses.map((access) => (
                <option key={access} value={access}>
                  {stepAccessLabel({ agent: owner, access, cli: step.cli })}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          CLI
          <select
            value={step.cli ?? ''}
            {...cli.attributes}
            onChange={(event) => {
              const cli = (event.target.value || undefined) as AgentId | undefined;
              // A CLI without full access takes the standard mode.
              const access =
                cli && !agentAccessOptions(cli).includes(step.access) ? 'default' : step.access;
              onChange({ ...step, cli, access, model: cli ? step.model : undefined });
            }}
          >
            <option value="">{t('パネルの選択', "The panel's")}</option>
            {agentIds.map((id) => (
              <option key={id} value={id}>
                {agentNames[id]}
              </option>
            ))}
          </select>
        </label>
        {step.cli && (
          <label>
            {t('モデル', 'Model')}
            <input
              className="mono"
              spellCheck={false}
              value={step.model ?? ''}
              onChange={(event) => onChange({ ...step, model: event.target.value || undefined })}
              onBlur={model.onBlur}
              {...model.attributes}
            />
          </label>
        )}
      </div>
      {access.note}
      {cli.note}
      {model.note}
      {owner === 'irori' && <p className="routine-access">{iroriStepNotice()}</p>}
      {handed === 'some' && (
        <div className="routine-draft-vaults" role="group" aria-label={t('渡す vault', 'Vaults')}>
          {choices.map((name) => (
            <CheckboxInput
              key={name}
              className="routine-chip"
              label={name}
              value={named.includes(name)}
              onChange={(checked) =>
                onChange({
                  ...step,
                  vaults: checked ? [...named, name] : named.filter((item) => item !== name),
                })
              }
            />
          ))}
        </div>
      )}
      {handedTo.note}
    </>
  );
}

function StepCard({
  index,
  count,
  step,
  owner,
  vaults,
  files,
  secrets,
  check,
  onChange,
  onMove,
  onRemove,
  onEnterSecret,
}: {
  index: number;
  count: number;
  step: StepDraft;
  owner: Routine['owner'];
  vaults: string[];
  files: string[];
  secrets?: SecretList;
  /** A field of this step by its key in `routine.yaml`, or the step as a whole by none. */
  check: (key?: string) => FieldCheck;
  onChange: (step: StepDraft) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onEnterSecret: (name: string) => void;
}) {
  const label = t(`ステップ ${index + 1}`, `Step ${index + 1}`);
  return (
    <li className={`routine-draft-step ${step.kind}`} aria-label={label}>
      <div className="routine-draft-step-head">
        <span className="routine-step-number">{index + 1}</span>
        <Icon
          name={step.kind === 'agent' ? 'agent' : 'terminal'}
          size={13}
          className={step.kind === 'agent' ? 'routine-step-agent' : undefined}
        />
        <strong>
          {step.kind === 'run'
            ? t('プログラム', 'Program')
            : owner === 'irori'
              ? 'irori agent'
              : 'vault agent'}
        </strong>
        <span className="routine-space" />
        <IconButton
          type="button"
          label={t(`${label}を上へ`, `Move ${label} up`)}
          icon={<Icon name="up" size={13} />}
          data-step-action="up"
          disabled={index === 0}
          onClick={() => onMove(-1)}
        />
        <IconButton
          type="button"
          label={t(`${label}を下へ`, `Move ${label} down`)}
          icon={<Icon name="down" size={13} />}
          data-step-action="down"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
        />
        <IconButton
          type="button"
          label={t(`${label}を削除`, `Delete ${label}`)}
          icon={<Icon name="trash" size={13} />}
          data-step-action="remove"
          onClick={onRemove}
        />
      </div>
      {step.kind === 'run' ? (
        <RunFields
          step={step}
          files={files}
          secrets={secrets}
          check={check}
          onChange={onChange}
          onEnterSecret={onEnterSecret}
        />
      ) : (
        <AgentFields step={step} owner={owner} vaults={vaults} check={check} onChange={onChange} />
      )}
      {check().note}
    </li>
  );
}

/** The name a `routine.yaml` gives, for a routine made from its text. */
function nameIn(text: string) {
  const read = draftFromYaml(text);
  return 'draft' in read ? read.draft.name.trim() : '';
}

/**
 * Makes a routine or edits its `routine.yaml`: a form of its steps, or the text
 * itself. A save names the version it read; the form keeps the text's comments.
 */
export function RoutineEditor({
  target,
  vaults,
  secrets,
  onEnterSecret,
  onClose,
  onSaved,
  onDeleted,
}: {
  target: EditorTarget;
  /** The workspace's vaults, by name, for the irori agent's steps. */
  vaults: string[];
  secrets?: SecretList;
  onEnterSecret: (name: string) => void;
  onClose: () => void;
  onSaved: (ref: RoutineRef) => void;
  onDeleted: (ref: RoutineRef) => void;
}) {
  const editing = target.kind === 'edit' ? target : undefined;
  const source = useResource(
    () => (editing ? host.routineSource(editing.ref) : Promise.resolve(undefined)),
    [editing ? routineKey(editing.ref) : 'new'],
  );
  const [owner, setOwner] = useState(target.kind === 'create' ? target.owners[0]?.id : undefined);
  const kind =
    target.kind === 'edit'
      ? target.owner
      : (target.owners.find((item) => item.id === owner)?.kind ?? 'irori');
  // The text the form was read from, so a save from the form changes only what the person did.
  const [base, setBase] = useState<string>();
  const [draft, setDraft] = useState<RoutineDraft>();
  const [text, setText] = useState<string>();
  const [view, setView] = useState<'form' | 'yaml'>();
  const [unfit, setUnfit] = useState('');
  const [version, setVersion] = useState<string>();
  const { busy, error, setError, run } = useAction();
  // 削除 asks once more: the second press deletes.
  const [removing, setRemoving] = useState(false);
  const loaded = editing ? source.data : { text: '', version: '', files: [] };
  if (loaded && base === undefined) {
    // The first render with the text decides how it opens.
    const read = editing
      ? draftFromYaml(loaded.text)
      : { draft: { name: '', steps: [agentDraft()] } };
    setBase(loaded.text);
    setText(loaded.text);
    if ('draft' in read) {
      setDraft(read.draft);
      setView('form');
    } else {
      setUnfit(read.problem);
      setView('yaml');
    }
  }
  const current = useMemo(
    () => (view === 'form' && draft ? yamlFromDraft(draft, kind, base || undefined) : (text ?? '')),
    [view, draft, kind, base, text],
  );
  const parsed = useMemo(() => parseRoutine(current, kind), [current, kind]);
  // What stops the routine: in the form by field, in the text as one line.
  const problems = useMemo((): Record<string, string> => {
    if (view === 'form') return formProblems(current, kind);
    return 'problem' in parsed ? { '': parsed.problem } : {};
  }, [current, kind, view, parsed]);
  // It is said once there is something to judge: in a routine being edited, and after 作成,
  // which showed these; in the form, beside a field the person has left, and in the text,
  // below it once it is no longer as it opened.
  const [shown, setShown] = useState<Record<string, string> | undefined>(editing && {});
  const [left, setLeft] = useState<string[]>([]);
  const [opened, setOpened] = useState<string>();
  if (view && opened === undefined) setOpened(current);
  const problem =
    view === 'yaml' && (shown || (opened !== undefined && current !== opened))
      ? problems['']
      : undefined;
  const noteId = useId();
  const check = (key: string): FieldCheck => {
    const text = shown || left.includes(key) ? problems[key] : undefined;
    const id = `${noteId}${key}`;
    return {
      attributes: text ? { 'aria-invalid': true, 'aria-describedby': id } : {},
      onBlur: () => setLeft((all) => (all.includes(key) ? all : [...all, key])),
      note: text && (
        <p id={id} className="routine-editor-problem">
          {text}
        </p>
      ),
    };
  };
  const nameCheck = check('name');
  const stepsCheck = check('steps');
  const formElement = useRef<HTMLFormElement>(null);
  // The dialog puts the person in the name's field: going elsewhere first is not leaving it empty.
  const placed = useRef(true);
  // 作成 says what still stops a new routine and goes to the first field it names; pressed
  // again with nothing else to say, it makes the routine as it is, as a save does.
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!asked) return;
    const first = formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (first ?? (problems.steps ? addStep.current : undefined))?.focus();
  }, [asked]);
  // What a save reported stands until the person changes the routine.
  useEffect(() => setError(''), [current]);
  const name = view === 'form' ? (draft?.name.trim() ?? '') : nameIn(current);
  const read = version ?? loaded?.version;
  const steps = draft?.steps ?? [];
  const stepList = useRef<HTMLOListElement>(null);
  const addStep = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<{ index: number; action: 'up' | 'down' | 'remove' }>(undefined);
  const [announcement, setAnnouncement] = useState('');
  // The form reuses rows by position. Follow the step once its controls have updated.
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = undefined;
    const row = stepList.current?.children[target.index];
    const action = row?.querySelector<HTMLButtonElement>(`[data-step-action="${target.action}"]`);
    (action ?? addStep.current)?.focus();
  }, [steps]);
  const setSteps = (next: StepDraft[]) => setDraft((value) => value && { ...value, steps: next });
  const label = editing ? editing.name : t('新しいルーティン', 'New routine');

  function show(next: 'form' | 'yaml') {
    setUnfit('');
    if (next === 'yaml') {
      setText(current);
      return setView('yaml');
    }
    const back = draftFromYaml(current);
    if ('problem' in back) return setUnfit(back.problem);
    setBase(current);
    setDraft(back.draft);
    placed.current = true;
    setView('form');
  }

  async function save() {
    if (!editing) {
      const ref = await host.createRoutine(owner!, name, current);
      onSaved(ref);
      return onClose();
    }
    const saved = await host.saveRoutineSource(editing.ref, current, read!);
    onSaved(editing.ref);
    if (!saved.problem) return onClose();
    // Written, but it cannot run yet: the editor stays on what was saved.
    setVersion(saved.version);
    setText(current);
    setBase(current);
    if (view === 'form') {
      const back = draftFromYaml(current);
      if ('draft' in back) setDraft(back.draft);
    }
    setError(saved.problem);
  }

  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <form
        ref={formElement}
        className="modal routine-editor"
        aria-label={label}
        onSubmit={(event) => {
          event.preventDefault();
          if (!view || (editing && !read)) return;
          // Enter in a field submits from there; a press of 作成 has the focus on the button.
          const { submitter } = event.nativeEvent as SubmitEvent;
          const pressed = submitter === document.activeElement;
          if (!editing && !createsRoutine({ name, problems, shown, pressed })) {
            setShown(problems);
            return setAsked((value) => value + 1);
          }
          void run(save);
        }}
      >
        <header className="routine-editor-head">
          {view === 'form' && draft ? (
            <input
              className="routine-editor-name"
              aria-label={t('名前', 'Name')}
              placeholder={t('名前', 'Name')}
              maxLength={120}
              autoFocus
              value={draft.name}
              onChange={(event) => {
                placed.current = false;
                setDraft({ ...draft, name: event.target.value });
              }}
              onBlur={() => {
                if (!placed.current) nameCheck.onBlur();
                placed.current = false;
              }}
              {...nameCheck.attributes}
            />
          ) : (
            <h2>{name || label}</h2>
          )}
          {view && (
            <Segmented
              className="routine-editor-views"
              label={t('編集の表示', 'Editor view')}
              value={view}
              onValueChange={show}
              options={[
                { value: 'form', label: t('フォーム', 'Form') },
                { value: 'yaml', label: 'YAML' },
              ]}
            />
          )}
        </header>
        {nameCheck.note}
        {target.kind === 'create' ? (
          target.owners.length > 1 && (
            <label className="routine-editor-owner">
              {t('置き場所', 'Location')}
              <select
                value={owner}
                disabled={busy}
                onChange={(event) => setOwner(event.target.value)}
              >
                {target.owners.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )
        ) : (
          <p className="routine-editor-path">
            <span className="routine-path mono">{editing?.path}</span>
            <IconButton
              type="button"
              label={t('フォルダを開く', 'Open the folder')}
              icon={<Icon name="folderOpen" size={14} />}
              onClick={() =>
                host.revealRoutine(editing!.ref).catch((reason) => setError(errorText(reason)))
              }
            />
          </p>
        )}
        {source.error && (
          <p className="routine-problem" role="alert">
            {source.error}
          </p>
        )}
        {unfit && (
          <p className="routine-problem" role="alert">
            {t('フォームで開けません: ', 'The form cannot open it: ') + unfit}
          </p>
        )}
        {view === 'form' && draft && (
          <>
            <span className="sr-only" role="status">
              {announcement}
            </span>
            <ol className="routine-draft-steps" ref={stepList}>
              {steps.map((step, index) => (
                <StepCard
                  key={index}
                  index={index}
                  count={steps.length}
                  step={step}
                  owner={kind}
                  vaults={vaults}
                  files={loaded?.files ?? []}
                  secrets={secrets}
                  check={(key) => check(key ? `${index}.${key}` : `${index}`)}
                  onChange={(next) => setSteps(steps.map((item, i) => (i === index ? next : item)))}
                  onMove={(by) => {
                    const next = [...steps];
                    const to = index + by;
                    [next[index], next[to]] = [next[to], next[index]];
                    // At either end only the opposite direction is available.
                    pendingFocus.current = {
                      index: to,
                      action: to === 0 || (by === 1 && to < next.length - 1) ? 'down' : 'up',
                    };
                    setAnnouncement(
                      t(
                        `ステップ ${index + 1} を ${to + 1} 番目に移動しました。`,
                        `Moved step ${index + 1} to position ${to + 1}.`,
                      ),
                    );
                    setSteps(next);
                  }}
                  onRemove={() => {
                    const next = steps.filter((_, i) => i !== index);
                    pendingFocus.current = {
                      index: Math.min(index, next.length - 1),
                      action: 'remove',
                    };
                    setAnnouncement(
                      t(`ステップ ${index + 1} を削除しました。`, `Deleted step ${index + 1}.`),
                    );
                    setSteps(next);
                  }}
                  onEnterSecret={onEnterSecret}
                />
              ))}
            </ol>
            <div
              className="routine-draft-add"
              role="group"
              aria-label={t('ステップを追加', 'Add a step')}
            >
              <Button
                type="button"
                label={t('エージェント', 'Agent')}
                icon={<Icon name="plus" size={13} />}
                disabled={steps.length >= routineSteps}
                ref={addStep}
                onClick={() => setSteps([...steps, agentDraft()])}
              />
              <Button
                type="button"
                label={t('プログラム', 'Program')}
                icon={<Icon name="plus" size={13} />}
                disabled={steps.length >= routineSteps}
                onClick={() => setSteps([...steps, runDraft()])}
              />
            </div>
            {stepsCheck.note}
          </>
        )}
        {view === 'yaml' &&
          kind === 'irori' &&
          'steps' in parsed &&
          parsed.steps.some((step) => step.kind === 'agent') && (
            <p className="routine-access">
              {iroriStepNotice()}{' '}
              {t('access: default と書いても同じです。', 'This also applies to access: default.')}
            </p>
          )}
        {view === 'yaml' && (
          <textarea
            className="mono routine-editor-text"
            aria-label="routine.yaml"
            spellCheck={false}
            autoFocus
            rows={18}
            value={text ?? ''}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
            {...(problem && !error && { 'aria-invalid': true, 'aria-describedby': noteId })}
          />
        )}
        {error ? (
          <p className="routine-problem" role="alert">
            {error}
          </p>
        ) : (
          problem && (
            <p id={noteId} className="routine-editor-problem">
              {problem}
            </p>
          )
        )}
        <div className="actions">
          {editing && (
            <>
              <Button
                className="danger"
                variant="ghost"
                size="md"
                icon={<Icon name="trash" size={13} />}
                label={removing ? t('削除する', 'Delete it') : t('削除', 'Delete')}
                disabled={busy}
                onClick={() => {
                  if (!removing) return setRemoving(true);
                  void run(async () => {
                    await host.deleteRoutine(editing.ref);
                    onDeleted(editing.ref);
                    onClose();
                  }).finally(() => setRemoving(false));
                }}
                onBlur={() => setRemoving(false)}
              />
              <span className="routine-space" />
            </>
          )}
          {/* After a save that still cannot run, the file is written: closing keeps it. */}
          <Button
            variant="ghost"
            size="md"
            label={version ? t('閉じる', 'Close') : t('キャンセル', 'Cancel')}
            disabled={busy}
            onClick={onClose}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={editing ? t('保存', 'Save') : t('作成', 'Create')}
            disabled={busy || !view || (editing ? !read : !owner)}
          />
        </div>
      </form>
    </Dialog>
  );
}
