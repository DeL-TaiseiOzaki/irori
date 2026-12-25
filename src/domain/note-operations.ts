import { z } from 'zod';
import { t } from './i18n';
import { frontmatterSpan } from './bundle';

export const noteRef = z.object({
  scopeId: z.uuid(),
  path: z.string().min(1).max(4096),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type NoteRef = z.infer<typeof noteRef>;
/** What anything that needs the note on show saved first says when it cannot be. */
export const noteNotSaved = () =>
  t('編集中のノートを保存できませんでした。', 'Could not save the note you were editing.');
export const trashedNote = noteRef.extend({
  id: z.uuid(),
  deletedAt: z.iso.datetime(),
});
export type TrashedNote = z.infer<typeof trashedNote>;
/** A record of a deleted note on this device that cannot be read: cut off, emptied or changed. */
export interface DamagedTrashRecord {
  id: string;
  /** The record's file name in the device's deleted notes. */
  file: string;
  damaged: true;
}

export function noteFilename(name: string) {
  const stem = name.replace(/\.md$/i, '');
  if (
    !stem.trim() ||
    /[\\/:*?"<>|\u0000-\u001f]/.test(stem) ||
    stem.startsWith('.') ||
    /[. ]$/.test(stem) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)
  )
    throw Error(
      t(
        'ノート名に記号や末尾の空白は使えません。',
        'A note name cannot contain symbols or trailing spaces.',
      ),
    );
  return `${stem}.md`;
}

/**
 * A new note's file name, as `noteFilename` gives it, and within the 200 UTF-8
 * bytes every file system takes, as other new names are (#917).
 */
export function newNoteFilename(name: string) {
  const filename = noteFilename(name);
  if (new TextEncoder().encode(filename).length > 200)
    throw Error(
      t('名前はUTF-8で200バイト以内にしてください。', 'Keep the name within 200 bytes in UTF-8.'),
    );
  return filename;
}

/** A picture or web page irori keeps in `_assets/`, named by its bytes. */
export const managedImage =
  /^_assets\/(?:image-[a-f0-9]{64}\.(?:png|jpeg|gif|webp)|page-[a-f0-9]{64}\.(?:html|htm|xhtml))$/;

/**
 * The managed images to copy beside a note that changes folder. Wiki embeds and
 * HTML need dialect-aware relocation, so they refuse the move; a literal code
 * example may trigger that guard too. Other relative links refuse it as well
 * unless they are being rewritten for the new location.
 */
export function imagesForNoteMove(text: string, rewriting = false): string[] {
  text = text.slice(frontmatterSpan(text)?.body ?? 0);
  const images = new Set<string>();
  const reject = () => {
    throw Error(
      rewriting
        ? t(
            'Wiki リンクや HTML を含むノートは別フォルダに移動できません。',
            'A note containing wiki links or HTML cannot move to another folder.',
          )
        : t(
            '相対リンクを含むノートは、リンクを更新せずに別フォルダへ移動できません。',
            'A note containing relative links cannot move to another folder without updating them.',
          ),
    );
  };
  if (/\[\[|\b(?:src|href)\s*=/i.test(text)) reject();
  if (!rewriting && /^\s{0,3}\[[^\]]+\]:|\]\s*\[/m.test(text)) reject();
  // Read in place (sticky), not from a copy of the rest of the note at each link.
  const target = /(?:<([^<>]+)>|([^\s()]+))(?:\s+["'][^\n]*?["'])?\s*\)/y;
  for (const match of text.matchAll(/\]\(/g)) {
    target.lastIndex = match.index + 2;
    const destination = target.exec(text);
    const url = destination?.[1] ?? destination?.[2];
    if (url === undefined || /^(?:https?:|mailto:|#)/i.test(url)) {
      if (url === undefined && !rewriting) reject();
      continue;
    }
    if (managedImage.test(url)) images.add(url);
    else if (!rewriting) reject();
  }
  return [...images];
}
