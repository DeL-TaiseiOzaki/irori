import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../domain/i18n';
import { baseName } from '../../domain/paths';
import type { PathTarget } from '../../domain/path-links';
import { imageMimeType } from '../../domain/viewers';
import type { PathLinkTarget } from '../path-links';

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

/** Whether an element has come near the part of the log on show. */
function useNear(place: React.RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near || !place.current) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((entry) => entry.isIntersecting) && setNear(true),
      { rootMargin: '800px 0px' },
    );
    observer.observe(place.current);
    return () => observer.disconnect();
  }, [near]);
  return near;
}

/**
 * An image file a reply shows, `![…](figures/loss.png)`: read through the host
 * from the folders a path in a reply may name, once the reply comes into view,
 * and opened on the stage when pressed. One that is not there, that several
 * files may be, or whose vault is on an SSH host stays the link `children` is:
 * a reply on show never starts a login or guesses.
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
  const [shown, setShown] = useState<{ url: string; target: PathTarget }>();
  const [failed, setFailed] = useState(false);
  const { path } = link.written;
  const type = imageMimeType(path);
  useEffect(() => {
    if (!near || !type || link.far) return;
    let live = true;
    void (async () => {
      const found = await link.find();
      if (found.length !== 1) throw Error('No one file');
      const bytes = await host.viewerBytes(found[0].scopeId, found[0].path);
      if (bytes.length > shownLimit) throw Error('Too large');
      const url = await dataUrl(bytes, type);
      if (live) setShown({ url, target: found[0] });
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [near, path, type, link.far]);
  if (!type || link.far || failed) return children;
  const caption = alt && alt !== path && alt !== baseName(path) ? alt : '';
  const image = shown && (
    <img src={shown.url} alt={alt || baseName(path)} onError={() => setFailed(true)} />
  );
  return (
    <span className="reply-image" ref={place} aria-busy={!shown || undefined}>
      {!image ? (
        <span className="reply-image-wait">{caption || baseName(path)}</span>
      ) : plain ? (
        image
      ) : (
        <button
          type="button"
          title={t(`${shown.target.path} を開く`, `Open ${shown.target.path}`)}
          onClick={() => link.open(shown.target)}
        >
          {image}
        </button>
      )}
      {image && caption && <span className="reply-image-caption">{caption}</span>}
    </span>
  );
}
