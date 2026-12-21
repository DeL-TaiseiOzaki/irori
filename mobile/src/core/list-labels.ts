/** Conversation list labels shared by the Android app and the phone web page. */
type Translate = (ja: string, en: string) => string;

export function pendingLabel(count: number, translate: Translate) {
  return count ? translate(`送信待ち ${count}`, `${count} pending`) : '';
}

/** Match the desktop's sinceWords, including the boundaries between units. */
export function elapsedLabel(iso: string, translate: Translate, now = Date.now()) {
  const at = Date.parse(iso);
  if (!Number.isFinite(at) || at <= 0) return '—';
  const minutes = Math.floor(Math.max(0, now - at) / 60000);
  if (minutes < 1) return translate('今', 'now');
  if (minutes < 60) return translate(`${minutes}分`, `${minutes}m`);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return translate(`${hours}時間`, `${hours}h`);
  const days = Math.floor(hours / 24);
  return translate(`${days}日`, `${days}d`);
}

const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined;

export function tileInitial(name: string): string {
  const text = name.trim();
  return segmenter?.segment(text)[Symbol.iterator]().next().value?.segment ?? [...text][0] ?? '';
}
