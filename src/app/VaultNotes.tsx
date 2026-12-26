import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useState } from 'react';
import { t } from '../domain/i18n';
import { hasLayer, inFolder, knowledgeFolder, layerFolder } from '../domain/layers';
import {
  dailyNotePath,
  defaultNoteDirectoryOf,
  noteFieldProblems,
  notesDeclarationFile,
  type NotesDeclaration,
} from '../domain/notes';
import type { Space } from '../domain/types';
import { useFieldProblems } from './FieldProblem';
import { useResource } from './useResource';
import { useTypedFields, type VaultApply } from './VaultApply';

const host = window.irori;

export const vaultNoteLabels = {
  directory: ['新規ノートの既定フォルダ', 'Default folder for new notes'],
  enabled: ['日次ノートを使う', 'Enable daily notes'],
  pattern: ['日次ノートの保存パターン', 'Daily note path pattern'],
  template: ['テンプレート（任意）', 'Template (optional)'],
} as const;

type NoteField = keyof ReturnType<typeof noteFieldProblems>;
type TextField = 'directory' | 'pattern' | 'template';
/** What a text field's value is called among the problems. */
const problemOf = { directory: 'directory', pattern: 'daily', template: 'template' } as const;

interface Draft {
  directory: string;
  enabled: boolean;
  pattern: string;
  template: string;
}

/** What the sheet shows of a declaration, and of a vault that has none. */
function draftOf(space: Space, stored: NotesDeclaration | null | undefined): Draft {
  return {
    directory: stored?.newNoteDirectory ?? '',
    enabled: !!stored?.daily,
    pattern: stored?.daily?.path ?? inFolder(knowledgeFolder(space), 'Daily/{{date}}.md'),
    template: stored?.daily?.template ?? '',
  };
}
const declarationOf = (draft: Draft): NotesDeclaration => ({
  schemaVersion: 1,
  newNoteDirectory: draft.directory || undefined,
  daily: draft.enabled ? { path: draft.pattern, template: draft.template || undefined } : undefined,
});

/** Where the vault's new and daily notes go, kept with its files. */
export function VaultNotes({
  space,
  enabled,
  apply,
}: {
  space: Space;
  enabled: boolean;
  apply: VaultApply;
}) {
  const visible = enabled && hasLayer(space, 'Knowledge_Base');
  // Renaming a layer's folder rewrites the paths in the file, so it is read again then.
  const places = `${knowledgeFolder(space)}|${layerFolder(space, 'contents')}`;
  const read = useResource(() => host.notesDeclaration(space.scopeId), [space.scopeId, places], {
    enabled: hasLayer(space, 'Knowledge_Base'),
  });
  // What was last saved from here stands over what was read at the start.
  const [saved, setSaved] = useState<NotesDeclaration>();
  const stored = saved ?? read.data?.fields;
  const text = useTypedFields();
  // The daily notes' places as they were when turned off here: turned on again, they are back.
  const [off, setOff] = useState<Pick<Draft, 'pattern' | 'template'>>();
  const [placed, setPlaced] = useState(places);
  if (placed !== places) {
    setPlaced(places);
    setSaved(undefined);
    setOff(undefined);
  }
  const held = (declaration: NotesDeclaration | null | undefined) => ({
    ...draftOf(space, declaration),
    ...(!declaration?.daily && off),
  });
  const kept = held(stored);
  const [asked, setAsked] = useState<boolean>();
  const draft: Draft = {
    directory: text.value('directory', kept.directory),
    enabled: asked ?? kept.enabled,
    pattern: text.value('pattern', kept.pattern),
    template: text.value('template', kept.template),
  };
  const fields = declarationOf(draft);
  const problems = noteFieldProblems(space, fields);
  const checks = useFieldProblems<NoteField>(problems, {
    // What the file holds wrong is said from the start.
    opened: read.data
      ? (Object.keys(noteFieldProblems(space, read.data.fields ?? fields)) as NoteField[])
      : undefined,
  });

  /**
   * `patch` and whatever else is typed on `base`; another field's typed value that is wrong
   * is left as `base` has it, so that it keeps nothing else from being saved.
   */
  function merged(base: Draft, patch: Partial<Draft>) {
    const next = {
      ...base,
      ...text.typed,
      // Turned on while something kept it from being saved: it is still asked for.
      ...(asked !== undefined && { enabled: asked }),
      ...patch,
    };
    const wrong = noteFieldProblems(space, declarationOf(next));
    for (const name of Object.keys(problemOf) as TextField[])
      if (wrong[problemOf[name]] && !(name in patch)) next[name] = base[name];
    return next;
  }

  /**
   * Saves `patch` on the declaration as its file holds it now, with whatever else is typed:
   * two values that are wrong are put right one after the other.
   */
  function save(row: string, patch: Partial<Draft>) {
    const wrong = noteFieldProblems(space, declarationOf(merged(kept, patch)));
    const stops = (Object.keys(wrong) as NoteField[]).filter((field) => wrong[field]);
    if (stops.length) {
      // What keeps it from being saved is said at its own field.
      stops.forEach(checks.chosen);
      return false;
    }
    return apply.run(row, async () => {
      const now = await host.notesDeclaration(space.scopeId);
      const written = declarationOf(merged(held(now?.fields), patch));
      const result = await host.saveVaultSettings(space.scopeId, {
        notes: { fields: written, expected: now?.hash ?? null },
      });
      if ('refused' in result) {
        // With the sheet closed there is no field to say it at.
        if (apply.closed()) throw Error(result.refused);
        checks.refuse('template', result.refused, { focus: false });
        return false;
      }
      setSaved(written);
      setAsked(undefined);
      return true;
    });
  }
  const field = (name: TextField, check: NoteField) =>
    text.field(name, {
      kept: kept[name],
      check: checks.check(check),
      enter: () => void checks.pass({ [check]: problems[check] }),
      commit: (value) => save(name, { [name]: value }),
      back: () => checks.changed(check),
    });
  const tick = (row: string) => <span className="saved-slot">{apply.mark(row)}</span>;
  const note = (row: string, check: NoteField) => (
    <>
      {checks.check(check).note}
      {apply.problem(row)}
    </>
  );
  if (!visible) return null;
  return (
    <section
      data-part="notes"
      tabIndex={-1}
      className="brain-sheet-work brain-sheet-notes"
      aria-label={t('ノート', 'Notes')}
    >
      <div className="brain-sheet-row">
        <h3>{t('ノート', 'Notes')}</h3>
        <span className="brain-sheet-path mono">
          <bdi dir="ltr">{notesDeclarationFile}</bdi>
        </span>
      </div>
      {read.error ? (
        <small role="alert">
          {notesDeclarationFile} — {read.error}
        </small>
      ) : read.loading ? (
        <small>{t('読み込み中…', 'Loading…')}</small>
      ) : (
        <>
          <label className="note-location">
            <span>
              {t(...vaultNoteLabels.directory)}
              {tick('directory')}
            </span>
            <input
              aria-label={t(...vaultNoteLabels.directory)}
              maxLength={4096}
              placeholder={defaultNoteDirectoryOf(space)}
              spellCheck={false}
              {...field('directory', 'directory')}
            />
          </label>
          {note('directory', 'directory')}
          <span className="brain-sheet-check">
            <CheckboxInput
              label={t(...vaultNoteLabels.enabled)}
              value={draft.enabled}
              onChange={(value) => {
                if (!value) setOff({ pattern: draft.pattern, template: draft.template });
                // One that cannot be saved yet still shows its fields, to be put right.
                setAsked(value);
                void save('daily-notes', { enabled: value });
              }}
            />
            {tick('daily-notes')}
          </span>
          {apply.problem('daily-notes')}
          {draft.enabled && (
            <>
              <label className="note-location">
                <span>
                  {t(...vaultNoteLabels.pattern)}
                  {tick('pattern')}
                </span>
                <input
                  aria-label={t(...vaultNoteLabels.pattern)}
                  maxLength={4096}
                  spellCheck={false}
                  {...field('pattern', 'daily')}
                />
              </label>
              {note('pattern', 'daily')}
              {!problems.daily && (
                <small aria-live="polite">
                  {t('今日の保存先', 'Today’s path')}{' '}
                  <bdi className="mono">{dailyNotePath(fields, new Date())}</bdi>
                </small>
              )}
              <label className="note-location">
                <span>
                  {t(...vaultNoteLabels.template)}
                  {tick('template')}
                </span>
                <input
                  aria-label={t(...vaultNoteLabels.template)}
                  maxLength={4096}
                  placeholder=".irori/templates/daily.md"
                  spellCheck={false}
                  {...field('template', 'template')}
                />
              </label>
              {note('template', 'template')}
            </>
          )}
        </>
      )}
    </section>
  );
}
