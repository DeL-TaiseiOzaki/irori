import type { FileView } from '../domain/file-views';
import type { RemoteFilePart, RemoteFilePiece, RemoteInput } from '../domain/remote-control';

/**
 * What a client and the page that shows a file say to each other (ADR 111). The page,
 * website/remote/view/, stands in a frame of the phone's page and in the Android app's web
 * view; it reaches no network, so the client hands it the file as it arrived, a piece at a time.
 */
export type ToFileView =
  | {
      irori: 'view-open';
      view: FileView;
      path: string;
      parts: RemoteFilePart[];
      total: number;
      language: 'ja' | 'en';
    }
  /** The next piece, in order; base64. */
  | { irori: 'view-piece'; data: string };

export type FromFileView =
  /** It can be told what to show. */
  | { irori: 'view-ready' }
  /**
   * The person pressed a web address. What a page shown says is its own word, so the client
   * shows the address and has the person open it.
   */
  | { irori: 'view-link'; url: string };

/** Where the page stands, from the address of the phone's page. */
export const fileViewPath = 'view/';

/** A web address a shown file may ask to open; undefined for anything else. */
export function viewedLink(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4096) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Which file of which conversation. */
export type FileAsked = Omit<RemoteInput<'file'>, 'next'>;

/**
 * Asks for a file piece by piece and hands each to the page that shows it. `progress` hears how
 * much has come, from 0 to 1; it stops where `live` says the person has left.
 */
export async function sendFile(
  call: (input: RemoteInput<'file'>) => Promise<RemoteFilePiece>,
  asked: FileAsked,
  language: 'ja' | 'en',
  tell: (message: ToFileView) => void,
  progress: (part: number) => void,
  live: () => boolean,
): Promise<void> {
  let next: RemoteInput<'file'>['next'];
  for (;;) {
    const piece = await call({ ...asked, ...(next && { next }) });
    if (!live()) return;
    // Another place than the one asked for: the bytes would not fit, nor the asking end.
    if (piece.offset !== (next?.offset ?? 0)) throw Error('The file came out of order.');
    if (!next)
      tell({
        irori: 'view-open',
        view: piece.view,
        path: asked.file.path,
        parts: piece.parts,
        total: piece.total,
        language,
      });
    if (piece.data) tell({ irori: 'view-piece', data: piece.data });
    const padding = piece.data.endsWith('==') ? 2 : piece.data.endsWith('=') ? 1 : 0;
    const offset = piece.offset + (piece.data.length / 4) * 3 - padding;
    progress(piece.total ? offset / piece.total : 1);
    if (offset >= piece.total) return;
    // Nothing came, though more was said to: asking again would never end.
    if (!piece.data) throw Error('The file ended early.');
    next = { id: piece.id, offset };
  }
}
