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
