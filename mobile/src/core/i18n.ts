/** The app speaks the language of the desktop it controls once it has said hello. */
export type Language = 'ja' | 'en';

let current: Language = 'en';

export function deviceLanguage(): Language {
  const locale = Intl.DateTimeFormat().resolvedOptions().locale ?? '';
  return locale.toLowerCase().startsWith('ja') ? 'ja' : 'en';
}

export function setLanguage(language: Language) {
  current = language;
}

export function language(): Language {
  return current;
}

export const L = (ja: string, en: string) => (current === 'ja' ? ja : en);

/** How long ago, as the window's lists say it. */
export function when(iso: string, now = Date.now()) {
  const minutes = Math.round((now - Date.parse(iso)) / 60000);
  if (minutes < 1) return L('たった今', 'just now');
  if (minutes < 60) return L(`${minutes} 分前`, `${minutes} min ago`);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return L(`${hours} 時間前`, `${hours} h ago`);
  return new Date(iso).toLocaleDateString(current);
}
