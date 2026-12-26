import { writtenPath } from './path-links';
import { replyImages } from './reply-images';
import { stepEdits } from './run-changes';
import type { AgentEvent } from './types';

/** A file the conversation speaks of, before it is looked for. */
export type SpokenFile = {
  /** A run made or changed it; a reply only links to it otherwise. */
  made: boolean;
} & (
  | { scopeId: string; path: string }
  /** As a step or a reply wrote it, and whose agent did. */
  | { written: string; from: string }
);

const link =
  /(?<!!)\[(?:\\.|[^\]\\\n])*\]\(\s*(?:<((?:\\.|[^<>\n\\])*)>|((?:\\.|\((?:\\.|[^\s()\\])*\)|[^\s()\\])+))/g;

/** The files a reply links or shows, as its Markdown means them. */
function linkedFiles(text: string) {
  const links = [...text.matchAll(link)].map(([, angled, plain]) =>
    (angled ?? plain).replace(/\\([!-/:-@[-`{-~])/g, '$1'),
  );
  return [...links, ...replyImages(text)].flatMap((href) => {
    const found = writtenPath(href, 'href');
    // A link to a folder or to a word names no file.
    return found && /[^/]\.[^./]+$/.test(found.path) ? [found.path] : [];
  });
}

/**
 * What a conversation's runs made and changed, and what its replies link to, the newest first
 * and each once. A file its last run deleted is left out. `owner` is whose conversation it is.
 */
export function spokenFiles(events: readonly AgentEvent[], owner: string): SpokenFile[] {
  const runs = new Map<string, AgentEvent[]>();
  for (const event of events) {
    if (event.redone) continue;
    // Set again, so the runs stand in the order of their last event.
    const run = runs.get(event.runId) ?? [];
    run.push(event);
    runs.delete(event.runId);
    runs.set(event.runId, run);
  }
  const found = new Map<string, SpokenFile>();
  const gone = new Set<string>();
  const add = (key: string, file: SpokenFile) => {
    if (gone.has(key)) return;
    const before = found.get(key);
    if (!before) found.set(key, file);
    else if (file.made) before.made = true;
  };
  for (const run of [...runs.values()].reverse()) {
    const listed = run.flatMap((event) => event.changes ?? []);
    for (const { scopeId, path, kind } of listed) {
      const key = `${scopeId}\0${path}`;
      if (kind !== 'deleted') add(key, { scopeId, path, made: true });
      else if (!found.has(key)) gone.add(key);
    }
    if (!listed.length) {
      // An SSH host, a run cut off or an earlier version: what its edit steps name.
      const results = new Map(run.flatMap((event) => (event.result ? [[event.call, event]] : [])));
      for (const call of run) {
        if (call.type !== 'tool' || !call.call || call.result) continue;
        const from = call.delegate?.scopeId ?? owner;
        for (const edit of stepEdits(call, results.get(call.call) ?? call))
          if (edit.kind !== 'deleted')
            add(`${from}\0written\0${edit.path}`, { written: edit.path, from, made: true });
      }
    }
    for (const event of [...run].reverse()) {
      if (event.type !== 'text' || event.role === 'user') continue;
      const from = event.delegate?.scopeId ?? owner;
      for (const written of linkedFiles(event.text))
        add(`${from}\0written\0${written}`, { written, from, made: false });
    }
  }
  return [...found.values()];
}
