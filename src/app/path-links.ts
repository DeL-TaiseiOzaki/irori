import { createContext, useContext } from 'react';
import {
  isAbsolute,
  locatePath,
  namedVaults,
  writtenPath,
  type PathRoot,
  type PathTarget,
  type ShownFile,
  type WrittenPath,
} from '../domain/path-links';

/**
 * What the window lends a reply's paths: the folders they may land in (the
 * workspace's vaults, their connected folders and the irori agent's), and the
 * stage that opens them.
 */
export interface PathOpener {
  roots: PathRoot[];
  agentId?: string;
  /** The workspace whose folders the host looks in. */
  workspaceId?: string;
  /** A vault's name, or `irori agent`, for a choice between files. */
  name: (scopeId: string) => string;
  open: (target: PathTarget) => void;
  /** Keeps a page written in a reply as a file of a vault, and opens it there. */
  keepPage: (page: WrittenPage) => Promise<void>;
}
/** A page an agent wrote inside its reply, with whose agent it was and the note it was about. */
export interface WrittenPage {
  scopeId: string;
  title: string;
  text: string;
  note?: string;
}
export const PathOpenerContext = createContext<PathOpener | undefined>(undefined);
/** Whose agent wrote the reply: a vault's id or the irori agent's; its relative paths start in that folder. */
export const PathBase = createContext<string | undefined>(undefined);

/** The note the reply was asked about, in its writer's folder. */
export const ReplyNote = createContext<string | undefined>(undefined);

/** The folder of the agent whose steps are shown: a vault's, or the irori agent's. */
export function useBaseFolder() {
  const opener = useContext(PathOpenerContext);
  const base = useContext(PathBase);
  return opener?.roots.find((root) => root.scopeId === base && !root.prefix)?.root;
}

/** A path a reply names: what was written, and the file it points at once the host has found it. */
export interface PathLinkTarget {
  written: WrittenPath;
  /** Known at once for an absolute path in one of the folders. */
  target?: PathTarget;
  /** Every file it may be, the one to open alone when there is one. */
  find: (from?: string) => Promise<PathTarget[]>;
  /** Looking for it may reach an SSH host, which only a press of the person's does. */
  far: boolean;
  /** The one file, for showing it unasked, with its bytes on `read`: no login is started. */
  shown: (read: boolean) => Promise<ShownFile>;
  /** When a relayed path doesn't say which SSH host, the person can choose. */
  searchIn: () => PathRoot[];
  open: (target: PathTarget) => void;
  name: (scopeId: string) => string;
}

/**
 * The path a link's destination or inline code names, and how to find and open
 * it. A relative path is always offered: where its writer works is where it is
 * looked for first (ADR 044). So is a link to an absolute one, as Codex writes
 * every file it names: the host answers with the folders as they are now, which
 * a run may have added to (its work folder) since the window read them.
 * Inline code naming an absolute path is a path only when one of the folders
 * holds it. A file a tool names (`file`) is its path as it stands.
 */
export function usePathTarget(
  value: string | undefined,
  kind: 'href' | 'code' | 'file',
): PathLinkTarget | undefined {
  const opener = useContext(PathOpenerContext);
  const base = useContext(PathBase);
  if (!opener || !value) return undefined;
  const written = kind === 'file' ? { path: value.replace(/\\/g, '/') } : writtenPath(value, kind);
  if (!written) return undefined;
  const absolute = isAbsolute(written.path);
  const writer = absolute && opener.roots.find((root) => root.scopeId === base && root.host);
  const target = absolute ? locatePath(written, writer ? [writer] : opener.roots) : undefined;
  if (kind !== 'href' && absolute && !target) return undefined;
  const at = {
    ...(written.line && { line: written.line }),
    ...(written.column && { column: written.column }),
  };
  const hosts = opener.roots.filter((root) => root.host);
  return {
    written,
    target,
    far:
      hosts.some((root) => root.scopeId === base) ||
      (base === opener.agentId && namedVaults(written.path, hosts).length > 0),
    searchIn: () => {
      if (!base || base !== opener.agentId) return [];
      const named = namedVaults(written.path, hosts);
      if (named.length === 1) return []; // The host already checked this one.
      return named.length || absolute ? named : hosts;
    },
    shown: (read) =>
      window.irori.shownFile({
        path: written.path,
        ...(base && { from: base }),
        ...(opener.workspaceId && { workspaceId: opener.workspaceId }),
        ...(read && { read }),
      }),
    find: async (from = base) =>
      (
        await window.irori.locateAgentPath({
          path: written.path,
          ...(from && { from }),
          ...(opener.workspaceId && { workspaceId: opener.workspaceId }),
        })
      ).map((found) => ({ ...found, ...at })),
    open: opener.open,
    name: opener.name,
  };
}
