import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HtmlPreviews } from '../src/host/html-preview';
import {
  libraryAddress,
  LibraryStore,
  localReferences,
  mappedImports,
  PageLibraries,
  rewritten,
} from '../src/host/page-libraries';

const scope = '00000000-0000-4000-8000-000000000001';
const token = 'f'.repeat(32);

/** A CDN stand-in that keeps what it was asked. */
function cdn(answers: Record<string, [string, string, number?]> = {}) {
  const asked: string[] = [];
  const inits: RequestInit[] = [];
  const store = new LibraryStore(async (address, init) => {
    asked.push(address);
    inits.push(init);
    const [type, body, status = 200] = answers[address] ?? ['text/javascript', '//' + address];
    return new Response(status === 200 ? body : null, {
      status,
      headers: status === 200 ? { 'content-type': type } : { location: body },
    });
  });
  return { store, asked, inits };
}

test('Only an address written whole on a library host is taken from a page (ADR 105)', () => {
  const found = (text: string, html = false) => rewritten(text, token, html).addresses;
  assert.deepEqual(found('<script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>', true), [
    'https://cdn.jsdelivr.net/npm/chart.js@4',
  ]);
  assert.deepEqual(found("import x from 'https://esm.sh/react@19';"), ['https://esm.sh/react@19']);
  assert.deepEqual(found('s.src = "//unpkg.com/d3@7/dist/d3.min.js"'), [
    'https://unpkg.com/d3@7/dist/d3.min.js',
  ]);
  assert.deepEqual(
    found(
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&amp;display=swap">',
      true,
    ),
    ['https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap'],
  );
  assert.deepEqual(found('@import url(https://cdnjs.cloudflare.com/a.css);'), [
    'https://cdnjs.cloudflare.com/a.css',
  ]);
  // `http` is asked over `https`; tailwind's script is its host alone.
  assert.deepEqual(found('<script src="http://cdn.tailwindcss.com"></script>', true), [
    'https://cdn.tailwindcss.com/',
  ]);
  for (const other of [
    '"https://example.com/x.js"',
    '"https://cdn.jsdelivr.net.example.com/x.js"',
    '"https://esm.sh.example.com/x"',
    '"https://cdn.jsdelivr.net@example.com/x.js"',
    '"https://user@cdn.jsdelivr.net/x.js"',
    '"https://cdn.jsdelivr.net:8443/x.js"',
    '"wss://cdn.jsdelivr.net/x"',
    '`https://cdn.jsdelivr.net/npm/${name}`',
    '// see esm.sh and //cdn.jsdelivr.net/npm for more',
    "'https://cdn.' + 'jsdelivr.net/npm/x'",
  ])
    assert.deepEqual(found(other), [], other);
});

test("A page's words and the links a person presses are left as written", () => {
  const page =
    '<p>Load <code>"https://unpkg.com/x"</code></p>' +
    '<a href="https://unpkg.com/y">y</a><!-- "https://unpkg.com/z" -->' +
    '<script src="https://unpkg.com/a.js"></script>';
  const { text, addresses } = rewritten(page, token, true);
  assert.deepEqual(addresses, ['https://unpkg.com/a.js']);
  assert.equal(
    text,
    page.replace('src="https://unpkg.com', `src="irori-preview://unpkg.com.${token}`),
  );
  assert.deepEqual(libraryAddress(new URL(`irori-preview://unpkg.com.${token}/a.js?x=1`)), {
    token,
    address: 'https://unpkg.com/a.js?x=1',
  });
  for (const other of [`irori-preview://${token}/a.js`, `irori-preview://example.com.${token}/a`])
    assert.equal(libraryAddress(new URL(other)), undefined);
});

test('A library is fetched without cookie or referrer, and only among the library hosts', async () => {
  const { store, asked, inits } = cdn({
    'https://unpkg.com/react': ['', '/react@19/index.js', 302],
    'https://unpkg.com/react@19/index.js': ['application/javascript', 'ok'],
    'https://unpkg.com/away': ['', 'https://example.com/steal.js', 302],
    'https://unpkg.com/plain': ['', 'http://example.com/', 302],
    'https://unpkg.com/page': ['text/html', '<p>not a library</p>'],
    'https://unpkg.com/picture': ['image/png', 'x'],
    'https://unpkg.com/loop': ['', 'https://unpkg.com/loop', 302],
  });
  const found = await store.get('https://unpkg.com/react');
  assert.equal(found?.address, 'https://unpkg.com/react@19/index.js');
  for (const refused of ['away', 'plain', 'page', 'picture', 'loop'])
    assert.equal(await store.get(`https://unpkg.com/${refused}`), undefined, refused);
  assert.ok(!asked.some((address) => !address.startsWith('https://unpkg.com/')), asked.join());
  for (const init of inits) {
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.body, undefined);
  }
});

test('Nothing a script computes is ever asked of a library host', async () => {
  const { store, asked } = cdn({
    'https://fonts.googleapis.com/css2?family=Noto': [
      'text/css',
      '@font-face{src:url(https://fonts.gstatic.com/s/a.woff2)}@font-face{src:url(https://fonts.gstatic.com/s/b.woff2)}',
    ],
    'https://fonts.gstatic.com/s/a.woff2': ['font/woff2', 'a'],
    'https://esm.sh/lib': ['application/javascript', 'export*from "/lib@1/lib.mjs"; import "bare"'],
    'https://esm.sh/lib@1/lib.mjs': ['application/javascript', 'export default 1'],
  });
  const libraries = new PageLibraries(store);
  libraries.add(['https://esm.sh/lib', 'https://fonts.googleapis.com/css2?family=Noto']);
  await libraries.serve('https://esm.sh/lib');
  await libraries.serve('https://fonts.googleapis.com/css2?family=Noto');
  // What a module imports is asked for with it; Google's font files only when the page asks.
  assert.deepEqual([...asked].sort(), [
    'https://esm.sh/lib',
    'https://esm.sh/lib@1/lib.mjs',
    'https://fonts.googleapis.com/css2?family=Noto',
  ]);
  assert.equal((await libraries.serve('https://esm.sh/lib?secret=1')) ?? 'none', 'none');
  assert.equal((await libraries.serve('https://esm.sh/secret')) ?? 'none', 'none');
  assert.equal((await libraries.serve('https://example.com/x')) ?? 'none', 'none');
  assert.equal(asked.length, 3);
  assert.ok(await libraries.serve('https://fonts.gstatic.com/s/a.woff2'));
  assert.equal(asked.length, 4);
});

test("A page's own files and import map name its libraries", () => {
  assert.deepEqual(
    localReferences(
      '<script type="module" src="./app.js?v=2"></script><link rel="stylesheet" href="/css/a.css">' +
        '<script src="https://unpkg.com/x.js"></script><img src="a.png">' +
        "<script>import('./late.mjs')</script><style>@import 'b.css';</style>",
      'html',
    ),
    ['./app.js?v=2', '/css/a.css', './late.mjs', 'b.css'],
  );
  assert.deepEqual(
    mappedImports(
      '<script type="importmap">{"imports":{"react":"https://esm.sh/react@19","react/":"https://esm.sh/react@19/"}}</script>',
      ["import 'react'; import { jsx } from 'react/jsx-runtime';"],
    ),
    ['https://esm.sh/react@19/jsx-runtime'],
  );
});

test('A preview serves the libraries its files name, and no other address', async () => {
  const { store, asked } = cdn({
    'https://unpkg.com/moved': ['', 'https://unpkg.com/moved@2/x.js', 302],
  });
  const previews = new HtmlPreviews(store);
  const page =
    '<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>' +
    '<script src="https://unpkg.com/moved"></script><script src="app.js"></script>' +
    "<script>fetch('secret.txt').then((r) => r.text()).then((s) => import('https://esm.sh/' + s))</script>";
  const files: Record<string, string> = {
    'app.js': "import('https://esm.sh/d3@7')",
    'secret.txt': 'the-secret',
    // A file the page does not load names nothing, even when its script asks for it.
    'other.js': "import('https://esm.sh/other')",
  };
  const read = async (_owner: number, _scope: string, file: string) => {
    if (!(file in files)) throw Error('ENOENT');
    return new TextEncoder().encode(files[file]);
  };
  const { address } = await previews.show(1, scope, 'index.html', page, 'slot', read);
  const own = new URL(address).hostname;
  const served = await (await previews.respond(address, read)).text();
  assert.match(served, new RegExp(`src="irori-preview://cdn.jsdelivr.net.${own}/npm/chart.js"`));
  const lib = (path: string) => previews.respond(`irori-preview://${path}`, read);
  const chart = await lib(`cdn.jsdelivr.net.${own}/npm/chart.js`);
  assert.equal(chart.status, 200);
  assert.equal(chart.headers.get('access-control-allow-origin'), '*');
  const moved = await lib(`unpkg.com.${own}/moved`);
  assert.equal(moved.status, 302);
  assert.equal(moved.headers.get('location'), `irori-preview://unpkg.com.${own}/moved@2/x.js`);
  assert.equal((await lib(`unpkg.com.${own}/moved@2/x.js`)).status, 200);
  assert.equal((await lib(`esm.sh.${own}/d3@7`)).status, 200);
  const app = await (await previews.respond(new URL('app.js', address).href, read)).text();
  assert.equal(app, `import('irori-preview://esm.sh.${own}/d3@7')`);
  await previews.respond(new URL('other.js', address).href, read);
  for (const refused of [
    `esm.sh.${own}/the-secret`,
    `esm.sh.${own}/other`,
    `cdn.jsdelivr.net.${own}/npm/chart.js?d=the-secret`,
    `cdn.jsdelivr.net.${own}/the-secret`,
    `esm.sh.${'0'.repeat(32)}/d3@7`,
  ])
    assert.equal((await lib(refused)).status, 404, refused);
  assert.ok(!asked.some((each) => /secret|other/.test(each)), asked.join());

  // A web link opens unasked only when the page's files have it whole.
  const linked = '<a href="https://example.com/a?b=1&amp;c=2">x</a>';
  await previews.show(1, scope, 'index.html', linked, 'slot', read);
  assert.ok(previews.wrote(1, 'slot', 'https://example.com/a?b=1&c=2'));
  for (const computed of ['https://example.com/a', 'https://example.com/a?b=1&c=2&d=secret'])
    assert.ok(!previews.wrote(1, 'slot', computed), computed);
  assert.ok(!previews.wrote(2, 'slot', 'https://example.com/a?b=1&c=2'));
});
