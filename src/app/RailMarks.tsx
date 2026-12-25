import type { ReactNode } from 'react';
import { runStateWords, type RunState } from '../domain/run-state';

/** An agent's states as marks on its tile: an arc while it works, a dot for what needs the person. */
export function Marks({ states, children }: { states: RunState[]; children: ReactNode }) {
  const dot = states.find((state) => ['waiting', 'failed', 'paused'].includes(state));
  return (
    <>
      {states.includes('running') && (
        <span className="rail-ring" aria-hidden="true">
          <span />
        </span>
      )}
      {children}
      {dot && <span className={`rail-dot ${dot}`} aria-hidden="true" />}
    </>
  );
}
/** The same states in the words of the tile's label. */
export const StateLabels = ({ states }: { states: RunState[] }) =>
  states.map((state) => (
    <span key={state} className={`rail-label-state ${state}`}>
      <i />
      {runStateWords(state)}
    </span>
  ));
