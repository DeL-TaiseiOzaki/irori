import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { Document, Entry, Space } from '../domain/types';
import { t } from '../domain/i18n';
import { kindWord } from '../domain/layers';
import { baseName, parentPath } from '../domain/paths';
import {
  characters,
  maxSkillDescription,
  skillFile,
  skillName,
  skillsRoot,
  type SkillListing,
} from '../domain/skills';
import {
  attachmentPath,
  claudeSettingsFile,
  fileExists,
  fileNameProblem,
  hookEvents,
  instructionsFile,
  readHooks,
  rootInstructionFiles,
  readSkillText,
  ruleFileName,
  rulesRoot,
  skillExists,
  writeHooks,
  writeSkillText,
  type HookEntry,
  type SchemaSettings,
  type SkillFiles,
} from '../domain/schema-settings';
import { ownHookFiles, skillFolderOf, skillRootOf } from '../domain/schema-sources';
import { agentNames } from '../domain/types';
import { ContextMenu } from '@astryxdesign/core/ContextMenu';
import { Dialog } from './Dialog';
import { ExplorerItems } from './EntryActions';
import { errorText } from './ErrorMessage';
import { useFieldProblems, type FieldCheck } from './FieldProblem';
import { Icon, type IconName } from './Icon';
import { Crumbs } from './NoteBar';
import { StageView } from './StageView';
import { useAction } from './useAction';
import { useResource } from './useResource';
import { useRowKeys } from './useRowKeys';
import { useSchemaDrafts, type SchemaDrafts, type SchemaWords } from './schema-drafts';
import { Button, NONE } from './controls';
import './schema-settings.css';

const host = window.irori;

export type SchemaKind = 'instructions' | 'skill' | 'rule' | 'hook';
/** One item of the Schema settings; without a key, a new one of that kind. */
export type SchemaTarget = { kind: SchemaKind; key?: string };

type SchemaData = {
  settings: SchemaSettings;
  skills: SkillListing;
  hooks: HookEntry[];
  hooksError?: string;
};

async function loadSchema(scopeId: string): Promise<SchemaData> {
  const [settings, skills] = await Promise.all([
    host.schemaSettings(scopeId),
    host.skills(scopeId),
  ]);
  let hooks: HookEntry[] = [];
  let hooksError: string | undefined;
  try {
    if (settings.claudeSettings)
      hooks = readHooks((await host.readSchemaFile(scopeId, claudeSettingsFile)).text);
  } catch (error) {
    hooksError = errorText(error);
  }
  return { settings, skills, hooks, hooksError };
}

const kinds: Record<SchemaKind, { icon: IconName; name: () => string; one: () => string }> = {
  instructions: {
    icon: 'schema',
    name: () => t('指示', 'Instructions'),
    one: () => t('指示', 'instructions'),
  },
  skill: { icon: 'skill', name: () => t('スキル', 'Skills'), one: () => t('スキル', 'a skill') },
  rule: { icon: 'shield', name: () => t('ルール', 'Rules'), one: () => t('ルール', 'a rule') },
  hook: { icon: 'zap', name: () => t('フック', 'Hooks'), one: () => t('フック', 'a hook') },
};

// A file at the root is shown by its name (`AGENTS.md`, `CLAUDE.md`); a knowledge folder's by the folder.
const instructionsLabel = (file: string) =>
  rootInstructionFiles.includes(file) ? file : parentPath(file);
/** The places a walk could not read: the first three, the vault's root as `/`, and how many more. */
function uncheckedNote(places: string[]) {
  const unique = [...new Set(places)];
  const named = unique.slice(0, 3).map((place) => place || '/');
  const rest = unique.length - named.length;
  return t(
    `確認できなかった場所: ${named.join('、')}${rest ? ` ほか ${rest} 件` : ''}`,
    `Could not check: ${named.join(', ')}${rest ? ` and ${rest} more` : ''}`,
  );
}
const hookLabel = (hook: HookEntry) =>
  hook.matcher ? `${hook.event} · ${hook.matcher}` : hook.event;
/**
 * Where a skill is kept: `.agents/skills/<name>`, where irori writes a new one,
 * or the skill folder of one CLI that already holds it (ADR 090).
 */
function skillFolder(skills: SkillListing | undefined, name: string) {
  const listed = [...(skills?.skills ?? []), ...(skills?.retired ?? [])].find(
    (skill) => skill.name === name,
  );
  if (listed) return skillFolderOf(listed.path);
  const broken = skills?.problems.find((problem) => problem.directory.split('/')[2] === name);
  return broken?.directory ?? `${skillsRoot}/${name}`;
}
const skillPath = (skills: SkillListing | undefined, name: string, file = skillFile) =>
  `${skillFolder(skills, name)}/${file}`;
/** The badge of a skill kept in one CLI's own folder: `.claude` or `.codex`. */
const keptIn = (file: string) => {
  const root = skillRootOf(file);
  return root && root !== skillsRoot ? root.split('/')[0] : undefined;
};

/** What names an item's form, for its draft; a hook is the hook, not its place in the list. */
const formOf = (kind: SchemaKind, key = '') => `${kind}:${key}`;
const hookForm = (hook?: HookEntry) => formOf('hook', hook ? JSON.stringify(hook) : '');
/** The file of a skill package, or with no name a new one. */
const attachmentForm = (folder: string, file = '') => `file:${folder}/${file}`;

/** On what has words that are not in its file. */
function DraftDot() {
  const label = t('下書き', 'Draft');
  return (
    <span className="draft-dot" title={label}>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** One kind's heading and rows, the rows one Tab stop as the other layers' trees are. */
function RowGroup(props: ComponentProps<'div'>) {
  const group = useRef<HTMLDivElement>(null);
  const { handlers } = useRowKeys(group);
  return <div {...props} {...handlers} ref={group} />;
}

/** The Schema section as settings: what the agent reads, grouped by what it is. */
export function SchemaList({
  scopeId,
  revision,
  selected,
  locked,
  remote = false,
  onSelect,
  onOpenFile,
}: {
  scopeId: string;
  revision: number;
  selected?: SchemaTarget;
  locked: boolean;
  /** The vault is on an SSH host, whose files the file manager here cannot show. */
  remote?: boolean;
  onSelect: (target: SchemaTarget) => void;
  onOpenFile: (entry: Entry) => void;
}) {
  const data = useResource(() => loadSchema(scopeId), [scopeId], {
    refresh: revision,
  });
  const drafts = useSchemaDrafts(scopeId);
  if (!data.data)
    return data.error ? (
      <small className="tree-error" role="alert">
        {data.error}
      </small>
    ) : (
      <small className="tree-empty">{t('読み込み中…', 'Loading…')}</small>
    );
  const { settings, skills, hooks, hooksError } = data.data;
  const broken = skills.problems
    .map((problem) => ({
      name: problem.directory.split('/')[2],
      message: problem.message,
      directory: problem.directory,
    }))
    .filter((problem) => problem.name);
  /** `path` is the file behind a row, for its right-click menu; `file` opens in place of settings. */
  type Item = {
    key: string;
    label: string;
    title?: string;
    badge?: string;
    file?: string;
    path?: string;
  };
  const groups: { kind: SchemaKind; items: Item[]; error?: string; note?: string }[] = [
    {
      kind: 'instructions',
      items: settings.instructions.map((file) => ({
        key: file,
        label: instructionsLabel(file),
        title: file,
        path: file,
      })),
      // A limit reached, or which folders could not be read (#976).
      note: settings.incomplete
        ? t('上限到達・一部未確認', 'Limit reached, some unchecked')
        : settings.unchecked?.length
          ? uncheckedNote(settings.unchecked)
          : undefined,
    },
    {
      kind: 'skill',
      items: [
        ...skills.skills.map((skill) => ({
          key: skill.name,
          label: skill.name,
          title: skill.notice ?? skill.description,
          badge: skill.notice ? t('要確認', 'Needs review') : keptIn(skill.path),
          path: skill.path,
        })),
        ...broken.map((problem) => ({
          key: problem.name,
          label: problem.name,
          title: problem.message,
          badge: t('要確認', 'Needs review'),
          path: problem.directory,
        })),
        ...skills.retired.map((skill) => ({
          key: skill.name,
          label: skill.name,
          title: skill.reason,
          badge: t('退役', 'Retired'),
          file: skill.path,
          path: skill.path,
        })),
      ].sort((left, right) => left.label.localeCompare(right.label)),
    },
    {
      kind: 'rule',
      items: settings.rules.map((file) => ({
        key: file,
        label: baseName(file),
        title: file,
        path: file,
      })),
    },
    {
      kind: 'hook',
      items: [
        ...hooks.map((hook, index) => ({
          key: String(index),
          label: hookLabel(hook),
          title: hook.command || hook.type,
        })),
        // Hooks one CLI keeps in a file of its own: only that CLI runs them, and the row opens the file.
        ...(settings.ownHooks ?? []).map((file) => {
          const cli = agentNames[ownHookFiles.find((own) => own.file === file)!.cli];
          return {
            key: file,
            label: file,
            title: t(`${cli} だけが実行するフックです。`, `Only ${cli} runs these hooks.`),
            badge: t(`${cli} のみ`, `${cli} only`),
            file,
            path: file,
          };
        }),
      ],
      error: hooksError,
    },
  ];
  return (
    <div className="schema-list">
      {groups.map((group) => (
        <RowGroup
          key={group.kind}
          className="schema-group"
          role="group"
          aria-label={t(
            `Schema の${kinds[group.kind].name()}`,
            `Schema ${kinds[group.kind].name().toLowerCase()}`,
          )}
        >
          <div className="schema-group-heading">
            <span>{kinds[group.kind].name()}</span>
            {drafts.has(group.kind === 'hook' ? hookForm() : formOf(group.kind)) && <DraftDot />}
            <button
              className="section-action"
              aria-label={t(`${kinds[group.kind].one()}を追加`, `Add ${kinds[group.kind].one()}`)}
              title={t(`${kinds[group.kind].one()}を追加`, `Add ${kinds[group.kind].one()}`)}
              disabled={locked || (group.kind === 'hook' && !!group.error)}
              onClick={() => onSelect({ kind: group.kind })}
            >
              <Icon name="plus" size={13} />
            </button>
          </div>
          {group.error && (
            <small className="tree-error" role="alert">
              {group.error}
            </small>
          )}
          {!group.items.length && !group.error && <small className="tree-empty">{NONE}</small>}
          {group.items.map((item) => {
            const current = selected?.kind === group.kind && selected.key === item.key;
            const key = `${item.key}-${item.badge ?? ''}`;
            const path = item.path;
            const row = (
              <button
                key={key}
                className={`tree-row ${current ? 'selected' : ''}`}
                aria-current={current ? 'page' : undefined}
                title={item.title}
                onClick={() =>
                  item.file
                    ? onOpenFile({
                        path: item.file,
                        name: baseName(item.file),
                        directory: false,
                        layer: 'schema',
                        note: /\.md$/i.test(item.file),
                      })
                    : onSelect({ kind: group.kind, key: item.key })
                }
              >
                <Icon name={kinds[group.kind].icon} size={15} className="tree-icon" />
                <span className="filename">{item.label}</span>
                {!item.file &&
                  drafts.has(
                    group.kind === 'hook'
                      ? hookForm(hooks[Number(item.key)])
                      : formOf(group.kind, item.key),
                  ) && <DraftDot />}
                {item.badge && <span className="badge">{item.badge}</span>}
              </button>
            );
            // A file behind a row has the file manager's menu, as rows of the other layers do.
            return path ? (
              <ContextMenu
                key={key}
                label={t(`${item.label} の操作`, `Actions for ${item.label}`)}
                menuContent={
                  <ExplorerItems
                    scopeId={scopeId}
                    path={path}
                    reveal={!remote}
                    onOpen={
                      /\.md$/i.test(path)
                        ? () =>
                            onOpenFile({
                              path,
                              name: baseName(path),
                              directory: false,
                              layer: 'schema',
                              note: true,
                            })
                        : undefined
                    }
                  />
                }
              >
                {row}
              </ContextMenu>
            ) : (
              row
            );
          })}
          {group.note && <small className="tree-empty">{group.note}</small>}
        </RowGroup>
      ))}
    </div>
  );
}

function ConfirmDelete({
  what,
  detail,
  onConfirm,
  onClose,
}: {
  what: string;
  detail: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = t(`${what}を削除`, `Delete ${what}`);
  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          onConfirm().then(onClose, (reason) => {
            setError(errorText(reason));
            setBusy(false);
          });
        }}
      >
        <h2>{label}</h2>
        <p>{detail}</p>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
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
            label={t('削除する', 'Delete')}
            disabled={busy}
          />
        </div>
      </form>
    </Dialog>
  );
}

/** The text field every form uses for a file's body. */
function TextField({
  label,
  value,
  rows = 16,
  disabled,
  onChange,
  check,
  labelHidden,
}: {
  label: string;
  value: string;
  rows?: number;
  disabled?: boolean;
  onChange: (value: string) => void;
  /** What the form says of the text. */
  check?: FieldCheck;
  /** The label is still the field's accessible name; a crumb already shows it on screen. */
  labelHidden?: boolean;
}) {
  return (
    <label className="schema-field">
      <span className={labelHidden ? 'sr-only' : undefined}>{label}</span>
      <textarea
        aria-label={label}
        className="schema-text"
        value={value}
        rows={rows}
        spellCheck={false}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        {...check?.attributes}
      />
      {check?.note}
    </label>
  );
}

/**
 * The stage view that edits one Schema setting. Each save writes the file
 * behind it through the host, checked against the version this form read.
 */
export function SchemaEditor({
  scopeId,
  space,
  common = false,
  target,
  locked,
  revision,
  onSelect,
  onClose,
}: {
  scopeId: string;
  /** The vault, or none for the irori agent's folder. */
  space?: Space;
  /** The shared Schema (ADR 027), kept in the irori agent's folder. */
  common?: boolean;
  target: SchemaTarget;
  locked: boolean;
  revision: number;
  /** Shows another item, or none after a deletion. */
  onSelect: (target?: SchemaTarget) => void;
  onClose: () => void;
}) {
  const data = useResource(() => loadSchema(scopeId), [scopeId], {
    refresh: revision,
  });
  const action = useAction();
  const { busy, error, setError } = action;
  const drafts = useSchemaDrafts(scopeId);
  const [notice, setNotice] = useState('');
  const [deleting, setDeleting] = useState<{
    what: string;
    detail: string;
    run: () => Promise<void>;
  }>();
  useEffect(() => {
    setError('');
    setNotice('');
  }, [target.kind, target.key]);
  const run: FormProps['run'] = async (work, refused) => {
    await action.run(async () => {
      setNotice('');
      try {
        const done = await work();
        if (done) setNotice(done);
      } catch (reason) {
        if (!refused?.(errorText(reason))) throw reason;
      }
    });
  };
  const title = target.key
    ? target.kind === 'hook'
      ? data.data?.hooks[Number(target.key)]
        ? hookLabel(data.data.hooks[Number(target.key)])
        : kinds.hook.name()
      : target.kind === 'instructions'
        ? instructionsLabel(target.key)
        : baseName(target.key)
    : t(`${kinds[target.kind].one()}を追加`, `Add ${kinds[target.kind].one()}`);
  const shared = {
    scopeId,
    space,
    common,
    target,
    data: data.data,
    drafts,
    disabled: locked || busy,
    run,
    onSelect,
    onDelete: (what: string, detail: string, action: () => Promise<void>) =>
      setDeleting({ what, detail, run: action }),
  };
  return (
    <StageView
      label={t('Schema の設定', 'Schema settings')}
      className="schema-view"
      busy={busy}
      crumbs={
        <Crumbs
          space={space}
          items={[
            ...(space ? [] : [{ icon: 'agent' as const, label: t('irori agent', 'irori agent') }]),
            {
              icon: 'schema',
              label: common ? t('共通 Schema', 'Shared Schema') : 'Schema',
              className: 'layer schema',
            },
            { label: kinds[target.kind].name(), className: 'folder' },
          ]}
          here={title}
        />
      }
      onClose={onClose}
    >
      <div className="schema-form">
        {locked && (
          <p className="hint" role="status">
            {t('変更できません', 'Locked during Git or connection work')}
          </p>
        )}
        {drafts.error && (
          <p className="error" role="alert">
            {drafts.error}{' '}
            <Button
              type="button"
              label={t('再試行', 'Retry')}
              onClick={() => void drafts.retry()}
            />
          </p>
        )}
        {!data.data || !drafts.ready ? (
          <p className={data.error ? 'error' : 'hint'} role={data.error ? 'alert' : undefined}>
            {data.error ?? t('読み込み中…', 'Loading…')}
          </p>
        ) : target.kind === 'instructions' ? (
          <InstructionsForm key={target.key ?? ''} {...shared} data={data.data} />
        ) : target.kind === 'skill' ? (
          <SkillForm key={target.key ?? ''} {...shared} data={data.data} />
        ) : target.kind === 'rule' ? (
          <RuleForm key={target.key ?? ''} {...shared} data={data.data} />
        ) : (
          // A hook is known by its place in the file, so the form follows the hook it shows.
          <HookForm
            key={`${target.key ?? ''}:${JSON.stringify(data.data.hooks[Number(target.key)] ?? null)}`}
            {...shared}
            data={data.data}
          />
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="hint" role="status">
            {notice}
          </p>
        )}
      </div>
      {deleting && (
        <ConfirmDelete
          what={deleting.what}
          detail={deleting.detail}
          onConfirm={deleting.run}
          onClose={() => setDeleting(undefined)}
        />
      )}
    </StageView>
  );
}

type FormProps = {
  scopeId: string;
  space?: Space;
  common?: boolean;
  target: SchemaTarget;
  data: SchemaData;
  /** What is typed in this owner's forms and not yet in its files. */
  drafts: SchemaDrafts;
  disabled: boolean;
  /** `refused` says a refusal at the field it is about, or leaves it to the page's foot. */
  run: (action: () => Promise<string | void>, refused?: (text: string) => boolean) => Promise<void>;
  onSelect: (target?: SchemaTarget) => void;
  onDelete: (what: string, detail: string, action: () => Promise<void>) => void;
};

const saved = () => t('保存しました。', 'Saved.');

/**
 * A form's words over what its file holds (`file`): what differs is kept as a draft, what
 * does not is forgotten. `base` is the version of the file as read; words written on another
 * are saved over that one only, so a file changed meanwhile is never overwritten.
 */
function useWords<File extends Record<string, string>>(
  drafts: SchemaDrafts,
  form: string,
  file: File,
  base?: string,
) {
  const words = drafts.of(form);
  const values: Record<string, string> = { ...file };
  for (const field in file) values[field] = words?.[field] ?? file[field];
  const differs = (next: Record<string, string>) =>
    Object.keys(file).some((field) => next[field] !== file[field]);
  return {
    values: values as File,
    changed: differs(values),
    /** The version the words were written on: what a save expects. */
    base: (differs(values) && words?.base) || base,
    set(patch: Partial<File>) {
      const next = { ...values, ...patch } as SchemaWords;
      const on = words ? words.base : base;
      drafts.keep(form, differs(next as File) ? { ...next, base: on } : undefined);
    },
    forget: () => drafts.keep(form),
  };
}

/** Reads one file for a form; a missing key means a new file, which starts empty. */
function useSettingFile(scopeId: string, path?: string) {
  const [doc, setDoc] = useState<Document | null>();
  const [error, setError] = useState('');
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (!path) return setDoc(null);
    let live = true;
    host.readSchemaFile(scopeId, path).then(
      (value) => live && setDoc(value),
      (reason) => live && setError(errorText(reason)),
    );
    return () => {
      live = false;
    };
  }, [scopeId, path, reads]);
  return { doc, setDoc, error, reload: () => setReads((count) => count + 1) };
}

/**
 * The files of a skill package as its form read them, which a deletion expects. What the
 * form itself writes since (`wrote`, with no hash for a file it deleted) is no change to it.
 */
function useSkillFiles(scopeId: string, name?: string) {
  const files = useRef(Promise.resolve<SkillFiles>({}));
  const keep = (next: Promise<SkillFiles>) => {
    files.current = next;
    // A failed reading is said by the deletion that needs it.
    next.catch(() => {});
  };
  const reload = () => {
    if (name) keep(host.skillFiles(scopeId, name));
  };
  useEffect(reload, [scopeId, name]);
  return {
    read: () => files.current,
    reload,
    wrote: (file: string, hash?: string) =>
      keep(
        files.current.then(({ [file]: _, ...others }) =>
          hash ? { ...others, [file]: hash } : others,
        ),
      ),
  };
}

/** Gives up what was typed, for what the file holds. */
function RevertButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="md"
      label={t('元に戻す', 'Revert')}
      disabled={disabled}
      onClick={onClick}
    />
  );
}

const changedMeanwhile = () =>
  Error(t('CONFLICT: ファイルが変更されています。', 'CONFLICT: The file has changed.'));

function Loading({ error }: { error: string }) {
  return (
    <p className={error ? 'error' : 'hint'} role={error ? 'alert' : undefined}>
      {error || t('読み込み中…', 'Loading…')}
    </p>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="schema-actions">{children}</div>;
}

function DeleteButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      className="danger"
      variant="ghost"
      size="md"
      label={t('削除', 'Delete')}
      icon={<Icon name="trash" size={14} />}
      disabled={disabled}
      onClick={onClick}
    />
  );
}

function InstructionsForm({
  scopeId,
  space,
  common,
  target,
  data,
  drafts,
  disabled,
  run,
  onSelect,
  onDelete,
}: FormProps) {
  const { doc, setDoc, error, reload } = useSettingFile(scopeId, target.key);
  const choices = [
    ...(data.settings.instructions.includes(instructionsFile) ? [] : ['']),
    ...data.settings.folders,
  ];
  const words = useWords(
    drafts,
    formOf('instructions', target.key),
    { text: doc?.text ?? '', folder: choices[0] ?? '' },
    doc?.hash,
  );
  if (doc === undefined) return <Loading error={error} />;
  const value = words.values.text;
  const folder = choices.includes(words.values.folder) ? words.values.folder : (choices[0] ?? '');
  const where = target.key ?? (folder ? `${folder}/${instructionsFile}` : instructionsFile);
  return (
    <form
      className="schema-card"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const next = await host.writeSchemaFile(
            scopeId,
            where,
            value,
            target.key ? words.base! : null,
          );
          words.forget();
          if (!target.key) return onSelect({ kind: 'instructions', key: where });
          setDoc(next);
          return saved();
        });
      }}
    >
      {!target.key && (
        <label className="schema-field">
          <span>{t('場所', 'Location')}</span>
          <select
            aria-label={t('場所', 'Location')}
            value={folder}
            disabled={disabled || !choices.length}
            onChange={(event) => words.set({ folder: event.target.value })}
          >
            {choices.map((choice) => (
              <option key={choice} value={choice}>
                {choice ||
                  (space
                    ? t(
                        `${kindWord(space)} 全体（AGENTS.md）`,
                        `The whole ${kindWord(space)} (AGENTS.md)`,
                      )
                    : common
                      ? t('すべてのエージェント（AGENTS.md）', 'Every agent (AGENTS.md)')
                      : t('irori agent（AGENTS.md）', 'The irori agent (AGENTS.md)'))}
              </option>
            ))}
          </select>
          {!choices.length && (
            <small>
              {t('どのフォルダにも既に指示があります。', 'Every folder already has instructions.')}
            </small>
          )}
        </label>
      )}
      <TextField
        label={t('指示', 'Instructions')}
        labelHidden
        value={value}
        disabled={disabled}
        onChange={(text) => words.set({ text })}
      />
      <Actions>
        {words.changed && (
          <RevertButton
            disabled={disabled}
            onClick={() => {
              words.forget();
              reload();
            }}
          />
        )}
        {/* The irori agent's AGENTS.md marks its folder as set up, so it stays. */}
        {target.key && space && (
          <DeleteButton
            disabled={disabled}
            onClick={() =>
              onDelete(t('指示', 'the instructions'), target.key!, async () => {
                await host.writeSchemaFile(scopeId, target.key!, null, doc!.hash);
                words.forget();
                onSelect(undefined);
              })
            }
          />
        )}
        <Button
          type="submit"
          variant="primary"
          size="md"
          label={target.key ? t('保存', 'Save') : t('作成', 'Create')}
          icon={<Icon name="check" size={14} />}
          disabled={
            disabled || (!!target.key && !words.changed) || (!target.key && !choices.length)
          }
        />
      </Actions>
    </form>
  );
}

function RuleForm({ scopeId, target, data, drafts, disabled, run, onSelect, onDelete }: FormProps) {
  const { doc, setDoc, error, reload } = useSettingFile(scopeId, target.key);
  const words = useWords(
    drafts,
    formOf('rule', target.key),
    { name: baseName(target.key ?? ''), text: doc?.text ?? '' },
    doc?.hash,
  );
  const { name, text: value } = words.values;
  const filename = /\.md$/i.test(name.trim()) ? name.trim() : `${name.trim()}.md`;
  // A rule stays in the rule folder it is in; a new one goes where irori writes them.
  const where = `${target.key ? parentPath(target.key) : rulesRoot}/${filename}`;
  const fields = useFieldProblems(
    {
      name:
        fileNameProblem(name, ruleFileName(filename)) ||
        (where !== target.key && data.settings.rules.includes(where) ? fileExists() : ''),
    },
    { busy: disabled },
  );
  if (doc === undefined) return <Loading error={error} />;
  const renamed = !!target.key && filename !== baseName(target.key);
  const nameCheck = fields.check('name');
  return (
    <form
      className="schema-card"
      onSubmit={(event) => {
        event.preventDefault();
        if (!fields.pass()) return;
        void run(
          async () => {
            if (!target.key || renamed) {
              // Nothing is written under the new name over a file that changed meanwhile.
              if (target.key && words.base !== doc!.hash) throw changedMeanwhile();
              await host.writeSchemaFile(scopeId, where, value, null);
              if (target.key) await host.writeSchemaFile(scopeId, target.key, null, doc!.hash);
              words.forget();
              return onSelect({ kind: 'rule', key: where });
            }
            const next = await host.writeSchemaFile(scopeId, where, value, words.base!);
            words.forget();
            setDoc(next);
            return saved();
          },
          (text) => text === fileExists() && fields.refuse('name', text),
        );
      }}
    >
      <label className="schema-field">
        <span>{t('ファイル名', 'File name')}</span>
        <input
          aria-label={t('ファイル名', 'File name')}
          value={name}
          spellCheck={false}
          disabled={disabled}
          placeholder="writing-style.md"
          onChange={(event) => words.set({ name: event.target.value })}
          {...nameCheck.attributes}
        />
        {nameCheck.note}
      </label>
      <TextField
        label={t('ルール', 'Rule')}
        labelHidden
        value={value}
        disabled={disabled}
        onChange={(text) => words.set({ text })}
      />
      <Actions>
        {words.changed && (
          <RevertButton
            disabled={disabled}
            onClick={() => {
              words.forget();
              fields.restart();
              reload();
            }}
          />
        )}
        {target.key && (
          <DeleteButton
            disabled={disabled}
            onClick={() =>
              onDelete(t('ルール', 'the rule'), target.key!, async () => {
                await host.writeSchemaFile(scopeId, target.key!, null, doc!.hash);
                words.forget();
                onSelect(undefined);
              })
            }
          />
        )}
        <Button
          type="submit"
          variant="primary"
          size="md"
          label={target.key ? t('保存', 'Save') : t('作成', 'Create')}
          icon={<Icon name="check" size={14} />}
          disabled={disabled || (!!target.key && !words.changed)}
        />
      </Actions>
    </form>
  );
}

function HookForm({ scopeId, target, data, drafts, disabled, run, onSelect, onDelete }: FormProps) {
  const index = target.key === undefined ? undefined : Number(target.key);
  const current = index === undefined ? undefined : data.hooks[index];
  const words = useWords(drafts, hookForm(current), {
    event: current?.event ?? hookEvents[0],
    matcher: current?.matcher ?? '',
    command: current?.command ?? '',
  });
  const { event, matcher, command } = words.values;
  if (index !== undefined && !current) return <Loading error="" />;
  const editable = !current || current.type === 'command';
  const write = async (next: HookEntry[]) => {
    const file = data.settings.claudeSettings
      ? await host.readSchemaFile(scopeId, claudeSettingsFile)
      : undefined;
    // The form edits what the list showed; a file changed since then is re-read, not overwritten.
    if (JSON.stringify(readHooks(file?.text)) !== JSON.stringify(data.hooks))
      throw Error(
        t(
          'CONFLICT: .claude/settings.json が変更されています。',
          'CONFLICT: .claude/settings.json has changed.',
        ),
      );
    await host.writeSchemaFile(
      scopeId,
      claudeSettingsFile,
      writeHooks(file?.text, next),
      file?.hash ?? null,
    );
  };
  const entry: HookEntry = {
    event,
    ...(matcher.trim() ? { matcher: matcher.trim() } : {}),
    type: current?.type ?? 'command',
    command: command.trim(),
    extra: current?.extra ?? {},
  };
  return (
    <form
      className="schema-card"
      onSubmit={(submit) => {
        submit.preventDefault();
        void run(async () => {
          const next = [...data.hooks];
          if (index === undefined) next.push(entry);
          else next[index] = entry;
          await write(next);
          words.forget();
          // A hook's place in the list follows its event, so the saved one is found again.
          const found = writeHooks(undefined, next);
          const at = readHooks(found).findIndex(
            (hook) => JSON.stringify(hook) === JSON.stringify(entry),
          );
          onSelect(at >= 0 ? { kind: 'hook', key: String(at) } : undefined);
          return saved();
        });
      }}
    >
      <label className="schema-field">
        <span>{t('タイミング', 'Event')}</span>
        <select
          aria-label={t('タイミング', 'Event')}
          value={event}
          disabled={disabled}
          onChange={(change) => words.set({ event: change.target.value })}
        >
          {[...new Set([...hookEvents, event])].map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="schema-field">
        <span>{t('対象（matcher）', 'Matcher')}</span>
        <input
          aria-label={t('対象（matcher）', 'Matcher')}
          value={matcher}
          disabled={disabled}
          placeholder="Edit|Write"
          onChange={(change) => words.set({ matcher: change.target.value })}
        />
      </label>
      {editable ? (
        <label className="schema-field">
          <span>{t('コマンド', 'Command')}</span>
          <input
            aria-label={t('コマンド', 'Command')}
            className="mono"
            value={command}
            disabled={disabled}
            placeholder="npm run format"
            onChange={(change) => words.set({ command: change.target.value })}
          />
        </label>
      ) : (
        <p className="hint">
          {t(
            `type: ${current!.type} のフックはここでは編集できません。`,
            `A hook of type ${current!.type} cannot be edited here.`,
          )}
        </p>
      )}
      <Actions>
        {words.changed && <RevertButton disabled={disabled} onClick={words.forget} />}
        {index !== undefined && (
          <DeleteButton
            disabled={disabled}
            onClick={() =>
              onDelete(t('フック', 'the hook'), hookLabel(current!), async () => {
                await write(data.hooks.filter((_, position) => position !== index));
                words.forget();
                onSelect(undefined);
              })
            }
          />
        )}
        <Button
          type="submit"
          variant="primary"
          size="md"
          label={index === undefined ? t('作成', 'Create') : t('保存', 'Save')}
          icon={<Icon name="check" size={14} />}
          disabled={
            disabled || !editable || !command.trim() || (index !== undefined && !words.changed)
          }
        />
      </Actions>
    </form>
  );
}

function SkillForm({
  scopeId,
  target,
  data,
  drafts,
  disabled,
  run,
  onSelect,
  onDelete,
}: FormProps) {
  const { doc, setDoc, error, reload } = useSettingFile(
    scopeId,
    target.key ? skillPath(data.skills, target.key) : undefined,
  );
  const files = useSkillFiles(scopeId, target.key);
  const read = doc ? readSkillText(doc.text) : undefined;
  // The host's YAML reading is the authority when the package is valid.
  const listed = data.skills.skills.find((skill) => skill.name === target.key);
  const words = useWords(
    drafts,
    formOf('skill', target.key),
    {
      name: target.key ?? '',
      // A listed description past the limit is cut; the form edits the whole one.
      description:
        (listed?.notice ? read?.description : listed?.description) ?? read?.description ?? '',
      body: read?.body ?? '',
    },
    doc?.hash,
  );
  const form = doc === undefined ? undefined : words.values;
  const description = form?.description.trim() ?? '';
  const nameTaken =
    form?.name !== target.key && data.skills.skills.some((skill) => skill.name === form?.name);
  const descriptionLimit = t(
    `${maxSkillDescription} 文字まで`,
    `Up to ${maxSkillDescription} characters`,
  );
  const fields = useFieldProblems(
    form
      ? {
          name: !skillName.safeParse(form.name).success
            ? t(
                '半角小文字・数字・ハイフンで入力してください。',
                'Use lowercase letters, digits and hyphens.',
              )
            : nameTaken
              ? skillExists(form.name)
              : '',
          description: !description
            ? t('説明を入力してください。', 'Enter a description.')
            : characters(description) > maxSkillDescription
              ? descriptionLimit
              : '',
          body: form.body.trim() ? '' : t('手順を入力してください。', 'Enter the instructions.'),
        }
      : {},
    { busy: disabled },
  );
  if (!form) return <Loading error={error} />;
  const nameCheck = fields.check('name'),
    descriptionCheck = fields.check('description');
  const change = words.set;
  return (
    <>
      <form
        className="schema-card"
        onSubmit={(event) => {
          event.preventDefault();
          if (!fields.pass()) return;
          void run(
            async () => {
              const text = writeSkillText(doc?.text, { ...form, description });
              if (!target.key) {
                await host.writeSchemaFile(scopeId, skillPath(undefined, form.name), text, null);
                words.forget();
                return onSelect({ kind: 'skill', key: form.name });
              }
              const kept = skillFolder(data.skills, target.key);
              if (form.name !== target.key) {
                // A renamed package stays in the skill folder it was in.
                const renamed = `${parentPath(kept)}/${form.name}/${skillFile}`;
                if (words.base !== doc!.hash) throw changedMeanwhile();
                // A refusal leaves the folder where it was: what is typed stays with a listed skill.
                await host.moveSkill(scopeId, target.key, form.name, { [skillFile]: doc!.hash });
                await host
                  .writeSchemaFile(scopeId, renamed, text, doc!.hash)
                  .catch(async (reason) => {
                    await host.moveSkill(scopeId, form.name, target.key!).catch(() => {});
                    throw reason;
                  });
                words.forget();
                return onSelect({ kind: 'skill', key: form.name });
              }
              const next = await host.writeSchemaFile(
                scopeId,
                `${kept}/${skillFile}`,
                text,
                words.base!,
              );
              words.forget();
              setDoc(next);
              return saved();
            },
            (text) =>
              [fileExists(), skillExists(form.name)].includes(text) &&
              fields.refuse('name', skillExists(form.name)),
          );
        }}
      >
        <label className="schema-field">
          <span>{t('名前', 'Name')}</span>
          <input
            aria-label={t('名前', 'Name')}
            value={form.name}
            spellCheck={false}
            disabled={disabled}
            placeholder="weekly-review"
            onChange={(event) => change({ name: event.target.value })}
            {...nameCheck.attributes}
          />
          {nameCheck.note || (
            <small>
              {t('半角小文字・数字・ハイフン', 'Lowercase letters, digits and hyphens')}
            </small>
          )}
        </label>
        <label className="schema-field">
          <span>{t('説明', 'Description')}</span>
          <input
            aria-label={t('説明', 'Description')}
            value={form.description}
            disabled={disabled}
            maxLength={maxSkillDescription}
            onChange={(event) => change({ description: event.target.value })}
            {...descriptionCheck.attributes}
          />
          {descriptionCheck.note || <small>{descriptionLimit}</small>}
        </label>
        <TextField
          label={t('手順', 'Instructions')}
          value={form.body}
          disabled={disabled}
          onChange={(body) => change({ body })}
          check={fields.check('body')}
        />
        <Actions>
          {words.changed && (
            <RevertButton
              disabled={disabled}
              onClick={() => {
                words.forget();
                fields.restart();
                reload();
                files.reload();
              }}
            />
          )}
          {target.key && (
            <DeleteButton
              disabled={disabled}
              onClick={() =>
                onDelete(
                  t('スキル', 'the skill'),
                  t(
                    `${skillFolder(data.skills, target.key!)}/ とその中のファイルすべて`,
                    `${skillFolder(data.skills, target.key!)}/ and every file in it`,
                  ),
                  async () => {
                    // The text the form shows is the one that may go.
                    const expected = { ...(await files.read()), [skillFile]: doc!.hash };
                    await host.moveSkill(scopeId, target.key!, null, expected);
                    words.forget();
                    onSelect(undefined);
                  },
                )
              }
            />
          )}
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={target.key ? t('保存', 'Save') : t('作成', 'Create')}
            icon={<Icon name="check" size={14} />}
            disabled={disabled}
          />
        </Actions>
      </form>
      {target.key ? (
        <Attachments
          scopeId={scopeId}
          folder={skillFolder(data.skills, target.key)}
          files={data.settings.attachments[target.key] ?? []}
          drafts={drafts}
          disabled={disabled}
          run={run}
          onDelete={onDelete}
          onWrote={files.wrote}
        />
      ) : null}
    </>
  );
}

/** The other files of a skill package: scripts, templates, references. */
function Attachments({
  scopeId,
  folder,
  files,
  drafts,
  disabled,
  run,
  onDelete,
  onWrote,
}: {
  scopeId: string;
  /** The package's folder, such as `.agents/skills/digest`. */
  folder: string;
  files: string[];
  drafts: SchemaDrafts;
  disabled: boolean;
  run: FormProps['run'];
  onDelete: FormProps['onDelete'];
  /** One of the files was written, or with no hash deleted, from here. */
  onWrote: (file: string, hash?: string) => void;
}) {
  // The file being edited: an existing one's path, or '' for a new one.
  const [open, setOpen] = useState<string>();
  const [doc, setDoc] = useState<Document>();
  const [error, setError] = useState('');
  const [reads, setReads] = useState(0);
  useEffect(() => {
    setError('');
    setDoc(undefined);
    if (!open) return;
    let live = true;
    host.readSchemaFile(scopeId, `${folder}/${open}`).then(
      (value) => live && setDoc(value),
      (reason) => live && setError(errorText(reason)),
    );
    return () => {
      live = false;
    };
  }, [open, folder, reads]);
  const added = useWords(drafts, attachmentForm(folder), { name: '', text: '' });
  const edited = useWords(
    drafts,
    attachmentForm(folder, open),
    { text: doc?.text ?? '' },
    doc?.hash,
  );
  const { name, text } = added.values;
  const file = name.trim();
  const fields = useFieldProblems(
    {
      name:
        // The package's own file is one of its names too.
        files.includes(file) || file === skillFile
          ? fileExists()
          : fileNameProblem(name, attachmentPath(file), true),
      import: '',
    },
    { busy: disabled },
  );
  const nameCheck = fields.check('name'),
    importCheck = fields.check('import');
  async function importFile(file: File) {
    if (file.size > 2 * 1024 * 1024)
      throw Error(t('ファイルが 2 MiB を超えています。', 'The file is larger than 2 MiB.'));
    const bytes = new Uint8Array(await file.arrayBuffer());
    let value: string;
    try {
      value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      value = '\0';
    }
    if (value.includes('\0'))
      throw Error(t('テキストファイルだけを添付できます。', 'Only text files can be attached.'));
    added.set({ name: file.name, text: value });
    fields.chosen('name');
  }
  return (
    <section className="schema-card" aria-label={t('添付ファイル', 'Attached files')}>
      <div className="schema-card-heading">
        <h3>{t('添付ファイル', 'Attached files')}</h3>
        <Button
          type="button"
          label={t('ファイルを追加', 'Add a file')}
          icon={<Icon name="plus" size={13} />}
          endIcon={drafts.has(attachmentForm(folder)) && <DraftDot />}
          disabled={disabled}
          onClick={() => {
            setOpen('');
            fields.restart();
          }}
        />
      </div>
      {files.length ? (
        <ul className="schema-files">
          {files.map((file) => (
            <li key={file}>
              <Button
                type="button"
                variant={open === file ? 'secondary' : 'ghost'}
                label={file}
                icon={<Icon name="file" size={13} />}
                aria-current={open === file ? 'true' : undefined}
                onClick={() => setOpen(file)}
              >
                <span className="mono">{file}</span>
                {drafts.has(attachmentForm(folder, file)) && <DraftDot />}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">{NONE}</p>
      )}
      {open === '' && (
        <form
          className="schema-attachment"
          aria-label={t('新しい添付ファイル', 'New attached file')}
          onSubmit={(event) => {
            event.preventDefault();
            if (!fields.pass()) return;
            void run(
              async () => {
                const next = await host.writeSchemaFile(scopeId, `${folder}/${file}`, text, null);
                onWrote(file, next?.hash);
                added.forget();
                setOpen(file);
                return t(`${file} を追加しました。`, `Added ${file}.`);
              },
              (text) => text === fileExists() && fields.refuse('name', text),
            );
          }}
        >
          <label className="schema-field">
            <span>{t('ファイル名', 'File name')}</span>
            <input
              aria-label={t('ファイル名', 'File name')}
              className="mono"
              value={name}
              spellCheck={false}
              disabled={disabled}
              placeholder="scripts/run.py"
              onChange={(event) => added.set({ name: event.target.value })}
              {...nameCheck.attributes}
            />
            {nameCheck.note}
          </label>
          <label className="schema-import">
            <span className="file-button small">
              <Icon name="folderOpen" size={13} />
              {t('ディスクから読み込む', 'Import from disk')}
            </span>
            <input
              type="file"
              aria-label={t('添付するファイル', 'File to attach')}
              disabled={disabled}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                fields.changed('import');
                if (file)
                  void importFile(file).catch((reason) =>
                    fields.refuse('import', errorText(reason)),
                  );
              }}
              {...importCheck.attributes}
            />
            <small>{t('テキストファイルのみ・2 MiB まで', 'Text files only, up to 2 MiB')}</small>
          </label>
          {importCheck.note}
          <TextField
            label={t('内容', 'Contents')}
            value={text}
            rows={12}
            disabled={disabled}
            onChange={(text) => added.set({ text })}
          />
          <Actions>
            <Button
              type="button"
              variant="ghost"
              size="md"
              label={t('キャンセル', 'Cancel')}
              onClick={() => {
                // Cancelling the new file is what throws its words away.
                added.forget();
                setOpen(undefined);
              }}
            />
            <Button
              type="submit"
              variant="primary"
              size="md"
              label={t('追加', 'Add')}
              icon={<Icon name="plus" size={14} />}
              disabled={disabled}
            />
          </Actions>
        </form>
      )}
      {open && (
        <form
          className="schema-attachment"
          aria-label={open}
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const next = await host.writeSchemaFile(
                scopeId,
                doc!.path,
                edited.values.text,
                edited.base!,
              );
              onWrote(open, next?.hash);
              edited.forget();
              setDoc(next ?? undefined);
              return saved();
            });
          }}
        >
          {!doc ? (
            <Loading error={error} />
          ) : (
            <>
              <TextField
                label={open}
                value={edited.values.text}
                rows={12}
                disabled={disabled}
                onChange={(text) => edited.set({ text })}
              />
              <Actions>
                {edited.changed && (
                  <RevertButton
                    disabled={disabled}
                    onClick={() => {
                      edited.forget();
                      setReads((count) => count + 1);
                    }}
                  />
                )}
                <DeleteButton
                  disabled={disabled}
                  onClick={() =>
                    onDelete(t('添付ファイル', 'the attached file'), doc.path, async () => {
                      await host.writeSchemaFile(scopeId, doc.path, null, doc.hash);
                      onWrote(open);
                      edited.forget();
                      setOpen(undefined);
                    })
                  }
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  label={t('保存', 'Save')}
                  icon={<Icon name="check" size={14} />}
                  disabled={disabled || !edited.changed}
                />
              </Actions>
            </>
          )}
        </form>
      )}
    </section>
  );
}
