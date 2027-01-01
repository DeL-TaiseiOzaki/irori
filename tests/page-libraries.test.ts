import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HtmlPreviews, withPageScript } from '../src/host/html-preview';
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
      '@font-face{src:url(https://fonts.gstatic.com/s/a.woff2);unicode-range:U+3040-309F,U+4E??}' +
        '@font-face{src:url(https://fonts.gstatic.com/s/b.woff2);unicode-range:U+0400-04FF}' +
        '@font-face{src:url(https://fonts.gstatic.com/s/c.woff2)}',
    ],
    'https://fonts.gstatic.com/s/a.woff2': ['font/woff2', 'a'],
    'https://esm.sh/lib': ['application/javascript', 'export*from "/lib@1/lib.mjs"; import "bare"'],
    'https://esm.sh/lib@1/lib.mjs': ['application/javascript', 'export default 1'],
  });
  const libraries = new PageLibraries(store);
  libraries.add(['https://esm.sh/lib', 'https://fonts.googleapis.com/css2?family=Noto']);
  await libraries.serve('https://esm.sh/lib');
  await libraries.serve('https://fonts.googleapis.com/css2?family=Noto');
  // What a module imports is asked for with it. The parts of Google's font wait for the frame
  // to draw a character of theirs.
  assert.deepEqual([...asked].sort(), [
    'https://esm.sh/lib',
    'https://esm.sh/lib@1/lib.mjs',
    'https://fonts.googleapis.com/css2?family=Noto',
  ]);
  assert.equal((await libraries.serve('https://esm.sh/lib?secret=1')) ?? 'none', 'none');
  assert.equal((await libraries.serve('https://esm.sh/secret')) ?? 'none', 'none');
  assert.equal((await libraries.serve('https://example.com/x')) ?? 'none', 'none');
  // Only a part the style sheet names, and no other address of that host.
  assert.equal(
    (await libraries.serve('https://fonts.gstatic.com/s/secret.woff2')) ?? 'none',
    'none',
  );
  assert.equal(asked.length, 3);
  assert.ok(await libraries.serve('https://fonts.gstatic.com/s/a.woff2'));
  assert.ok(await libraries.serve('https://fonts.gstatic.com/s/a.woff2'));
  assert.deepEqual(asked.slice(3), ['https://fonts.gstatic.com/s/a.woff2']);
});

test('A font from another host comes whole, in the newest format it has', async () => {
  const { store, asked } = cdn({
    'https://cdn.jsdelivr.net/npm/font@1/index.css': [
      'text/css',
      '@font-face{src:url(./a.woff2) format("woff2"),url(./a.woff) format("woff");unicode-range:U+3040-309F}' +
        "@font-face{src:url(./b.woff2) format('woff2'), url(./b.woff) format('woff');unicode-range:U+0400-04FF}" +
        '@font-face{src:url(./c.ttf)}',
    ],
    'https://cdn.jsdelivr.net/npm/font@1/a.woff2': ['font/woff2', 'a'],
    'https://cdn.jsdelivr.net/npm/font@1/b.woff2': ['font/woff2', 'b'],
    'https://cdn.jsdelivr.net/npm/font@1/c.ttf': ['font/ttf', 'c'],
  });
  const libraries = new PageLibraries(store);
  libraries.add(['https://cdn.jsdelivr.net/npm/font@1/index.css']);
  await libraries.serve('https://cdn.jsdelivr.net/npm/font@1/index.css');
  // Which characters a page draws, by its files or by its script, chooses none of them: the
  // host of such a font may be anyone's.
  assert.deepEqual([...asked].sort(), [
    'https://cdn.jsdelivr.net/npm/font@1/a.woff2',
    'https://cdn.jsdelivr.net/npm/font@1/b.woff2',
    'https://cdn.jsdelivr.net/npm/font@1/c.ttf',
    'https://cdn.jsdelivr.net/npm/font@1/index.css',
  ]);
  assert.equal(
    (await libraries.serve('https://cdn.jsdelivr.net/npm/font@1/a.woff')) ?? 'none',
    'none',
  );
  assert.equal(asked.length, 4);
});

test('A page gets 400 libraries at most, and no more once those it has come to 64 MiB', async () => {
  const { store, asked } = cdn({
    'https://esm.sh/0': ['text/javascript', "import '/named-by-the-first'"],
  });
  const many = new PageLibraries(store);
  const address = (n: number) => `https://esm.sh/${n}`;
  const named = Array.from({ length: 401 }, (_, n) => address(n));
  many.add(named);
  // What a library names in turn counts with the rest.
  const served = await Promise.all(named.map((each) => many.serve(each)));
  assert.equal(served.filter(Boolean).length, 400);
  many.add([address(401)]);
  assert.equal((await many.serve(address(401))) ?? 'none', 'none');
  assert.deepEqual(asked.sort(), named.slice(0, 400).sort());

  const sizes: string[] = [];
  const bytes = new Uint8Array(16 * 1024 * 1024).buffer;
  const large = new PageLibraries(
    new LibraryStore(async (each) => {
      sizes.push(each);
      // The one buffer stands for every file, so that none has to be made.
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'font/woff2' }),
        arrayBuffer: async () => bytes,
      } as Response;
    }),
  );
  const got: boolean[] = [];
  for (let n = 0; n < 6; n++) {
    large.add([address(n)]);
    got.push(!!(await large.serve(address(n))));
  }
  assert.deepEqual(got, [true, true, true, true, false, false]);
  assert.deepEqual(sizes, named.slice(0, 4));
});

test('A page whose libraries come at the same time is served no more than 64 MiB and 400 addresses of them', async () => {
  const mib = 1024 * 1024;
  const buffer = new ArrayBuffer(16 * mib);
  /** What a page is served of libraries of these sizes, none of which comes before eight are asked for. */
  const served = async (sizes: number[]) => {
    let asked = 0;
    let open = () => {};
    const together = new Promise<void>((resolve) => (open = resolve));
    const libraries = new PageLibraries(
      new LibraryStore(async (address) => {
        if (++asked === Math.min(8, sizes.length)) open();
        await together;
        const size = sizes[Number(/(\d+)\.woff2$/.exec(address)![1])] * mib;
        return {
          status: 200,
          headers: new Headers({ 'content-type': 'font/woff2' }),
          arrayBuffer: async () => buffer.slice(0, size),
        } as Response;
      }),
    );
    const addresses = sizes.map((_, n) => `https://unpkg.com/${n}.woff2`);
    libraries.add(addresses);
    const found = await Promise.all(addresses.map((address) => libraries.serve(address)));
    return { sizes: found.map((library) => (library?.bytes.length ?? 0) / mib), asked };
  };
  const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);
  const same = await served(Array.from({ length: 8 }, () => 16));
  assert.equal(sum(same.sizes), 64);
  // One too large for what is left keeps no smaller one from the page.
  const mixed = await served([16, 16, 16, 12, 16, 3]);
  assert.deepEqual(mixed.sizes, [16, 16, 16, 12, 0, 3]);
  // Nor does a page that never comes to 64 MiB have all it names fetched and thrown away.
  const many = await served([15, 15, 15, 15, ...Array.from({ length: 96 }, () => 16)]);
  assert.equal(sum(many.sizes), 60);
  assert.ok(many.asked <= 16, `${many.asked} fetched`);

  // Each of 400 addresses leads on to another: the page has both of 200.
  const names = Array.from({ length: 400 }, (_, n) => n);
  const { store } = cdn(
    Object.fromEntries(
      names.map((n) => [`https://esm.sh/${n}`, ['', `https://esm.sh/${n}@1`, 302] as const]),
    ) as Record<string, [string, string, number]>,
  );
  const leading = new PageLibraries(store);
  leading.add(names.map((n) => `https://esm.sh/${n}`));
  const count = async (after: string) =>
    (await Promise.all(names.map((n) => leading.serve(`https://esm.sh/${n}${after}`)))).filter(
      Boolean,
    ).length;
  assert.deepEqual([await count(''), await count('@1')], [200, 200]);
});

test("A page's own files and import map name its libraries", () => {
  assert.deepEqual(
    localReferences(
      '<script type="module" src="./app.js?v=2"></script><link rel="stylesheet" href="/css/a.css">' +
        '<script src="https://unpkg.com/x.js"></script><img src="a.png">' +
        '<a href="other.html">x</a><iframe src="part.html"></iframe>' +
        "<script>import('./late.mjs')</script><style>@import 'b.css';</style>",
      'html',
    ),
    ['./app.js?v=2', '/css/a.css', 'part.html', './late.mjs', 'b.css'],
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

test('What a script loads afterwards asks nobody for anything', async () => {
  const { store, asked } = cdn();
  const previews = new HtmlPreviews(store);
  const files: Record<string, string> = {
    'part.html': '<script src="https://esm.sh/part"></script>',
    'secret.md': 'secret',
  };
  // Pages that each name a library: which of them are read could spell a secret out.
  for (let bit = 0; bit < 8; bit++)
    files[`b/${bit}.html`] = `<script src="https://cdn.jsdelivr.net/npm/x/${bit}.js"></script>`;
  const read = async (_owner: number, _scope: string, file: string) => {
    if (!(file in files)) throw Error('ENOENT');
    return new TextEncoder().encode(files[file]);
  };
  const page = '<script src="https://esm.sh/main"></script><iframe src="part.html"></iframe>';
  const { address } = await previews.show(1, scope, 'index.html', page, 'slot', read);
  await previews.respond(address, read, true);
  const first = ['https://esm.sh/main', 'https://esm.sh/part'];
  assert.deepEqual([...asked].sort(), first);
  for (const bit of [1, 4, 6]) {
    const at = new URL(`b/${bit}.html`, address);
    assert.equal((await previews.respond(at.href, read, bit === 4)).status, 200);
    const library = `irori-preview://cdn.jsdelivr.net.${at.hostname}/npm/x/${bit}.js`;
    assert.equal((await previews.respond(library, read)).status, 404);
  }
  await previews.respond(address, read, true);
  assert.deepEqual([...asked].sort(), first);
});

test('A page never has a hidden file, except beside itself in the folder it stands in', async () => {
  const { store } = cdn();
  const previews = new HtmlPreviews(store);
  const read = async () => new TextEncoder().encode('token');
  const status = async (page: string, file: string) => {
    const { address } = await previews.show(1, scope, page, '<p>x</p>', 'slot', read);
    return (await previews.respond(new URL(`/${file}`, address).href, read)).status;
  };
  assert.equal(await status('index.html', 'data.json'), 200);
  for (const file of ['.git/config', '.env', 'app/.env', '.irori/scope.json', '.GIT/config'])
    assert.equal(await status('index.html', file), 404, file);
  const work = 'work/.sessions/a';
  assert.equal(await status(`${work}/page/index.html`, `${work}/data.json`), 200);
  assert.equal(await status(`${work}/page/index.html`, `${work}/.env`), 404);
  assert.equal(await status(`${work}/page/index.html`, 'other/.sessions/a/data.json'), 404);
  assert.equal(await status('.git/index.html', '.git/config'), 404);
});

test('Reading a page takes time by its length, whatever it is made of', () => {
  const many = (text: string) => text.repeat(Math.ceil(500_000 / text.length));
  // The process's own time, so a busy machine does not count.
  const start = process.cpuUsage();
  for (const text of [
    many('<!--'),
    many('<a '),
    many('<a"'),
    many("<a b='"),
    many('<script>'),
    many('<script type="importmap" '),
    many('<link '),
    `<link${many(' href')}${many(' ')}`,
    many(`url(${' '.repeat(60)}`),
    many('url(url'),
    `import${many(' ')}`,
    many(`import${' '.repeat(70)}`),
    many('https://esm.sh/'),
    `"https://esm.sh/${many(')')}`,
    many('@font-face{'),
    many('&#1;'),
  ]) {
    rewritten(text, token, true);
    rewritten(text, token, false);
    for (const kind of ['html', 'script', 'style'] as const) localReferences(text, kind);
    mappedImports(text, [text]);
    withPageScript(text, 'x');
  }
  withPageScript(many('<!-- -->'), 'x');
  // Some hundred milliseconds; what grew with the square of the length took minutes.
  const { user } = process.cpuUsage(start);
  assert.ok(user < 20_000_000, `${user} µs`);
});
