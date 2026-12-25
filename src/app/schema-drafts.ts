import { useDraft } from './useDraft';

/** The words of one Schema form, and the version of the file they were written on. */
export interface SchemaWords {
  base?: string;
  [field: string]: string | undefined;
}

function read(text: string): Record<string, SchemaWords> {
  try {
    return text ? (JSON.parse(text) as Record<string, SchemaWords>) : {};
  } catch {
    return {};
  }
}

/**
 * What is typed in one owner's Schema forms and not yet in its files (ADR 107): kept on
 * this device as irori's other drafts are, so it stands when another item is opened, the
 * sheet is closed or irori restarts. `item` names a form: its kind and what it edits.
 */
export function useSchemaDrafts(scopeId: string) {
  const draft = useDraft({ scopeId, kind: 'schema' });
  const all = read(draft.text);
  return {
    ready: draft.ready || !!draft.error,
    error: draft.error,
    retry: draft.retry,
    of: (item: string): SchemaWords | undefined => all[item],
    has: (item: string) => item in all,
    /** Keeps a form's words, or with none forgets them. */
    keep(item: string, words?: SchemaWords) {
      // Another form of this owner may have written since this render.
      const now = read(draft.snapshot().text);
      if (words) now[item] = words;
      else if (item in now) delete now[item];
      else return;
      draft.setText(Object.keys(now).length ? JSON.stringify(now) : '');
    },
  };
}
export type SchemaDrafts = ReturnType<typeof useSchemaDrafts>;
