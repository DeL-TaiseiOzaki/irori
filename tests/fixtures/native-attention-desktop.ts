import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { expect } from './smoke';

/** Electron without Playwright's default focus/visibility emulation, for actual attention checks. */
export async function nativeAttentionDesktop(base: string, env: Record<string, string>) {
  const entry = path.join(base, 'native-attention.cjs');
  await writeFile(
    entry,
    `const { app, BrowserWindow, ipcMain } = require('electron');
app.whenReady().then(async () => {
  const main = new BrowserWindow({ x: 0, y: 0, width: 640, height: 480,
    webPreferences: { nodeIntegration: true, contextIsolation: false } });
  const other = new BrowserWindow({ x: 680, y: 0, width: 320, height: 300, show: false });
  ipcMain.handle('attention-window', (_event, action) => {
    if (action === 'focus') { other.hide(); main.show(); main.focus(); }
    if (action === 'background') { other.show(); main.blur(); other.focus(); }
    if (action === 'hide') main.hide();
  });
  await main.loadURL('about:blank#attention');
  await other.loadURL('about:blank#other');
});
app.on('window-all-closed', () => app.quit());`,
  );
  const child = spawn(
    createRequire(import.meta.url)('electron') as string,
    ['--no-sandbox', '--remote-debugging-port=0', entry],
    { env, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const exited = once(child, 'exit');
  const stop = async () => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.kill('SIGTERM');
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const endpoint = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error(`Electron did not start: ${log}`)), 15000);
      let log = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (text: string) => {
        log = (log + text).slice(-16000);
        const match = /DevTools listening on (ws:\/\/\S+)/.exec(log);
        if (match) {
          clearTimeout(timeout);
          resolve(match[1]);
        }
      });
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      void exited.then(() => {
        clearTimeout(timeout);
        reject(Error(`Electron exited before its debugger was ready: ${log}`));
      });
    });
    const browser = await chromium.connectOverCDP(endpoint, { noDefaults: true });
    const context = browser.contexts()[0];
    await expect
      .poll(() => context.pages().some((page) => page.url().endsWith('#attention')))
      .toBe(true);
    const shown = context.pages().find((page) => page.url().endsWith('#attention'))!;
    return {
      page: shown,
      window: (action: 'focus' | 'background' | 'hide') =>
        shown.evaluate(
          (action) =>
            (
              window as unknown as {
                require: (name: string) => {
                  ipcRenderer: { invoke: (channel: string, action: string) => Promise<void> };
                };
              }
            )
              .require('electron')
              .ipcRenderer.invoke('attention-window', action),
          action,
        ),
      close: async () => {
        try {
          await browser.close();
        } finally {
          await stop();
        }
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
