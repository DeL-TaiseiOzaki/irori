import { useEffect, useState, type RefObject } from 'react';
import type { ShownFile } from '../../domain/path-links';
import { useRemoteHosts } from '../RemoteHosts';
import type { PathLinkTarget } from '../path-links';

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
export function useShown(link: PathLinkTarget, near: boolean, read: boolean) {
  const [shown, setShown] = useState<ShownFile>();
  const [again, setAgain] = useState(0);
  const { hosts } = useRemoteHosts();
  const connected =
    shown?.state === 'waiting' &&
    hosts?.find((item) => item.id === shown.hostId)?.state === 'connected';
  useEffect(() => {
    if (connected) setAgain((count) => count + 1);
  }, [connected]);
  const { path } = link.written;
  useEffect(() => {
    if (!near) return;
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
