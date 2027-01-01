import { _electron as electron } from '@playwright/test';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// The actual reference dialog with a narrow host fixture: selecting/previewing
// cannot save, attach or execute. Answers held back by the fixture exercise races.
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
import '@astryxdesign/core/astryx.css';
import './src/app/astryx-tokens.css';
import './src/app/tokens.css';
const fixture = window.referenceFixture = { reads: [], attached: [], pending: undefined, pendingSearch: undefined, open: undefined, doc: undefined };
const note = (scopeId, path, text) => ({ scopeId, path, text, hash: 'fixture' });
window.irori = {
  read: async (scopeId, path) => {
    fixture.reads.push({scopeId,path});
    const text = '# Heading of ' + path + '\\nCurrent local text.\\n<img src="https://example.invalid/external.png" onerror="window.referenceExecuted=true">';
    if (path === 'slow.md') return new Promise(resolve => fixture.pending = () => resolve(note(scopeId,path,text)));
    return note(scopeId,path,text);
  },
  search: async (scopeId, query) => {
    const paths = query === 'pending'
      ? await new Promise(resolve => fixture.pendingSearch = () => resolve(['obsolete.md']))
      : ['same.md','same.md','slow.md','fast.md','contents/cloud.md'];
    return {scopeId,query,scannedFiles:5,skippedFiles:0,incomplete:false,
      hits: paths.map(path => ({path,line:1,preview:'match'}))};
  },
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
    loader: { '.woff2': 'dataurl' },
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
  const page = await firstWindow(app);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  type Fixture = {
    reads: { scopeId: string; path: string }[];
    pendingSearch?: () => void;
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
  const searchbox = dialog.getByRole('searchbox');
  const searchButton = dialog.getByRole('button', { name: /^Search$|^検索$/ });
  const addReference = dialog.getByRole('button', { name: /^Add as reference$|^参照に追加$/ });
  const preview = page.getByRole('region', {
    name: /Reference note preview|参照ノートのプレビュー/,
  });
  await expect(dialog).toBeVisible();
  await expect(searchbox).toBeFocused();
  await expect(preview).toContainText('Unsaved heading');
  await expect(preview).toContainText('Unwritten changes');
  assert.deepEqual(await fixture(), { reads: [], attached: [] });
  // Closing a preview never attaches it. Reopening retains the source's own scope.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() =>
    (window as unknown as { referenceFixture: Fixture }).referenceFixture.open(),
  );
  // Resolve the first search last and keep the newer results on screen.
  await searchbox.fill('pending');
  await searchbox.press('Enter');
  await page.waitForFunction(
    () => !!(window as unknown as { referenceFixture: Fixture }).referenceFixture.pendingSearch,
  );
  await searchbox.fill('local');
  await searchbox.press('Enter');
  const candidates = dialog.getByRole('group', { name: /Reference candidates|参照の候補/ });
  await expect(preview).toContainText('Heading of same.md');
  await page.evaluate(() =>
    (window as unknown as { referenceFixture: Fixture }).referenceFixture.pendingSearch!(),
  );
  // Pointing at another candidate is drawn after anything the late answer would have drawn.
  await candidates.getByRole('button', { name: 'fast.md', exact: true }).focus();
  await expect(preview).toContainText('Heading of fast.md');
  await expect(candidates.getByRole('button', { name: 'obsolete.md', exact: true })).toHaveCount(0);
  // The open note, and each local note found once.
  await expect(candidates.getByRole('button')).toHaveCount(4);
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
  await expect(preview).toContainText('Heading of fast.md');
  await page.evaluate(() =>
    (window as unknown as { referenceFixture: Fixture }).referenceFixture.pending!(),
  );
  // Emptying the search is drawn after anything the late read would have drawn.
  await searchbox.fill('');
  await expect(searchButton).toBeDisabled();
  await expect(preview).toContainText('Heading of fast.md');
  assert.deepEqual((await fixture()).attached, []);
  await candidates.getByRole('button', { name: 'same.md', exact: true }).focus();
  await expect(preview).toContainText('Heading of same.md');
  assert.equal(
    (await fixture()).reads.filter(
      (read) => read.scopeId === 'local-vault' && read.path === 'same.md',
    ).length,
    1,
    'revisiting a cached reference does not read it again',
  );
  await addReference.click();
  await expect(dialog).toHaveCount(0);
  assert.deepEqual((await fixture()).attached, [{ scopeId: 'local-vault', path: 'same.md' }]);
  // An identically named open note in a different vault is a separate reference.
  await page.evaluate(() =>
    (window as unknown as { referenceFixture: Fixture }).referenceFixture.open(),
  );
  await expect(preview).toContainText('Unsaved heading');
  await addReference.click();
  assert.deepEqual((await fixture()).attached, [
    { scopeId: 'local-vault', path: 'same.md' },
    { scopeId: 'other-vault', path: 'same.md' },
  ]);
  await page.evaluate(() =>
    (window as unknown as { referenceFixture: Fixture }).referenceFixture.open(),
  );
  await expect(addReference).toBeDisabled();
  // An open file without a text preview is attached by its name.
  await page.keyboard.press('Escape');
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
  await addReference.click();
  await expect(dialog).toHaveCount(0);
  assert.deepEqual((await fixture()).attached.at(-1), {
    scopeId: 'drive-vault',
    path: 'contents/report.pdf',
  });
  assert.deepEqual(errors, []);
  console.log(
    'Reference picker: unsaved and cross-vault previews, inert content, stale reads, explicit attachment, duplicates and binary references passed.',
  );
} finally {
  if (app) await quit(app);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(temporary, { recursive: true, force: true });
}
