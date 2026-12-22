import type { RunOutcome } from './types';
import { t } from './i18n';

/**
 * What a conversation's run, or a vault's agent, is doing: one set of states
 * for every place that shows one (the session board, irori mode, the rail, the
 * status bar, the irori agent's hand-offs, a routine's steps and a run's end),
 * most pressing first. A vault takes its most pressing conversation's (ADR 069).
 */
export const runStates = [
  'waiting',
  'failed',
  'running',
  'queued',
  'done',
  'stopped',
  'idle',
] as const;
export type RunState = (typeof runStates)[number];

/** A state in words; a queue names how many instructions wait when there are any. */
export function runStateWords(state: RunState, queued = 0) {
  switch (state) {
    case 'waiting':
      return t('要対応', 'Needs you');
    case 'failed':
      return t('失敗', 'Failed');
    case 'running':
      return t('実行中', 'Running');
    case 'queued':
      return queued > 0 ? t(`送信待ち ${queued}`, `${queued} pending`) : t('送信待ち', 'Pending');
    case 'done':
      return t('完了', 'Done');
    case 'stopped':
      return t('中断', 'Stopped');
    case 'idle':
      return t('待機', 'Idle');
  }
}

/** The state a run's end leaves. */
export const outcomeState = (outcome: RunOutcome): RunState =>
  outcome === 'completed' ? 'done' : outcome === 'cancelled' ? 'stopped' : 'failed';

/** Whether `a` asks more of the person than `b`. */
export const morePressing = (a: RunState, b: RunState) =>
  runStates.indexOf(a) < runStates.indexOf(b);

/** The state one mark shows for several, as a closed group of vaults on the rail does. */
export function mostPressing(states: Iterable<RunState>): RunState {
  let most: RunState = 'idle';
  for (const state of states) if (morePressing(state, most)) most = state;
  return most;
}
