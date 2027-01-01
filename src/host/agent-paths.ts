import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  endsWithWritten,
  isAbsolute,
  namedVaults,
  pathFromRoot,
  pathCandidates,
  type AgentPathQuery,
  type PathRoot,
  type PathTarget,
  type ShownFile,
} from '../domain/path-links';
import type { Space, WorkspaceProfile } from '../domain/types';
import type { FileService } from './files';
import type { RemoteHosts } from './remote-hosts';
import type { YourAiService } from './you';

/** How many files a search by name looks at before it stops, and how many it returns. */
const walkLimit = 20000;
const matchLimit = 20;
const skipped = new Set(['.git', 'node_modules']);

interface PathFiles {
  list(): Space[];
  resolve(scopeId: string, rel: string): Promise<string>;
  cloud?: {
    linkedFolders?(scopeId: string): { path: string; target: string }[];
    workPlace?(scopeId: string): Promise<{ path: string; target: string } | undefined>;
  };
}

/** Only the desktop has an irori agent folder. */
interface AgentFolder extends PathRoot {
  resolve(rel: string): Promise<string>;
}

/** One machine's roots, connected folders and work folders (ADR 044, 045). */
class DiskPaths {
  constructor(
    private files: PathFiles,
    private vaults: Space[],
    private agent?: AgentFolder,
  ) {}

  async folders() {
    const roots: PathRoot[] = [];
    const searched: PathRoot[] = [];
    const cloud = this.files.cloud;
    for (const space of this.vaults) {
      const vault = { scopeId: space.scopeId, root: space.root };
      roots.push(vault);
      searched.push(vault);
      for (const folder of cloud?.linkedFolders?.(space.scopeId) ?? [])
        roots.push({ scopeId: space.scopeId, root: folder.target, prefix: folder.path });
      const work = await cloud?.workPlace?.(space.scopeId).catch(() => undefined);
      if (!work) continue;
      const root = { scopeId: space.scopeId, root: work.target, prefix: work.path };
      roots.push(root);
      if (!work.target.startsWith(`${space.root}${path.sep}`)) searched.push(root);
    }
    if (this.agent) {
      const { scopeId, root: folder } = this.agent;
      const root = { scopeId, root: await fs.realpath(folder).catch(() => folder) };
      roots.push(root);
      searched.push(root);
    }
    return { roots, searched };
  }
  /** Whether a file is there, through each folder's own guards. */
  private async exists(target: PathTarget) {
    try {
      const file =
        target.scopeId === this.agent?.scopeId
          ? await this.agent.resolve(target.path)
          : await this.files.resolve(target.scopeId, target.path);
      return (await fs.stat(file)).isFile();
    } catch {
      return false;
    }
  }
  /**
   * The file a written path names: the first candidate that is there, or else
   * every file whose path ends as written, the writer's own first. Empty when
   * none is.
   */
  async locate(query: AgentPathQuery): Promise<PathTarget[]> {
    // An edit step names its file as the CLI wrote it, which on Windows is with `\`.
    if (path.sep === '\\') query = { ...query, path: query.path.replace(/\\/g, '/') };
    const { roots, searched: starts } = await this.folders();
    for (const target of pathCandidates(query.path, roots, query.from))
      if (await this.exists(target)) return [target];
    if (isAbsolute(query.path)) return [];
    // Keep a real path like Code/Code/src/app.ts ahead of the shorter spelling.
    const found: PathTarget[] = [];
    for (const { scopeId, root } of this.vaults) {
      const path = pathFromRoot(query.path, root);
      if (path && (await this.exists({ scopeId, path }))) found.push({ scopeId, path });
      if (found.length >= matchLimit) break;
    }
    if (found.length) return found;
    const order = [
      ...starts.filter((root) => root.scopeId === query.from),
      ...starts.filter((root) => root.scopeId !== query.from),
    ];
    const tails = [query.path, ...(/^[ab]\/./.test(query.path) ? [query.path.slice(2)] : [])];
    let budget = walkLimit;
    for (const root of order) {
      // Another vault's folder inside this one is that vault's to search.
      const inner = new Set(
        starts
          .filter((other) => other !== root && other.root.startsWith(`${root.root}${path.sep}`))
          .map((other) => other.root),
      );
      const queue = [''];
      while (queue.length && budget > 0 && found.length < matchLimit) {
        const rel = queue.shift()!;
        const dir = path.join(root.root, ...rel.split('/').filter(Boolean));
        if (rel && inner.has(dir)) continue;
        const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
          if (--budget < 0) break;
          if (skipped.has(entry.name)) continue;
          const child = rel ? `${rel}/${entry.name}` : entry.name;
          // Links lead out of the folder, connected folders among them.
          if (entry.isDirectory()) queue.push(child);
          else if (entry.isFile() && tails.some((tail) => endsWithWritten(child, tail))) {
            const target = {
              scopeId: root.scopeId,
              path: root.prefix ? `${root.prefix}/${child}` : child,
            };
            if (await this.exists(target)) found.push(target);
            if (found.length >= matchLimit) break;
          }
        }
      }
    }
    return found;
  }
}

class NotConnected extends Error {
  constructor(readonly hostId: string) {
    super('The SSH host is not connected');
  }
}

/** Run on the vault host. Only names inside the requested vault cross back. */
export async function locateInVault(files: FileService, scopeId: string, written: string) {
  const disk = new DiskPaths(files, [files.get(scopeId)]);
  const found = await disk.locate({ path: written, from: scopeId });
  return found.map((target) => target.path);
}

/** Route a clicked path to its writer's machine without walking SSH paths on this device. */
export class AgentPaths {
  constructor(
    private deps: {
      files: PathFiles;
      you: Pick<YourAiService, 'load' | 'rootOf' | 'schemaFolder'>;
      workspaces: () => Promise<WorkspaceProfile[]>;
      remote?: Pick<RemoteHosts, 'list' | 'locateAgentPath' | 'connected'>;
    },
  ) {}

  private async folders(workspaceId?: string) {
    const { files, you, remote } = this.deps;
    const { id } = await you.load();
    const ids = workspaceId
      ? ((await this.deps.workspaces()).find((item) => item.id === workspaceId)?.scopeIds ?? [])
      : undefined;
    const members = (spaces: Space[]) =>
      ids ? ids.flatMap((id) => spaces.filter((space) => space.scopeId === id)) : spaces;
    const root = you.rootOf(id, workspaceId);
    const agent = root
      ? {
          scopeId: id,
          root,
          resolve: async (rel: string) => (await you.schemaFolder(workspaceId)).resolve(rel),
        }
      : undefined;
    const local = members(files.list());
    const far = members(remote?.list() ?? []);
    return { disk: new DiskPaths(files, local, agent), local, far, id };
  }

  /** Rendering a transcript must not start SSH logins. Use the registered roots. */
  async roots(workspaceId?: string): Promise<PathRoot[]> {
    const { disk, far } = await this.folders(workspaceId);
    return [
      ...(await disk.folders()).roots,
      ...far.map(({ scopeId, root, host }) => ({ scopeId, root, host })),
    ];
  }

  /** The one file a path means, looked for only where no login is needed. */
  async shown(query: AgentPathQuery): Promise<ShownFile> {
    try {
      const found = await this.locate(query, true);
      return found.length === 1
        ? { state: 'found', scopeId: found[0].scopeId, path: found[0].path }
        : { state: 'none' };
    } catch (error) {
      if (error instanceof NotConnected) return { state: 'waiting', hostId: error.hostId };
      throw error;
    }
  }

  /** `quiet` asks no host that is not connected. */
  async locate(query: AgentPathQuery, quiet = false): Promise<PathTarget[]> {
    const { disk, local, far, id } = await this.folders(query.workspaceId);
    const { from, path } = query;
    const remote = this.deps.remote;
    const there = async (scopeId: string) => {
      if (!remote) return [];
      // Asked in the same tick as the check: a request on an open link starts no login.
      if (quiet && !remote.connected(scopeId))
        throw new NotConnected(far.find((space) => space.scopeId === scopeId)!.host!.id);
      const paths = await remote.locateAgentPath(scopeId, path);
      return paths.map((path) => ({ scopeId, path }));
    };
    // A report and the vault agent's own column both identify the writer. A
    // missing file there must never open a namesake on the desktop.
    if (from && from !== id) {
      if (far.some((space) => space.scopeId === from)) return there(from);
      if (!local.some((space) => space.scopeId === from)) return [];
    }
    const found = await disk.locate(query);
    if (found.length || !far.length || (from && from !== id)) return found;
    // The irori agent can repeat a report's absolute or vault-prefixed path.
    // Don't send a path to an arbitrary host when several could hold it.
    const matches = namedVaults(path, far);
    return matches.length === 1 ? there(matches[0].scopeId) : [];
  }
}
