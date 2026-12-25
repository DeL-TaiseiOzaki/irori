import { useEffect, useState, type RefObject } from 'react';
import type { ShownFile } from '../../domain/path-links';
import { useRemoteHosts } from '../RemoteHosts';
import type { PathLinkTarget } from '../path-links';

/** How many pictures are read at once, and how much the window holds of those on show. */
const readAtOnce = 4;
const heldLimit = 512 * 1024 * 1024;
let held = 0;
let reading = 0;
const waiting: (() => void)[] = [];

export const dataUrl = (bytes: Uint8Array, type: string) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  });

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

/** A picture's file as the address to draw it at; null when it cannot be one here. */
async function readPicture(link: PathLinkTarget, type: string, live: () => boolean) {
  if (reading >= readAtOnce) await new Promise<void>((resolve) => waiting.push(resolve));
  else reading++;
  try {
    if (!live()) return undefined;
    const file = await link.shown(true);
    if (file.state !== 'found') return { file };
    const { bytes, ...found } = file;
    if (!bytes || held + bytes.length > heldLimit) return { file: found, url: null };
    held += bytes.length;
    const url = await dataUrl(bytes, type).catch(() => null);
    return { file: found, url, size: bytes.length };
  } finally {
    const next = waiting.shift();
    if (next) next();
    else reading--;
  }
}

/**
 * The file a picture or page of a reply means, looked for once it comes near the view and
 * again once the SSH host it waits for is connected. Nothing here starts a login. With a
 * `picture`'s type the file is read, and `url` draws it; null when it cannot be drawn here.
 */
export function useShown(link: PathLinkTarget | undefined, near: boolean, picture?: string) {
  const [shown, setShown] = useState<{ file: ShownFile; url?: string | null }>();
  const [again, setAgain] = useState(0);
  const { hosts } = useRemoteHosts();
  const file = shown?.file;
  const connected =
    file?.state === 'waiting' &&
    hosts?.find((item) => item.id === file.hostId)?.state === 'connected';
  useEffect(() => {
    if (connected) setAgain((count) => count + 1);
  }, [connected]);
  const path = link?.written.path;
  useEffect(() => {
    if (!near || !link) return;
    let live = true;
    let size = 0;
    const found = picture
      ? readPicture(link, picture, () => live)
      : link.shown(false).then((file) => ({ file }));
    found.then(
      (next) => {
        size = (next && 'size' in next && next.size) || 0;
        if (live) setShown(next);
        else held -= size;
      },
      () => live && setShown({ file: { state: 'none' } }),
    );
    return () => {
      // What came is counted only while it is on show.
      if (live && size) held -= size;
      live = false;
    };
  }, [near, path, picture, again]);
  return { found: file, url: shown?.url };
}
