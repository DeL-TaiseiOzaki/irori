import type { RunOutcome } from './types';
import { t } from './i18n';

/**
 * What a conversation's run, or a vault's agent, is doing: one set of states
 * for every place that shows one (the session board, irori mode, the rail, the
 * status bar, the irori agent's hand-offs, a routine's steps and a run's end).
 * What needs the person comes first, then what works, then what has ended: the
 * order for one mark that stands for several vaults (`mostPressing`).
 */
export const runStates = [
  'waiting',
  'failed',
  'paused',
  'running',
  'queued',
  'done',
  'stopped',
  'idle',
] as const;
export type RunState = (typeof runStates)[number];

/**
 * The same states in the order one vault shows them: the work in hand first, so an
 * old failure does not hide what the person has just asked for. The failure stands
 * beside it (`ownerStates`, ADR 069).
 */
export const vaultRunStates: readonly RunState[] = [
  'waiting',
  'running',
  'queued',
  'failed',
  'paused',
  'done',
  'stopped',
  'idle',
];

/**
 * A state in words; a queue, held or not, names how many instructions wait when there
 * are any. `queued` goes on by itself; `paused` waits for the person (`queueHeld`).
 */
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
    case 'paused':
      return queued > 0 ? t(`一時停止中 ${queued}`, `${queued} paused`) : t('一時停止中', 'Paused');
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

/** The state one mark shows for several, as a closed group of vaults on the rail does. */
export const mostPressing = (states: readonly RunState[]): RunState =>
  runStates.find((state) => states.includes(state)) ?? 'idle';
