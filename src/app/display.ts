import type { KeyboardEvent } from 'react';
import { displayLocale, t } from '../domain/i18n';

/** An agent's state in words, from the one table (`runStateWords`); irori-mobile's checks read it here. */
export { runStateWords as aiStateWords } from '../domain/run-state';

/**
 * A count as it fits a badge: up to `max` as written, above it `max+`. A count
 * that is not a whole number of at least zero is shown as nothing.
 */
export function countLabel(count: number, max = 99) {
  if (!Number.isFinite(count) || count < 0) return '';
  const whole = Math.floor(count);
  return whole > max ? `${max}+` : String(whole);
}

/**
 * A time to the minute in irori's language, with its year only when that is not this
 * one; a broken time is a dash.
 */
export function shortWhen(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(displayLocale(), {
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * When something changed, in the fewest words a list needs: now, the time today,
 * yesterday, or the day, with its year once the same day of this year is near again.
 */
export function listWhen(iso: string, now = new Date()) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  if (Math.abs(now.getTime() - date.getTime()) < 60_000) return t('今', 'now');
  const dayOf = (value: Date) => value.toDateString();
  if (dayOf(date) === dayOf(now))
    return date.toLocaleTimeString(displayLocale(), { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayOf(date) === dayOf(yesterday)) return t('昨日', 'Yesterday');
  const days = Math.abs(now.getTime() - date.getTime()) / (24 * 60 * 60 * 1000);
  return date.toLocaleDateString(displayLocale(), {
    year: days < 330 ? undefined : 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
}

/** How long ago, in the fewest words: now, minutes, hours or days. A broken time is a dash. */
export function sinceWords(at: number, now = Date.now()) {
  if (!Number.isFinite(at) || at <= 0) return '—';
  const minutes = Math.floor(Math.max(0, now - at) / 60000);
  if (minutes < 1) return t('今', 'now');
  if (minutes < 60) return t(`${minutes}分`, `${minutes}m`);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t(`${hours}時間`, `${hours}h`);
  return t(`${Math.floor(hours / 24)}日`, `${Math.floor(hours / 24)}d`);
}

/** How long something has taken, to the second: `0:42`, `12:05`, `1:02:05`. */
export function takenWords(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`;
}

/** Sends on Enter; Shift+Enter breaks the line, and Enter that ends IME composition only confirms it. */
export const sendOnEnter =
  (send: () => void) => (event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229
    ) {
      event.preventDefault();
      send();
    }
  };
