import { promises as fs } from 'node:fs';
import path from 'node:path';
import { FileService, hash } from './files';
import { classify } from '../domain/scopes';
import { SerialQueue } from './serial-queue';
import { isMissing, writeExclusive, writeLocalFile } from './local-json';
import { newFolder, whole, type Undo } from './put-back';
import { t } from '../domain/i18n';

export const imageLimit = 20 * 1024 * 1024;
export function imageType(bytes: Uint8Array) {
  const b = Buffer.from(bytes);
  if (b.length > imageLimit)
    throw Error(t('画像は 20 MiB 以下にしてください。', 'Images must be 20 MiB or smaller.'));
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return 'jpeg';
  if (/^GIF8[79]a$/.test(b.subarray(0, 6).toString())) return 'gif';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP')
    return 'webp';
  throw Error(
    t('PNG・JPEG・GIF・WebP の画像を選択してください。', 'Choose a PNG, JPEG, GIF or WebP image.'),
  );
}
/**
 * The MIME type a note shows an image's bytes as. Besides the formats a note can
 * be given, it shows the ones irori's image viewer opens: BMP and AVIF by their
 * signature, and SVG by its name and its `<svg` element. The renderer draws each
 * through an `<img>` data URL, where an SVG runs none of its scripts.
 */
export function shownImageType(bytes: Uint8Array, name: string) {
  const b = Buffer.from(bytes);
  if (b.length > imageLimit)
    throw Error(t('画像は 20 MiB 以下にしてください。', 'Images must be 20 MiB or smaller.'));
  if (b.subarray(0, 2).toString('latin1') === 'BM' && b.length >= 26) return 'image/bmp';
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') {
    const box = Math.min(b.readUInt32BE(0), b.length, 256);
    for (let at = 8; at + 4 <= box; at += 4)
      if (at !== 12 && ['avif', 'avis'].includes(b.subarray(at, at + 4).toString('latin1')))
        return 'image/avif';
  }
  if (/\.svg$/i.test(name)) {
    const head = b
      .subarray(0, 64 * 1024)
      .toString('utf8')
      .replace(/^\uFEFF/, '');
    if (/^\s*</.test(head) && /<svg[\s>]/i.test(head)) return 'image/svg+xml';
  }
  try {
    return `image/${imageType(bytes)}`;
  } catch {
    throw Error(
      t(
        'PNG・JPEG・GIF・WebP・SVG・BMP・AVIF の画像を表示できます。',
        'Images in PNG, JPEG, GIF, WebP, SVG, BMP or AVIF can be shown.',
      ),
    );
  }
}
export function imagePath(note: string, url: string) {
  const decoded = decodeURIComponent(url);
  if (!decoded || /^(?:[a-z][a-z\d+.-]*:|\/)/i.test(decoded) || /[\\\0?#]/.test(decoded))
    throw Error(
      t(
        'ノート内の相対画像パスを指定してください。',
        'Give a relative image path inside the note.',
      ),
    );
  return path.posix.normalize(path.posix.join(path.posix.dirname(note), decoded));
}
/** What ImageService needs from CloudService to reach into a connected folder. */
export interface ImageCloudHooks {
  /** Resolves a path in a connected folder to its real location, link verified. */
  resolve(scopeId: string, rel: string): Promise<string>;
  /** Whether the connection covering rel is mounted so that it can be changed. */
  writable(scopeId: string, rel: string): boolean;
}
export class ImageService {
  private queue = new SerialQueue();
  constructor(
    private files: FileService,
    private cloud?: ImageCloudHooks,
  ) {}
  /** Keeps a picture, or with `page` a web page's file, in the note's `_assets/`. */
  save(scopeId: string, note: string, bytes: Uint8Array, page?: 'html' | 'htm' | 'xhtml') {
    return this.queue.run(() => whole((done) => this.saveBytes(scopeId, note, bytes, page, done)));
  }
  // Every scope is a registered KB; its `contents` layer holds the connected folders.
  private resolvePath(scopeId: string, rel: string) {
    return this.files.resolve(scopeId, rel);
  }
  private isDrive(scopeId: string, note: string) {
    return classify(this.files.get(scopeId), note) === 'contents';
  }
  private async saveBytes(
    scopeId: string,
    note: string,
    bytes: Uint8Array,
    page: string | undefined,
    done: Undo[],
  ) {
    if (page && bytes.length > imageLimit)
      throw Error(
        t('HTML は 20 MiB 以下にしてください。', 'HTML files must be 20 MiB or smaller.'),
      );
    const ext = page ?? imageType(bytes);
    if (!/\.md$/i.test(note))
      throw Error(
        t(
          '編集できる Markdown ノートに画像を追加してください。',
          'Add images to an editable Markdown note.',
        ),
      );
    const drive = this.isDrive(scopeId, note);
    if (drive && !this.cloud)
      throw Error(
        t(
          '編集できる Markdown ノートに画像を追加してください。',
          'Add images to an editable Markdown note.',
        ),
      );
    // Resolving first verifies the mount, which is also what lets the writable check
    // below answer correctly for a connection not yet touched in this process.
    const filename = await this.resolvePath(scopeId, note);
    if (drive && this.cloud && !this.cloud.writable(scopeId, note))
      throw Error(
        t(
          'このクラウドフォルダは読み取り専用で接続されています。',
          'This cloud folder is connected read-only.',
        ),
      );
    const relDir = path.posix.join(path.posix.dirname(note), '_assets');
    const directory = path.join(path.dirname(filename), '_assets');
    // Check existing aliases before any write; never create a disconnected cloud fallback.
    await newFolder(directory, done).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const actual = await this.resolvePath(scopeId, relDir);
    if (actual !== directory || (await fs.lstat(directory)).isSymbolicLink())
      throw Error(
        t('_assets は通常のフォルダにしてください。', '_assets must be an ordinary folder.'),
      );
    const name = `${page ? 'page' : 'image'}-${hash(Buffer.from(bytes))}.${ext}`;
    const target = path.join(directory, name);
    try {
      const stat = await fs.lstat(target);
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        hash(await fs.readFile(target)) !== hash(Buffer.from(bytes))
      )
        throw Error(
          t('保存先の画像が変更されています。', 'The image at the destination has changed.'),
        );
    } catch (error) {
      if (!isMissing(error)) throw error;
      if (drive)
        // Drive has no atomic rename: replacing a file there deletes and re-creates it.
        // The file is new either way, so an exclusive direct write is enough.
        await writeExclusive(target, Buffer.from(bytes), undefined, false);
      else await writeLocalFile(target, Buffer.from(bytes));
    }
    return `_assets/${name}`;
  }
  async read(scopeId: string, note: string, url: string) {
    await this.resolvePath(scopeId, note);
    const filename = await this.resolvePath(scopeId, imagePath(note, url));
    if ((await fs.stat(filename)).size > imageLimit)
      throw Error(t('画像は 20 MiB 以下にしてください。', 'Images must be 20 MiB or smaller.'));
    const bytes = await fs.readFile(filename);
    return `data:${shownImageType(bytes, filename)};base64,${bytes.toString('base64')}`;
  }
}
