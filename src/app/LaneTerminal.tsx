import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * The foot of a lane, where its vault's terminal shows (ADR 089 D6). The terminal
 * renders once into `node`, which moves here; a lane moving or the focus changing
 * between lanes moves the node, so its shell never restarts. When the lane goes,
 * the node waits in `parking`, out of sight, with the shell still running.
 */
export function LaneTerminal({
  node,
  parking,
}: {
  node: HTMLElement;
  parking: RefObject<HTMLElement | null>;
}) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    slot.current?.appendChild(node);
    return () => {
      parking.current?.appendChild(node);
    };
  }, [node, parking]);
  return <div ref={slot} className="lane-terminal" />;
}
