import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { isSchemaPath } from '../domain/layers';
import { noteDestinations } from '../domain/note-links';
import { writtenPath } from '../domain/path-links';
import { within } from '../domain/scopes';
import { sessionWorkNamespace } from './session-work';

interface ReportFolders {
  scratch: string;
  schema: string;
  /** Authorized local vault and connection roots. SSH paths are never read. */
  roots: string[];
  workFolders: string[];
  remote?: {
    root: string;
    verify: (paths: string[]) => Promise<{ unsafe: boolean; saved: boolean }>;
  }[];
}

const sessionVariable =
  /^(?:\$(?:env:)?IRORI_SESSION_WORK|\$\{IRORI_SESSION_WORK\}|%IRORI_SESSION_WORK%|IRORI_SESSION_WORK)[/\\]/i;
const document = /\.(?:md|markdown|mdx|html?)$/i;
const maxBytes = 1024 * 1024;

/** A reply can name files as links, inline code or plain paths. Ignore example code. */
function* references(text: string, reply: boolean) {
  for (const { written } of noteDestinations(text)) yield written.replace(/\\([()])/g, '$1');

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
        yield attr[1] ?? attr[2] ?? attr[3];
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
        yield value;
    }
    for (const token of plain.split(/[\s"'<>\[\]()「」【】、。：]+/)) {
      const value = token.replace(/[.,;:!?]+$/, '');
      if (writtenPath(value, 'code') || sessionVariable.test(value) || value.startsWith('~/'))
        yield value;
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
async function inspect(text: string, options: ReportFolders) {
  const { remote = [], roots, schema } = options;
  const local: string[] = [];
  const requests = new Map<(typeof remote)[number], string[]>();
  const seen = new Set<string>();
  let sent = 0;
  for (const value of references(text, true)) {
    const ref = parse(value);
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    if (ref.split(/[/\\]/).includes(sessionWorkNamespace)) return { unsafe: true, saved: false };
    // Send only unambiguous absolute paths into the named host's own vault.
    // A reply or another vault's file names must never travel with the check.
    const destinations =
      ref.startsWith('/') && ![schema, ...roots].some((root) => within(root, ref))
        ? remote.filter((item) => path.posix.normalize(ref).startsWith(item.root + '/'))
        : [];
    if (destinations.length === 1) {
      const dest = destinations[0];
      if (++sent <= 64)
        requests.set(dest, [...(requests.get(dest) ?? []), path.posix.normalize(ref)]);
    } else local.push(ref);
  }
  const result = await inspectPaths(local, options);
  for (const [dest, files] of requests) {
    if (result.unsafe) break;
    const checked = await dest.verify(files);
    if (checked.unsafe) return { unsafe: true, saved: false };
    result.saved ||= checked.saved;
  }
  return result;
}

export async function inspectPaths(
  paths: string[],
  { scratch, schema, roots, workFolders }: ReportFolders,
) {
  const bases = [...new Set([schema, ...roots])];
  const work = [scratch, ...workFolders];
  function isWork(file: string) {
    return (
      file.split(/[/\\]/).includes(sessionWorkNamespace) || work.some((dir) => within(dir, file))
    );
  }
  const unsafe = { unsafe: true, saved: false };
  let saved = false;
  let probes = 0;
  for (const ref of paths) {
    if (sessionVariable.test(ref)) return unsafe;
    const targets = path.isAbsolute(ref)
      ? [path.resolve(ref)]
      : bases.map((base) => path.resolve(base, ref));
    if (targets.some(isWork)) return unsafe;
    if (
      !roots.includes(schema) &&
      path.isAbsolute(ref) &&
      within(schema, ref) &&
      !isSchemaPath(path.relative(schema, ref).split(path.sep).join('/'))
    )
      return unsafe;
    let found = false;
    for (const file of targets) {
      const root = roots.find((dir) => within(dir, file));
      if (
        !root ||
        probes >= 64 ||
        isSchemaPath(path.relative(root, file).split(path.sep).join('/'))
      )
        continue;
      probes++;
      const info = await localFile(root, file).catch(() => undefined);
      if (!info) continue;
      found = saved = true;
      if (!document.test(file)) continue;
      const content = await readDocument(file, info).catch(() => undefined);
      if (!content) continue;
      for (const link of references(content, false)) {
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
      probes++ < 64 &&
      (await localFile(scratch, path.resolve(scratch, ref)).catch(() => undefined))
    )
      return unsafe;
  }
  return { unsafe: false, saved };
}

/** True when a final report relies on temporary work. */
export async function checkWorkReport(text: string, options: ReportFolders): Promise<boolean> {
  return (await inspect(text, options)).unsafe;
}

/** A correction must point to an existing result, not merely omit the unsafe link. */
export async function hasSavedResult(text: string, options: ReportFolders): Promise<boolean> {
  return (await inspect(text, options)).saved;
}
