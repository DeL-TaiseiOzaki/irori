import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { isSchemaPath } from '../domain/layers';
import { noteDestinations } from '../domain/note-links';
import { sessionWorkNamespace } from '../domain/paths';
import { writtenPath } from '../domain/path-links';
import { within } from '../domain/scopes';

interface ReportFolders {
  scratch: string;
  schema: string;
  /** Authorized local vault and connection roots. SSH paths are never read. */
  roots: string[];
  workFolders: string[];
  /** Files of the work folder whose destination was declared: the person has them there, and takes them out. */
  declared?: string[];
  remote?: {
    root: string;
    verify: (paths: string[]) => Promise<{ unsafe: boolean; saved: boolean }>;
  }[];
}

export interface WorkReportCheck {
  /** True when the reply links to temporary work or a document that depends on it. */
  unsafe: boolean;
  /** True when the reply names an existing non-Schema file in an authorized vault or connected folder. */
  saved: boolean;
  /**
   * True when the reply names an existing non-Schema durable file: either in an
   * authorized vault/connected folder (`saved`) or in the irori agent's own folder
   * outside work (such as `records/`, `routines/`, `plans/` or `notes/`).
   */
  durable: boolean;
  /**
   * True when the reply names a non-Schema destination path inside an authorized
   * root, SSH vault or irori agent folder (or via a Markdown/HTML link) that cannot be
   * verified on disk.
   */
  missing: boolean;
}

interface ReportReference {
  value: string;
  linked: boolean;
}

export type PathInput = string | { path: string; linked?: boolean };

const sessionVariable =
  /^(?:\$(?:env:)?IRORI_SESSION_WORK|\$\{IRORI_SESSION_WORK\}|%IRORI_SESSION_WORK%|IRORI_SESSION_WORK)[/\\]/i;
const document = /\.(?:md|markdown|mdx|html?)$/i;
const maxBytes = 1024 * 1024;

/** A reply can name files as links, inline code or plain paths. Ignore example code. */
function* references(text: string, reply: boolean): Generator<ReportReference> {
  for (const { written } of noteDestinations(text))
    yield { value: written.replace(/\\([()])/g, '$1'), linked: true };

  let fence = '';
  for (const line of text.split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = '';
      continue;
    }
    if (fence) continue;
    const plain = line.replace(/`[^`]*`/g, '');
    for (const tag of plain.matchAll(/<[a-z][^<>]*>/gi)) {
      for (const attr of tag[0].matchAll(
        /\s(?:src|href|poster)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi,
      ))
        yield { value: attr[1] ?? attr[2] ?? attr[3], linked: true };
    }
    // A document's own examples and prose are not dependencies. In a reply
    // a description of temporary material is not itself a delivery.
    if (
      !reply ||
      /\b(?:temporary|intermediate|scratch files?|discarded|deleted)\b|一時ファイル|中間生成物|削除済み/i.test(
        plain,
      )
    )
      continue;
    for (const code of line.matchAll(/`([^`]+)`/g)) {
      const value = code[1];
      if (
        writtenPath(value, 'code') ||
        sessionVariable.test(value) ||
        (/\.\w+$/.test(value) && (path.isAbsolute(value) || value.startsWith('~/')))
      )
        yield { value, linked: false };
    }
    for (const token of plain.split(/[\s"'<>\[\]()「」【】、。：]+/)) {
      const value = token.replace(/[.,;:!?]+$/, '');
      if (writtenPath(value, 'code') || sessionVariable.test(value) || value.startsWith('~/'))
        yield { value, linked: false };
    }
  }
}

/** Check the path one component at a time, without walking through links. */
async function localFile(root: string, file: string) {
  const relative = path.relative(root, file);
  if (!relative || !within(root, file) || !(await lstat(root)).isDirectory()) return;
  const parts = relative.split(path.sep);
  if (parts.length > 64) return;
  let current = root;
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    if (!(await lstat(current)).isDirectory()) return;
  }
  const info = await lstat(file);
  if (
    info.isFile() &&
    info.nlink === 1 &&
    (await realpath(file)) === path.join(await realpath(root), relative)
  )
    return info;
}

/** Verify the opened handle before reading. Don't follow a document's links. */
async function readDocument(file: string, info: { dev: number; ino: number; size: number }) {
  if (info.size > maxBytes) return;
  const handle = await open(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const opened = await handle.stat();
    if (
      opened.dev !== info.dev ||
      opened.ino !== info.ino ||
      !opened.isFile() ||
      opened.size > maxBytes ||
      opened.nlink !== 1
    )
      return;
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(opened.size));
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

function parse(value: string) {
  if (sessionVariable.test(value)) return value;
  const local = value.replace(/^~(?=[/\\])/, () => homedir());
  return writtenPath(local.split('?')[0], 'href')?.path;
}

/**
 * A bounded check of reported paths and direct Markdown/HTML dependencies.
 * Do not scan directories, fetch URLs or open a document outside the run's
 * authorized local roots. A bare file name can be relative to scratch or a
 * vault. Prefer the durable file if there are copies in both places.
 */
async function inspect(text: string, options: ReportFolders): Promise<WorkReportCheck> {
  const { remote = [], roots, schema } = options;
  const local = new Map<string, boolean>();
  const requests = new Map<(typeof remote)[number], string[]>();
  const remoteSeen = new Set<string>();
  let sent = 0;
  for (const { value, linked } of references(text, true)) {
    const ref = parse(value);
    if (!ref) continue;
    if (ref.split(/[/\\]/).includes(sessionWorkNamespace))
      return { unsafe: true, saved: false, durable: false, missing: false };
    // Send only unambiguous absolute paths into the named host's own vault.
    // A reply or another vault's file names must never travel with the check.
    const destinations =
      ref.startsWith('/') && ![schema, ...roots].some((root) => within(root, ref))
        ? remote.filter((item) => path.posix.normalize(ref).startsWith(item.root + '/'))
        : [];
    if (destinations.length === 1) {
      const normalized = path.posix.normalize(ref);
      if (remoteSeen.has(normalized)) continue;
      remoteSeen.add(normalized);
      const dest = destinations[0];
      if (++sent <= 64) requests.set(dest, [...(requests.get(dest) ?? []), normalized]);
    } else {
      local.set(ref, (local.get(ref) ?? false) || linked);
    }
  }
  const result = await inspectPaths(
    [...local.entries()].map(([ref, linked]) => ({ path: ref, linked })),
    options,
  );
  for (const [dest, files] of requests) {
    if (result.unsafe) break;
    const checked = await dest.verify(files);
    if (checked.unsafe) return { unsafe: true, saved: false, durable: false, missing: false };
    if (checked.saved) {
      result.saved = true;
      result.durable = true;
    } else if (
      files.some((file) => !isSchemaPath(path.posix.relative(dest.root, file).replace(/^\/+/, '')))
    ) {
      result.missing = true;
    }
  }
  return result;
}

export async function inspectPaths(
  paths: PathInput[],
  { scratch, schema, roots, workFolders, declared = [] }: ReportFolders,
): Promise<WorkReportCheck> {
  const bases = [...new Set([schema, ...roots])];
  const work = [scratch, ...workFolders];
  function isWork(file: string) {
    return (
      file.split(/[/\\]/).includes(sessionWorkNamespace) || work.some((dir) => within(dir, file))
    );
  }
  const unsafe: WorkReportCheck = { unsafe: true, saved: false, durable: false, missing: false };
  let saved = false;
  let durable = false;
  let missing = false;
  let probes = 0;
  const hasSeparateSchema = !roots.includes(schema);
  for (const entry of paths) {
    const ref = typeof entry === 'string' ? entry : entry.path;
    const linked = typeof entry === 'string' ? false : !!entry.linked;
    if (sessionVariable.test(ref)) return unsafe;
    const targets = path.isAbsolute(ref)
      ? [path.resolve(ref)]
      : bases.map((base) => path.resolve(base, ref));
    if (targets.some(isWork)) return unsafe;
    let found = false;
    let probedNonSchema = false;
    for (const file of targets) {
      const root = roots.find((dir) => within(dir, file));
      const base = root ?? (hasSeparateSchema && within(schema, file) ? schema : undefined);
      if (
        !base ||
        probes >= 64 ||
        isSchemaPath(path.relative(base, file).split(path.sep).join('/'))
      )
        continue;
      probedNonSchema = true;
      probes++;
      const info = await localFile(base, file).catch(() => undefined);
      if (!info) continue;
      found = durable = true;
      if (root) saved = true;
      if (!document.test(file)) continue;
      const content = await readDocument(file, info).catch(() => undefined);
      if (!content) continue;
      for (const { value: link } of references(content, false)) {
        const target = parse(link);
        if (
          target &&
          (sessionVariable.test(target) || isWork(path.resolve(path.dirname(file), target)))
        )
          return unsafe;
      }
    }
    if (
      !found &&
      !path.isAbsolute(ref) &&
      !declared.includes(path.posix.normalize(ref.replaceAll('\\', '/'))) &&
      probes++ < 64 &&
      (await localFile(scratch, path.resolve(scratch, ref)).catch(() => undefined))
    )
      return unsafe;
    if (!found && probedNonSchema && (path.isAbsolute(ref) || linked)) missing = true;
  }
  return { unsafe: false, saved, durable, missing };
}

/** Inspects a final reply for temporary work dependencies, durable files and missing targets. */
export async function inspectWorkReport(
  text: string,
  options: ReportFolders,
): Promise<WorkReportCheck> {
  return inspect(text, options);
}

/** True when a final report relies on temporary work. */
export async function checkWorkReport(text: string, options: ReportFolders): Promise<boolean> {
  return (await inspect(text, options)).unsafe;
}

/** A correction must point to an existing result, not merely omit the unsafe link. */
export async function hasSavedResult(text: string, options: ReportFolders): Promise<boolean> {
  return (await inspect(text, options)).saved;
}
