import { useColorScheme } from 'react-native';

/*
 * The phone page's colours (src/remote-control/app.css), resolved from the
 * desktop's neutral theme, so the app and the page look alike.
 */

export interface Palette {
  dark: boolean;
  bg: string;
  panel: string;
  muted: string;
  hair: string;
  hair2: string;
  tx: string;
  tx2: string;
  solid: string;
  onSolid: string;
  soft: string;
  warn: string;
  warnLine: string;
  error: string;
  ok: string;
  pending: string;
}

export const light: Palette = {
  dark: false,
  bg: '#fbfbfa',
  panel: '#ffffff',
  muted: '#f1f1f1',
  hair: '#00000014',
  hair2: '#d4d4d4',
  tx: '#000000',
  tx2: '#474747',
  solid: '#1b1b1b',
  onSolid: '#ffffff',
  soft: '#d4d4d4',
  warn: '#fae19e',
  warnLine: '#e3c36c',
  error: '#c9303a',
  ok: '#00490b',
  pending: '#622700',
};

export const dark: Palette = {
  dark: true,
  bg: '#121417',
  panel: '#171a1e',
  muted: '#1b1b1b',
  hair: '#ffffff1a',
  hair2: '#525252',
  tx: '#ffffff',
  tx2: '#9e9e9e',
  solid: '#f1f1f1',
  onSolid: '#111111',
  soft: '#474747',
  warn: '#e2b6233d',
  warnLine: '#c29900',
  error: '#ff705d',
  ok: '#90ca90',
  pending: '#ff9e55',
};

export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

export const mono = 'monospace';
