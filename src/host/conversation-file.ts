import path from 'node:path';
import type { FileView } from '../domain/file-views';
import { t } from '../domain/i18n';
import { remoteFileBytes, type RemoteFilePart, type RemoteImage } from '../domain/remote-control';
import { replyImages } from '../domain/reply-images';
import { imageMimeType, textFileByteLimit } from '../domain/viewers';
import { admitted, encodePath, kindOf, previewContentType, previewPath } from './html-preview';
import {
  localReferences,
  mappedImports,
  PageLibraries,
  rewritten,
  type LibraryStore,
} from './page-libraries';

/** A file made ready for a phone (ADR 111): its bytes and those of what it is shown with. */
export interface PhoneFile {
  view: FileView;
  parts: RemoteFilePart[];
  bytes: Uint8Array;
}

/** A file of the same vault, by its path there; refuses one that is not there or not to be read. */
export type ReadBeside = (file: string) => Promise<Uint8Array>;

/** The file is too large to send. */
export class PhoneFileTooLarge extends Error {}
const tooLarge = () =>
  new PhoneFileTooLarge(
    t(
      'このファイルは大きすぎて、スマートフォンでは開けません。パソコンで開いてください。',
      'This file is too large to open on the phone. Open it on the computer.',
    ),
  );

const noteImageLimit = 60;
/** Files of its vault a page is looked through for, and brought with it. */
const pageFileLimit = 300;
/** How long a page's libraries are waited for; a phone gives up on a call after 30 seconds. */
const libraryWait = 15_000;
/** Characters of one file read for what it names. */
const readLimit = 2 * 1024 * 1024;

class Bundle {
  private pieces: Uint8Array[] = [];
  readonly parts: RemoteFilePart[] = [];
  size = 0;
  constructor(readonly view: FileView) {}
  /** Whether it was added; what no longer fits is left out. */
  add(part: Omit<RemoteFilePart, 'length'>, bytes: Uint8Array) {
    if (this.size + bytes.length > remoteFileBytes) return false;
    this.parts.push({ ...part, length: bytes.length });
    this.pieces.push(bytes);
    this.size += bytes.length;
    return true;
  }
  done(): PhoneFile {
    return {
      view: this.view,
      parts: this.parts,
      bytes: new Uint8Array(Buffer.concat(this.pieces)),
    };
  }
}

const decoded = (address: string) => {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
};

/** Where a note's image may be: beside the note, or from the vault's top folder. */
function imagePlaces(note: string, address: string) {
  const written = decoded(address.split(/[?#]/)[0]).replaceAll('\\', '/');
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(written)) return [];
  const places = [
    ...(written.startsWith('/') ? [] : [path.posix.join(path.posix.dirname(note), written)]),
    path.posix.normalize(written.replace(/^\/+/, '')),
  ];
  return [...new Set(places)].filter((place) => place !== '.' && !/^\.\.(\/|$)/.test(place));
}

/** The images a note shows, as it writes them: Markdown's, `![[…]]` and `<img src>`. */
export function noteImages(text: string) {
  const embeds = [...text.matchAll(/!\[\[([^\]\n|#]{1,1024})[^\]\n]{0,1024}\]\]/g)].map((found) =>
    found[1].trim(),
  );
  const tags = [...text.matchAll(/<img\s[^>]{0,4096}?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)].map(
    (found) => found[1] ?? found[2],
  );
  return [...new Set([...replyImages(text), ...embeds, ...tags])];
}

/** A quoted, bracketed or bare address with the ending of something a page shows or reads. */
const asset =
  /["'`(=,\s]([^"'`()<>\s=,][^"'`()<>\n,]{0,300}?\.(?:png|jpe?g|gif|webp|svg|avif|bmp|ico|woff2?|ttf|otf|mp3|wav|ogg|mp4|webm|json|geojson|csv|tsv|txt|md|xml|wasm))(?=[?#"'`)<>\s,])/gi;

function assetsIn(text: string) {
  return [...new Set([...text.slice(0, readLimit).matchAll(asset)].map((found) => found[1]))];
}

/** A page with the files of its vault it names, and the libraries it takes from a CDN. */
async function withPageFiles(
  bundle: Bundle,
  page: string,
  bytes: Uint8Array,
  read: ReadBeside,
  store: LibraryStore,
) {
  const source = new TextDecoder().decode(bytes);
  const queue: [string, string][] = [[page, source]];
  const seen = new Set([page]);
  const addresses: string[] = [];
  const scripts: string[] = [];
  for (let index = 0; index < queue.length; index++) {
    const [at, text] = queue[index];
    const kind = kindOf(at)!;
    addresses.push(...rewritten(text, 'x', kind === 'html').addresses);
    if (kind !== 'style') scripts.push(text);
    // A script imports from where it stands, and fetches from where its page does.
    const bases = kind === 'script' ? [at, page] : [at];
    for (const value of [...localReferences(text, kind), ...assetsIn(text)])
      for (const base of bases) {
        if (seen.size > pageFileLimit) break;
        let next: string | undefined;
        try {
          const url = new URL(value, `vault://vault/${encodePath(base)}`);
          if (url.protocol === 'vault:' && url.host === 'vault') next = previewPath(url.pathname);
        } catch {
          continue;
        }
        if (!next || seen.has(next) || !admitted(page, next)) continue;
        seen.add(next);
        const found = await read(next).catch(() => undefined);
        if (!found || !bundle.add({ name: next, type: previewContentType(next) }, found)) continue;
        if (kindOf(next) && found.length <= readLimit)
          queue.push([next, new TextDecoder().decode(found)]);
      }
  }
  const libraries = new PageLibraries(store);
  libraries.add([...addresses, ...mappedImports(source, scripts)]);
  for (const [name, library] of await libraries.all(libraryWait))
    bundle.add(
      { name, type: library.type, ...(library.address !== name && { at: library.address }) },
      library.bytes,
    );
}

/**
 * A file with everything a phone needs to show it. The phone reaches neither the vault nor
 * the web, so what a note or a page is shown with travels with it, found as the window's
 * preview finds it: by what the files' own words name, before any script runs.
 */
export async function phoneFile(
  file: string,
  view: FileView,
  read: ReadBeside,
  tools: {
    image(bytes: Uint8Array, name: string): RemoteImage | undefined;
    libraries: LibraryStore;
  },
): Promise<PhoneFile> {
  const bytes = await read(file);
  const bundle = new Bundle(view);
  if ((view === 'note' || view === 'text' || view === 'table') && bytes.length > textFileByteLimit)
    throw tooLarge();
  if (view === 'image') {
    // Drawn smaller where it can be: a photo needs no more than a phone's screen.
    const smaller = tools.image(bytes, file);
    const sent = smaller ? new Uint8Array(Buffer.from(smaller.data, 'base64')) : bytes;
    if (!bundle.add({ name: file, type: smaller?.type ?? imageMimeType(file) }, sent))
      throw tooLarge();
    return bundle.done();
  }
  if (!bundle.add({ name: file }, bytes)) throw tooLarge();
  if (view === 'note')
    for (const address of noteImages(new TextDecoder().decode(bytes)).slice(0, noteImageLimit)) {
      if (!imageMimeType(address.split(/[?#]/)[0])) continue;
      for (const place of imagePlaces(file, address)) {
        if (!admitted(file, place)) continue;
        const found = await read(place).catch(() => undefined);
        if (!found) continue;
        const image = tools.image(found, place);
        if (image)
          bundle.add(
            { name: address, type: image.type },
            new Uint8Array(Buffer.from(image.data, 'base64')),
          );
        else bundle.add({ name: address, type: imageMimeType(place) }, found);
        break;
      }
    }
  if (view === 'page') await withPageFiles(bundle, file, bytes, read, tools.libraries);
  return bundle.done();
}
