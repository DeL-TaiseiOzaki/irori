import type { NoteDraft } from '../domain/note-drafts';
import type { CloudRoot } from '../domain/types';

/** The vaults whose contents hold connected folders, as the file service lists them. */
export interface CloudStorage {
  readonly dataDir: string;
  get(id: string): CloudRoot | Promise<CloudRoot>;
  list(): CloudRoot[] | Promise<CloudRoot[]>;
  resolve(id: string, relative: string): Promise<string>;
  /** What this device keeps of a document beside its file. */
  readDraft(doc: { scopeId: string; path: string }): Promise<NoteDraft | undefined>;
}
