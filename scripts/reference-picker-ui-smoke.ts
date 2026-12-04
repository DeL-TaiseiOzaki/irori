import { _electron as electron, expect } from '@playwright/test';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';

// The actual reference dialog with a narrow host fixture: selecting/previewing
// cannot save, attach or execute. Delayed and mismatched reads exercise races.
const temporary = await mkdtemp(path.join(tmpdir(), 'irori-reference-ui-'));
const server = createServer(async (request, response) => {
  const file =
    request.url === '/'
      ? 'index.html'
      : request.url === '/fixture.css'
        ? 'fixture.css'
        : 'fixture.js';
  response.setHeader(
    'Content-Type',
    file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html',
  );
  response.end(await readFile(path.join(temporary, file)));
});
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
try {
  await build({
    stdin: {
      contents: `import { createRoot } from 'react-dom/client';
import { useState } from 'react';
const fixture = window.referenceFixture = { reads: [], attached: [], pending: undefined, open: undefined, doc: undefined };
const note = (scopeId, path, text) => ({ scopeId, path, text, hash: 'fixture' });
window.irori = {
  read: async (scopeId, path) => {
    fixture.reads.push({scopeId,path});
    if (path === 'slow.md') return new Promise(resolve => fixture.pending = () => resolve(note(scopeId,path,'# Slow heading\\nOlder result')));
    if (path === 'mismatch.md') return note('wrong-vault', path, '# Wrong vault');
    return note(scopeId,path, '# Local heading\\nCurrent local text.\\n<img src="https://example.invalid/external.png" onerror="window.referenceExecuted=true">');
  },
  search: async (scopeId, query) => ({scopeId,query,scannedFiles:5,skippedFiles:0,incomplete:false,
    hits: ['same.md','same.md','slow.md','fast.md','mismatch.md','contents/cloud.md'].map(path => ({path,line:1,preview:'match'}))}),
};
const { ReferencePicker } = await import('./src/app/ReferencePicker');
function Fixture() {
  const [open,setOpen] = useState(true);
  const [sources,setSources] = useState([]);
  const [doc,setDoc] = useState(note('other-vault','same.md','# Unsaved heading\\nUnwritten changes'));
  fixture.open = () => setOpen(true);
  fixture.doc = value => setDoc(value);
  return <>{open && <ReferencePicker space={{scopeId:'local-vault', name:'Local', contents:['contents']}}
    doc={doc} sources={sources} onClose={() => setOpen(false)} onAttach={async source => {
      fixture.attached.push(source); setSources(all => [...all,source]);
    }}/>}</>;
}
createRoot(document.getElementById('app')).render(<Fixture/>);`,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    outfile: path.join(temporary, 'fixture.js'),
  });
  await writeFile(
    path.join(temporary, 'index.html'),
    '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><div id="app"></div><script type="module" src="/fixture.js"></script>',
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const harness = path.join(temporary, 'harness.cjs');
  await writeFile(
    harness,
    `const {app,BrowserWindow} = require('electron');
app.whenReady().then(() => { const window = new BrowserWindow({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}}); window.loadURL('http://127.0.0.1:${address.port}/'); });
app.on('window-all-closed',()=>app.quit());`,
  );
  const env = { ...process.env } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), harness],
    env,
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  type Fixture = {
    reads: { scopeId: string; path: string }[];
    attached: { scopeId: string; path: string }[];
    pending?: () => void;
    open: () => void;
    doc: (value: unknown) => void;
  };
  const fixture = async () =>
    page.evaluate(() => {
      const f = (window as unknown as { referenceFixture: Fixture }).referenceFixture;
      return { reads: f.reads, attached: f.attached };
    });
  const dialog = page.getByRole('dialog');
  const preview = page.getByRole('region', {
    name: /Reference note preview|参照ノートのプレビュー/,
  });
  await expect(dialog).toBeVisible();
  await expect(preview).toContainText('Unsaved heading');
  await expect(preview).toContainText('Unwritten changes');
  assert.deepEqual(await fixture(), { reads: [], attached: [] });
  // Closing a preview never attaches it. Reopening retains the source's own scope.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() =>
    (window as unknown as { referenceFixture: Fixture }).referenceFixture.open(),
  );
  await dialog.getByRole('searchbox').fill('local');
  await dialog.getByRole('button', { name: /^Search$|^検索$/ }).click();
  const candidates = dialog.getByRole('group', { name: /Reference candidates|参照の候補/ });
  await expect(candidates.getByRole('button')).toHaveCount(5);
  await expect(preview).toContainText('Local heading');
  await expect(preview.locator('img,script,iframe')).toHaveCount(0);
  assert.equal(
    await page.evaluate(
      () => (window as unknown as { referenceExecuted?: boolean }).referenceExecuted,
    ),
    undefined,
  );
  assert.deepEqual((await fixture()).attached, []);
  // Focus and hover preview, while only the explicit footer action attaches.
  await candidates.getByRole('button', { name: 'slow.md', exact: true }).focus();
  await expect
    .poll(async () => (await fixture()).reads.some((r) => r.path === 'slow.md'))
    .toBe(true);
  await candidates.getByRole('button', { name: 'fast.md', exact: true }).hover();
  await expect(preview).toContainText('Local heading');
  await page.evaluate(() =>
    (window as unknown as { referenceFixture: Fixture }).referenceFixture.pending?.(),
  );
  await expect(preview).not.toContainText('Slow heading');
  await candidates.getByRole('button', { name: 'same.md', exact: true }).focus();
  await expect(preview).toContainText('Local heading');
  await dialog.getByRole('button', { name: /^Add as reference$|^参照に追加$/ }).click();
  await expect(dialog).toHaveCount(0);
  assert.deepEqual((await fixture()).attached, [{ scopeId: 'local-vault', path: 'same.md' }]);
  // An identically named open note in a different vault is a separate reference.
  await page.evaluate(() =>
    (window as unknown as { referenceFixture: Fixture }).referenceFixture.open(),
  );
  await expect(preview).toContainText('Unsaved heading');
  await dialog.getByRole('button', { name: /^Add as reference$|^参照に追加$/ }).click();
  assert.deepEqual((await fixture()).attached, [
    { scopeId: 'local-vault', path: 'same.md' },
    { scopeId: 'other-vault', path: 'same.md' },
  ]);
  await page.evaluate(() =>
    (window as unknown as { referenceFixture: Fixture }).referenceFixture.open(),
  );
  await expect(
    dialog.getByRole('button', { name: /^Add as reference$|^参照に追加$/ }),
  ).toBeDisabled();
  await dialog.getByRole('searchbox').fill('local');
  await dialog.getByRole('button', { name: /^Search$|^検索$/ }).click();
  await candidates.getByRole('button', { name: 'mismatch.md', exact: true }).focus();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: /^Add as reference$|^参照に追加$/ }),
  ).toBeDisabled();
  await page.keyboard.press('Escape');
  const readsBeforeBinary = (await fixture()).reads.length;
  await page.evaluate(() => {
    const f = (window as unknown as { referenceFixture: Fixture }).referenceFixture;
    f.doc({
      scopeId: 'drive-vault',
      path: 'contents/report.pdf',
      text: '',
      hash: 'binary',
      viewer: 'pdf',
      cloud: true,
    });
    f.open();
  });
  await expect(preview).toContainText('report.pdf');
  await dialog.getByRole('button', { name: /^Add as reference$|^参照に追加$/ }).click();
  assert.equal((await fixture()).reads.length, readsBeforeBinary);
  assert.deepEqual((await fixture()).attached.at(-1), {
    scopeId: 'drive-vault',
    path: 'contents/report.pdf',
  });
  assert.deepEqual(errors, []);
  console.log(
    'Reference picker: unsaved and cross-vault previews, inert content, stale reads, explicit attachment, duplicates and binary references passed.',
  );
} finally {
  await app?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(temporary, { recursive: true, force: true });
}
