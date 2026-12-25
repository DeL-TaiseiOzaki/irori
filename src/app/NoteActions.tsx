import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useState } from 'react';
import type { Document } from '../domain/types';
import { noteFilename, type TrashedNote } from '../domain/note-operations';
import { noteLabel } from '../domain/overview';
import { baseName, parentPath } from '../domain/paths';
import { Dialog } from './Dialog';
import { displayLocale, t } from '../domain/i18n';
import { useAction } from './useAction';
import { Button } from './controls';
import { useResource } from './useResource';
import { destinationProblem, linkNotice } from './EntryActions';

const host = window.irori;

export type NoteAction = 'move' | 'trash';

/** Whether a note can be renamed, moved or deleted here: a writable Markdown note of a KB. */
export function noteActionsApply(doc: Document) {
  return !doc.readOnly && !doc.cloud && /\.md$/i.test(doc.path);
}

/** Renames and moves a note, or moves it to the deleted notes; opened from the note's menu. */
export function NoteActionDialog({
  doc,
  action,
  onClose,
  beforeChange,
  onChanged,
  onBusyChange,
}: {
  doc: Document;
  action: NoteAction;
  onClose: () => void;
  beforeChange: () => Promise<Document | null>;
  onChanged: (doc: Document | null, notice?: string) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [name, setName] = useState(() => noteLabel(doc.path));
  const [directory, setDirectory] = useState(() => parentPath(doc.path));
  const { busy, error, setError, run } = useAction();
  const original = noteLabel(doc.path);
  const sameName = name === original || name.replace(/\.md$/i, '') === original;
  // Spaces can belong to a folder that already exists on disk.
  const folder = directory.replace(/\/+$/, '');
  const unchanged = action === 'move' && sameName && folder === parentPath(doc.path);
  const problem = action === 'move' ? destinationProblem(folder) : '';
  const [links, setLinks] = useState(true);
  const referring = useResource(
    () => host.referringLinks(doc.scopeId, doc.path),
    [doc.scopeId, doc.path],
    { enabled: action === 'move' },
  );
  const close = onClose;
  async function submit() {
    if (busy || unchanged || problem) return;
    onBusyChange(true);
    await run(async () => {
      const saved = await beforeChange();
      if (!saved) throw Error(t('ノートを保存できませんでした。', 'Could not save the note.'));
      if (saved.scopeId !== doc.scopeId || saved.path !== doc.path)
        throw Error(t('選択中のノートが変わりました。', 'The selected note has changed.'));
      if (action === 'trash') {
        await host.trashNote(saved);
        onChanged(null);
      } else {
        const filename = sameName ? baseName(doc.path) : noteFilename(name);
        const destination = folder ? `${folder}/${filename}` : filename;
        const moved = await host.moveNote(saved, destination, links);
        onChanged(
          moved,
          `${moved.notice ?? t('ノートの場所を変更しました。', 'Moved the note.')}${
            moved.links
              ? linkNotice(moved.links)
              : links
                ? ''
                : t('リンクは更新していません。', 'Links were not updated.')
          }`,
        );
      }
      close();
    });
    onBusyChange(false);
  }
  const dialogLabel =
    action === 'move' ? t('名前と場所', 'Name and location') : t('ノートを削除', 'Delete note');
  const linksHint = !links
    ? t('参照元リンクは更新しません。', 'Referring links stay as is.')
    : referring.error
      ? t(
          `参照元リンクを確認できません: ${referring.error}`,
          `Could not check referring links: ${referring.error}`,
        )
      : !referring.data
        ? t('参照元リンクを確認中…', 'Checking referring links…')
        : t(
            `${
              referring.data.notes
                ? `参照元 ${referring.data.notes} 件・リンク ${referring.data.links} 件を更新`
                : '参照するリンクなし'
            }${referring.data.incomplete ? '・一部未確認' : ''}`,
            `${
              referring.data.notes
                ? `${referring.data.links} links in ${referring.data.notes} notes`
                : 'No referring links'
            }${referring.data.incomplete ? ' · Some unchecked' : ''}`,
          );
  return (
    <Dialog label={dialogLabel} busy={busy} onClose={close}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2>{dialogLabel}</h2>
        <p>{doc.path}</p>
        {action === 'move' ? (
          <>
            <label>
              {t('名前', 'Name')}
              <input
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError('');
                }}
                disabled={busy}
                required
              />
            </label>
            <label>
              {t('移動先', 'Destination')}
              <input
                value={directory}
                onChange={(event) => {
                  setDirectory(event.target.value);
                  setError('');
                }}
                disabled={busy}
              />
            </label>
            <CheckboxInput
              label={t('リンクも更新する', 'Also update links')}
              value={links}
              isDisabled={busy}
              onChange={setLinks}
            />
            {links &&
              (referring.error ||
                !referring.data ||
                referring.data.notes > 0 ||
                referring.data.incomplete) && <p className="hint">{linksHint}</p>}
          </>
        ) : (
          <p>{t('削除済みノートから復元できます。', 'You can restore it from Deleted notes.')}</p>
        )}
        {(problem || error) && (
          <p className="entry-error" role="alert">
            {problem || error}
          </p>
        )}
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            onClick={close}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={busy || unchanged || !!problem}
            label={
              action === 'move' ? t('変更する', 'Change') : t('削除済みに移す', 'Move to deleted')
            }
          />
        </div>
      </form>
    </Dialog>
  );
}

export function TrashNotes({
  scopeId,
  onRestored,
  onClose,
}: {
  scopeId: string;
  onRestored: (doc: Document, notice?: string) => void;
  onClose: () => void;
}) {
  const list = useResource(() => host.trashedNotes(scopeId), [scopeId]);
  // Restored notes leave the list without reading it again.
  const [restored, setRestored] = useState<string[]>([]);
  const notes = (list.data ?? []).filter(
    (note): note is TrashedNote => !('damaged' in note) && !restored.includes(note.id),
  );
  // A record that cannot be read is named, and hides no other (#904).
  const damaged = (list.data ?? []).filter((note) => 'damaged' in note);
  const { loading } = list;
  const action = useAction();
  const { busy, run } = action;
  const error = action.error || list.error;
  async function restore(id: string) {
    await run(async () => {
      const doc = await host.restoreNote(scopeId, id);
      setRestored((ids) => [...ids, id]);
      onRestored(doc, doc.notice);
    });
  }
  return (
    <Dialog label={t('削除済みノート', 'Deleted notes')} busy={busy} onClose={onClose}>
      <div className="modal">
        <h2>{t('削除済みノート', 'Deleted notes')}</h2>
        {error && <p role="alert">{error}</p>}
        {damaged.length > 0 && (
          <p role="alert">
            {t(
              `読み取れない記録があります: ${damaged.map((record) => record.file).join('、')}`,
              `Some records cannot be read: ${damaged.map((record) => record.file).join(', ')}`,
            )}
          </p>
        )}
        {loading ? (
          <p role="status">{t('読み込み中…', 'Loading…')}</p>
        ) : list.error ? null : notes.length === 0 ? (
          <p>{t('削除済みのノートはありません。', 'There are no deleted notes.')}</p>
        ) : (
          <ul>
            {notes.map((note) => (
              <li key={note.id}>
                <span>{note.path}</span>{' '}
                <time dateTime={note.deletedAt}>
                  {new Date(note.deletedAt).toLocaleString(displayLocale())}
                </time>{' '}
                <button
                  disabled={busy}
                  aria-label={t(`${note.path} を復元`, `Restore ${note.path}`)}
                  onClick={() => void restore(note.id)}
                >
                  {t('復元', 'Restore')}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('閉じる', 'Close')}
            disabled={busy}
            onClick={onClose}
          />
        </div>
      </div>
    </Dialog>
  );
}
