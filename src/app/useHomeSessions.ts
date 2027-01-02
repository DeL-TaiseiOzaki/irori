import { useEffect, useRef, useState } from 'react';
import type { HostEvent } from '../domain/types';
import type { HomeSessions } from '../domain/home';
import { sameStructure } from '../domain/structural';
import { errorText } from './ErrorMessage';
import { hostEvents } from './host-events';

const host = window.irori;

/** How soon the list is read again after an event, or not at all: it changes little in a run. */
function readAfter(event: HostEvent): number | undefined {
  switch (event.type) {
    case 'agent': {
      const { role, type, resolved } = event.event;
      return role === 'user' ||
        type === 'done' ||
        type === 'permission' ||
        type === 'question' ||
        resolved
        ? 250
        : undefined;
    }
    case 'subSessions':
    case 'routine':
    case 'hosts':
    case 'vaults':
      return 250;
    // A Sandbox is used or goes: its days change with it.
    case 'files':
      return 2000;
  }
}

/**
 * Every session of every workspace (ADR 113 decision 4), read again as runs begin, wait
 * and end. One read goes at a time, so a slow one is not begun anew by each event.
 */
export function useHomeSessions() {
  const [result, setResult] = useState<{ data?: HomeSessions; error?: string }>({});
  const again = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    let live = true;
    let reading: Promise<void> | undefined;
    let following: Promise<void> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (): Promise<void> => {
      clearTimeout(timer);
      timer = undefined;
      // What changed while a read was on its way may not be in it: one more follows, for all
      // that asked meanwhile.
      if (reading)
        return (following ??= reading.then(() => {
          following = undefined;
          return live ? read() : undefined;
        }));
      reading = host
        .homeSessions()
        .then(
          (data) => {
            if (live)
              setResult((last) =>
                !last.error && sameStructure(last.data, data) ? last : { data },
              );
          },
          (error) => {
            if (live) setResult((last) => ({ data: last.data, error: errorText(error) }));
          },
        )
        .finally(() => {
          reading = undefined;
        });
      return reading;
    };
    again.current = read;
    void read();
    const stop = hostEvents.onEvent((event) => {
      const delay = readAfter(event);
      if (delay !== undefined) timer ??= setTimeout(() => void read(), delay);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      stop();
    };
  }, []);
  return { ...result, refresh: () => again.current() };
}
