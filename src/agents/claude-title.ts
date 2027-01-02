import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ifPresent } from '../host/local-json';

// Claude Code names each of its sessions in a few words, in the language of the
// conversation, and writes the name into the session's own file (`ai-title`), again and
// again so that it stays near the end. Reading it there asks nothing of a model.

/** How much of a session's file is looked at, at its end and then at its beginning. */
const looked = 64 * 1024;

/** The newest name in these lines: one the person gave in the CLI before the CLI's own. */
function named(text: string) {
  const newest = (type: string, key: string) => {
    for (const line of text.split('\n').reverse()) {
      if (!line.includes(`"${type}"`)) continue;
      try {
        const entry = JSON.parse(line) as Record<string, unknown>;
        const name = entry.type === type && entry[key];
        if (typeof name === 'string' && name.trim()) return name.replace(/\s+/g, ' ').trim();
      } catch {
        // A line the part looked at cuts in two.
      }
    }
  };
  return newest('custom-title', 'customTitle') ?? newest('ai-title', 'aiTitle');
}

/** The session's file in Claude Code's folder, which holds one folder for each place it ran in. */
async function sessionFile(config: string, session: string) {
  const projects = path.join(config, 'projects');
  const places = (await ifPresent(fs.readdir(projects))) ?? [];
  const found = await Promise.all(
    places.map(async (place) => {
      const file = path.join(projects, place, `${session}.jsonl`);
      const info = await fs.stat(file).catch(() => undefined);
      return info?.isFile() ? file : undefined;
    }),
  );
  return found.find(Boolean);
}

/** What Claude Code calls a session, or nothing while it has no name for it. */
export async function claudeTitle(config: string, session: string) {
  if (!/^[0-9a-f-]{36}$/i.test(session)) return undefined;
  const file = await sessionFile(config, session);
  if (!file) return undefined;
  const handle = await fs.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const part = async (from: number) => {
      const bytes = Buffer.alloc(Math.min(looked, size - from));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, from);
      return named(bytes.toString('utf8', 0, bytesRead));
    };
    const end = Math.max(0, size - looked);
    return (await part(end)) ?? (end ? await part(0) : undefined);
  } finally {
    await handle.close();
  }
}
