import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';

/** The person's own trash on this host, as a Linux desktop keeps it. */
function homeTrash() {
  const data = process.env.XDG_DATA_HOME;
  return path.join(
    data && path.isAbsolute(data) ? data : path.join(os.homedir(), '.local', 'share'),
    'Trash',
  );
}

/** The highest folder above `filename` that is on its file system. */
async function topOf(filename: string, device: number) {
  let top = path.dirname(filename);
  for (;;) {
    const parent = path.dirname(top);
    if (parent === top) return top;
    const info = await fs.stat(parent).catch(() => undefined);
    if (!info || info.dev !== device) return top;
    top = parent;
  }
}

/** A trash folder with its two parts, made for the person alone when it is new. */
async function prepare(trash: string) {
  await fs.mkdir(path.join(trash, 'files'), { recursive: true, mode: 0o700 });
  await fs.mkdir(path.join(trash, 'info'), { recursive: true, mode: 0o700 });
}

/** A path as a `.trashinfo` file writes it: each part URL-escaped. */
const escaped = (value: string) => value.split('/').map(encodeURIComponent).join('/');

/** Now in the local time a `.trashinfo` file writes, to the second. */
function deletionDate(at = new Date()) {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
}

/**
 * Moves a file or folder to the trash of the person's account on this host, as a
 * Linux file manager does (the freedesktop.org Trash specification), so that `gio
 * trash` and `trash-cli` there list and restore it (ADR 084). An entry on the file
 * system of the person's home goes to the home trash; one elsewhere to `.Trash-<uid>`
 * at the top of its own file system. Where neither can be made, it throws, and
 * nothing is moved.
 */
export async function trashOnHost(filename: string): Promise<void> {
  const absolute = path.resolve(filename);
  const entry = await fs.lstat(absolute);
  const home = homeTrash();
  let trash = home;
  let named = absolute;
  await prepare(home).catch(() => {});
  const homeDevice = await fs.stat(home).then(
    (info) => info.dev,
    () => undefined,
  );
  if (homeDevice !== entry.dev) {
    const top = await topOf(absolute, entry.dev);
    const uid = process.getuid?.() ?? 0;
    trash = path.join(top, `.Trash-${uid}`);
    await prepare(trash);
    // A trash at the top of a file system names what it held from that top.
    named = path.relative(top, absolute);
  }
  const base = path.basename(absolute);
  const extension = path.extname(base);
  const stem = base.slice(0, base.length - extension.length);
  // The info file is made first and alone, which reserves the name among concurrent deletions.
  for (let count = 1; count < 10000; count++) {
    const name = count === 1 ? base : `${stem}.${count}${extension}`;
    const info = path.join(trash, 'info', `${name}.trashinfo`);
    try {
      await fs.writeFile(
        info,
        `[Trash Info]\nPath=${escaped(named)}\nDeletionDate=${deletionDate()}\n`,
        { flag: 'wx', mode: 0o600 },
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    const kept = path.join(trash, 'files', name);
    if (
      await fs.lstat(kept).then(
        () => true,
        () => false,
      )
    ) {
      await fs.rm(info, { force: true });
      continue;
    }
    try {
      await fs.rename(absolute, kept);
    } catch (error) {
      await fs.rm(info, { force: true });
      throw error;
    }
    return;
  }
  throw Error('No free name was found in the trash.');
}
