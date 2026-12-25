import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../domain/i18n';
import { baseName } from '../../domain/paths';
import { imageMimeType } from '../../domain/viewers';
import type { PathLinkTarget } from '../path-links';
import { useNear, useShown } from './use-shown';

const host = window.irori;

/** A larger picture opens on the stage rather than in the conversation. */
const shownLimit = 20 * 1024 * 1024;

const dataUrl = (bytes: Uint8Array, type: string) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  });

/**
 * A picture file a reply shows, `![…](figures/loss.png)` or a link to one standing alone:
 * read through the host from the folders a path in a reply may name, once the reply comes
 * into view, and opened on the stage when pressed. One of an SSH host that is not connected
 * is a quiet frame that is drawn once it is, or on a press; one that is not there, or that
 * several files may be, stays the link `children` is.
 */
export function ReplyImage({
  link,
  alt,
  plain,
  children,
}: {
  link: PathLinkTarget;
  alt: string;
  /** Inside a link, the picture is that link's and opens nothing itself. */
  plain: boolean;
  children: ReactNode;
}) {
  const place = useRef<HTMLSpanElement>(null);
  const near = useNear(place);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const { path } = link.written;
  const type = imageMimeType(path);
  const found = useShown(link, near && !!type, true);
  const bytes = found?.state === 'found' ? found.bytes : undefined;
  useEffect(() => {
    if (!bytes || !type) return;
    if (bytes.length > shownLimit) return setFailed(true);
    let live = true;
    void dataUrl(bytes, type).then(
      (next) => live && setUrl(next),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [bytes, type]);
  if (!type || failed || found?.state === 'none') return children;
  const caption = alt && alt !== path && alt !== baseName(path) ? alt : '';
  const image = url && found?.state === 'found' && (
    <img src={url} alt={alt || baseName(path)} onError={() => setFailed(true)} />
  );
  const wait = <span className="reply-image-wait">{caption || baseName(path)}</span>;
  return (
    <span className="reply-image" ref={place} aria-busy={!image || undefined}>
      {found?.state === 'waiting' && !plain ? (
        <button
          type="button"
          title={t(`${path}（接続して表示）`, `${path} (connect to show)`)}
          onClick={() => void host.connectRemoteHost(found.hostId).catch(() => {})}
        >
          {wait}
        </button>
      ) : !image ? (
        wait
      ) : plain || found?.state !== 'found' ? (
        image
      ) : (
        <button
          type="button"
          title={t(`${found.path} を開く`, `Open ${found.path}`)}
          onClick={() => link.open({ scopeId: found.scopeId, path: found.path })}
        >
          {image}
        </button>
      )}
      {image && caption && <span className="reply-image-caption">{caption}</span>}
    </span>
  );
}
