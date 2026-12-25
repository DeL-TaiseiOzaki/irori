import { useEffect, useState, type RefObject } from 'react';
import type { ShownFile } from '../../domain/path-links';
import { useRemoteHosts } from '../RemoteHosts';
import type { PathLinkTarget } from '../path-links';

/** A picture larger than this opens on the stage rather than in the conversation. */
const shownLimit = 20 * 1024 * 1024;

export const dataUrl = (bytes: Uint8Array, type: string) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  });

/** A found file's bytes as a picture to draw; null when it cannot be one here. */
export function usePictureUrl(shown: ShownFile | undefined, type: string | undefined) {
  const [url, setUrl] = useState<string | null>();
  const bytes = shown?.state === 'found' ? shown.bytes : undefined;
  useEffect(() => {
    if (!bytes || !type) return;
    if (bytes.length > shownLimit) return setUrl(null);
    let live = true;
    void dataUrl(bytes, type).then(
      (next) => live && setUrl(next),
      () => live && setUrl(null),
    );
    return () => {
      live = false;
    };
  }, [bytes, type]);
  return url;
}

/** Whether an element has come near the part of the log on show. */
export function useNear(place: RefObject<HTMLElement | null>) {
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
 * The file a picture or page of a reply means, looked for once it comes near the view and
 * again once the SSH host it waits for is connected. Nothing here starts a login.
 */
export function useShown(link: PathLinkTarget | undefined, near: boolean, read: boolean) {
  const [shown, setShown] = useState<ShownFile>();
  const [again, setAgain] = useState(0);
  const { hosts } = useRemoteHosts();
  const connected =
    shown?.state === 'waiting' &&
    hosts?.find((item) => item.id === shown.hostId)?.state === 'connected';
  useEffect(() => {
    if (connected) setAgain((count) => count + 1);
  }, [connected]);
  const path = link?.written.path;
  useEffect(() => {
    if (!near || !link) return;
    let live = true;
    link.shown(read).then(
      (found) => live && setShown(found),
      () => live && setShown({ state: 'none' }),
    );
    return () => {
      live = false;
    };
  }, [near, path, read, again]);
  return shown;
}
