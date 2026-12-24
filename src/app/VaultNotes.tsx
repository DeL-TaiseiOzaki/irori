import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useState } from 'react';
import { t } from '../domain/i18n';
import { hasLayer, inFolder, knowledgeFolder } from '../domain/layers';
import {
  dailyNotePath,
  defaultNoteDirectoryOf,
  noteFieldProblems,
  notesDeclarationFile,
  type NotesDeclaration,
} from '../domain/notes';
import type { Space, VaultSettingsChange } from '../domain/types';
import type { FieldCheck } from './FieldProblem';
import { useResource } from './useResource';

const host = window.irori;

export const vaultNoteLabels = {
  directory: ['新規ノートの既定フォルダ', 'Default folder for new notes'],
  enabled: ['日次ノートを使う', 'Enable daily notes'],
  pattern: ['日次ノートの保存パターン', 'Daily note path pattern'],
  template: ['テンプレート（任意）', 'Template (optional)'],
} as const;

export type NoteField = keyof ReturnType<typeof noteFieldProblems>;

interface Draft {
  directory: string;
  enabled: boolean;
  pattern: string;
  template: string;
}

/** A vault setting, kept with its files. Cancelling the sheet discards the draft. */
export function useVaultNotes(space: Space, enabled: boolean) {
  const visible = enabled && hasLayer(space, 'Knowledge_Base');
  const read = useResource(() => host.notesDeclaration(space.scopeId), [space.scopeId], {
    enabled: hasLayer(space, 'Knowledge_Base'),
  });
  const [edited, setEdited] = useState<Draft>();
  const stored = read.data?.fields;
  const initial: Draft = {
    directory: stored?.newNoteDirectory ?? '',
    enabled: !!stored?.daily,
    pattern: stored?.daily?.path ?? inFolder(knowledgeFolder(space), 'Daily/{{date}}.md'),
    template: stored?.daily?.template ?? '',
  };
  const draft = edited ?? initial;
  const dirty =
    visible &&
    (draft.enabled !== initial.enabled ||
      draft.directory !== initial.directory ||
      (draft.enabled &&
        (draft.pattern !== initial.pattern || draft.template !== initial.template)));
  const fields: NotesDeclaration = {
    schemaVersion: 1,
    newNoteDirectory: draft.directory || undefined,
    daily: draft.enabled
      ? { path: draft.pattern, template: draft.template || undefined }
      : undefined,
  };
  const problems = noteFieldProblems(space, dirty || !stored ? fields : stored);
  const change: VaultSettingsChange['notes'] = dirty
    ? { fields, expected: read.data?.hash ?? null }
    : undefined;
  return {
    problems,
    /** What the sheet saves with the rest, when the person changed it. */
    change,
    /** Whether the declaration is read: a value it holds wrong is said from the start. */
    read: !!read.data,
    section: (check: (field: NoteField) => FieldCheck) =>
      visible && (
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
              <small>
                {t(
                  'vault 内で共有します。vault のルートからのパスを指定してください。',
                  'Shared with the vault. Use paths from its root.',
                )}
              </small>
              <label className="note-location">
                {t(...vaultNoteLabels.directory)}
                <input
                  value={draft.directory}
                  maxLength={4096}
                  placeholder={defaultNoteDirectoryOf(space)}
                  spellCheck={false}
                  onChange={(event) => setEdited({ ...draft, directory: event.target.value })}
                  {...check('directory').attributes}
                />
              </label>
              {check('directory').note}
              <CheckboxInput
                label={t(...vaultNoteLabels.enabled)}
                value={draft.enabled}
                onChange={(value) => setEdited({ ...draft, enabled: value })}
              />
              {draft.enabled && (
                <>
                  <label className="note-location">
                    {t(...vaultNoteLabels.pattern)}
                    <input
                      value={draft.pattern}
                      maxLength={4096}
                      spellCheck={false}
                      onChange={(event) => setEdited({ ...draft, pattern: event.target.value })}
                      {...check('daily').attributes}
                    />
                  </label>
                  {check('daily').note}
                  {!problems.daily && (
                    <small aria-live="polite">
                      {t('今日の保存先', 'Today’s path')}{' '}
                      <bdi className="mono">{dailyNotePath(fields, new Date())}</bdi>
                    </small>
                  )}
                  <label className="note-location">
                    {t(...vaultNoteLabels.template)}
                    <input
                      value={draft.template}
                      maxLength={4096}
                      placeholder=".irori/templates/daily.md"
                      spellCheck={false}
                      onChange={(event) => setEdited({ ...draft, template: event.target.value })}
                      {...check('template').attributes}
                    />
                  </label>
                  {check('template').note}
                </>
              )}
            </>
          )}
        </section>
      ),
  };
}
