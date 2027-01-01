import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { documentation } from '../website/docs/build';
import { labels, languages, pages } from '../website/docs/navigation';

const scratch = mkdtempSync(path.join(tmpdir(), 'irori guide '));
after(() => rmSync(scratch, { recursive: true, force: true }));

const all = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map((match) => match[1]);
const first = (html: string, pattern: RegExp) => pattern.exec(html)?.[1];
const text = (html: string) => html.replace(/<[^>]+>/g, '');

/**
 * The guide as the website's build writes it, in a folder of its own. A page's `content` may
 * bring metadata of its own, or begin with `!` to have none.
 */
function site(name: string, content?: (language: string, slug: string) => string) {
  const root = path.join(scratch, name);
  mkdirSync(path.join(root, 'docs'), { recursive: true });
  const link = (from: string, to: string) =>
    symlinkSync(path.resolve('website', from), path.join(root, to), 'junction');
  link('public', 'public');
  if (!content) link('docs/content', 'docs/content');
  else
    for (const language of languages)
      for (const { slug } of pages) {
        const file = path.join(root, 'docs/content', language, `${slug}.md`);
        mkdirSync(path.dirname(file), { recursive: true });
        const text = content(language, slug);
        const metadata = `---\ntitle: ${slug}\ndescription: A page\n---\n`;
        writeFileSync(file, /^(---|!)/.test(text) ? text : metadata + text);
      }
  const { inputs } = documentation(root);
  const page = (language: string, slug: string) =>
    readFileSync(
      path.join(root, 'docs', language, slug === 'index' ? '' : slug, 'index.html'),
      'utf8',
    );
  return { root, inputs, page };
}

test('Every page of the guide is whole HTML that says its language, its title, its address and its place', () => {
  const { page } = site('pages');
  for (const language of languages)
    for (const { slug } of pages) {
      const html = page(language, slug);
      const says = `${language}/${slug}`;
      const address = (lang: string) =>
        `https://irori-ai.com/docs/${lang}/${slug === 'index' ? '' : `${slug}/`}`;
      assert.equal(first(html, /<html lang="([^"]+)"/), language, says);
      assert.equal(all(html, /<h1[ >]()/g).length, 1, says);
      assert.match(html, /^(?:(?!<h[2-6][ >]).)*<h1[ >]/s, `${says}: the first heading is its h1`);
      assert.equal(
        first(html, /<title>([^<]+)</),
        `${first(html, /<h1>([^<]+)</)} | irori ${labels[language].docs}`,
      );
      assert.equal(first(html, /<link rel="canonical" href="([^"]+)"/), address(language), says);
      assert.equal(first(html, /property="og:url" content="([^"]+)"/), address(language), says);
      for (const other of languages)
        assert(
          html.includes(`<link rel="alternate" hrefLang="${other}" href="${address(other)}"`),
          `${says} names its ${other} edition`,
        );
      // Several regions of navigation stand on a page: a screen reader needs their names.
      assert.deepEqual(all(html, /<nav(?![^>]*aria-label="[^"]+)([^>]*)>/g), [], says);
      assert(html.includes(`class="header-actions" aria-label="${labels[language].actions}"`));
      assert.deepEqual(all(html, /<a href="([^"]+)" aria-current="page"/g), ['./'], says);
    }
  assert.match(page('en', 'index'), /role="group" aria-label="Schema, Knowledge, Contents"/);
});

test('No link or picture of the guide or the download page leads nowhere, and the download page leads to the English guide', () => {
  const { root, inputs } = site('links');
  // The download page stands beside docs/ in the site, as in the sources.
  const front = path.join(root, 'index.html');
  writeFileSync(front, readFileSync('website/index.html'));
  const written = new Map(inputs.concat(front).map((file) => [file, readFileSync(file, 'utf8')]));
  const broken: string[] = [];
  let followed = 0;
  for (const [file, html] of written) {
    const says = path.relative(root, file);
    for (const link of all(html, /<a\b[^>]*?\shref="([^"]*)"/g)) {
      if (/^[a-z]+:/i.test(link)) continue;
      followed++;
      const [to, id] = link.split('#');
      let target = to ? path.resolve(path.dirname(file), to) : file;
      if (to.endsWith('/')) target = path.join(target, 'index.html');
      const page = written.get(target);
      if (page === undefined || (id && !page.includes(`id="${id}"`)))
        broken.push(`${says}: ${link}`);
    }
    for (const picture of all(html, /<img\b[^>]*?\ssrc="([^"]*)"/g)) {
      const target = path.relative(root, path.resolve(path.dirname(file), picture));
      // Vite serves public/ from the top and takes the rest from the sources.
      if (!['public', '.'].some((from) => existsSync(path.resolve('website', from, target))))
        broken.push(`${says}: ${picture}`);
    }
  }
  assert.deepEqual(broken, []);
  assert(followed > inputs.length, 'links were found');
  const guide = all(written.get(front)!, /<a\b[^>]*?\shref="(\.\/docs\/[^"]*)"/g);
  assert(guide.length);
  assert.deepEqual(
    guide.filter((link) => !link.startsWith('./docs/en/')),
    [],
  );
});

test('A # line inside a code example is no section of the page', () => {
  const sections = '\n## First\n\nText.\n\n## Second\n\nText.\n';
  const example = '\n```sh\n# a comment\n## and another\n```\n';
  const { page } = site('sections', (_language, slug) =>
    slug === 'daily-notes' ? `${example}${sections}${example}` : sections,
  );
  const html = page('en', 'daily-notes');
  const outline = first(html, /<aside class="outline-rail".*?<nav[^>]*>(.*?)<\/nav>/s)!;
  assert.deepEqual(all(outline, /<a href="([^"]+)"/g), ['#section-1', '#section-2']);
  assert.deepEqual(all(outline, /<a [^>]*>([^<]+)</g), ['First', 'Second']);
  const headings = all(html, /<h2 id="([^"]+)"/g);
  assert.deepEqual(headings, ['section-1', 'section-2']);
  assert.match(text(html), /# a comment\n## and another/);
});

test('The guide is not built with a page whose title or description is missing or empty, that has other sections than its translation or leads nowhere', () => {
  const sections = '\n## First\n\nText.\n\n## Second\n\nText.\n';
  const metadata = (fields: string) => `---\n${fields}\n---\n${sections}`;
  /** The guide with this text as its English page on notes. */
  const build = (name: string, text: string) =>
    site(name, (language, slug) => (language === 'en' && slug === 'notes' ? text : sections));
  const links = (target: string) => `${sections}\nSee [this](${target}).\n`;
  for (const [index, target] of [
    'links.md',
    'links.md#section-2',
    '#section-2',
    'https://example.com/none.md',
  ].entries())
    build(`whole-${index}`, links(target));
  for (const [index, [text, problem]] of (
    [
      [`!${sections}`, /^Missing metadata: en\/notes$/],
      [metadata('description: A page'), /^Invalid title or description: en\/notes$/],
      [metadata('title: Notes'), /^Invalid title or description: en\/notes$/],
      [metadata('title:\ndescription: A page'), /^Invalid title or description: en\/notes$/],
      [metadata("title: ''\ndescription: A page"), /^Invalid title or description: en\/notes$/],
      [metadata("title: '  '\ndescription: A page"), /^Invalid title or description: en\/notes$/],
      [metadata("title: Notes\ndescription: ''"), /^Invalid title or description: en\/notes$/],
      [metadata("title: Notes\ndescription: '  '"), /^Invalid title or description: en\/notes$/],
      ['\nText without a section.\n', /^Use level-two sections: en\/notes$/],
      [`${sections}\n## Third\n`, /^Section parity failed: notes$/],
      [links('none.md'), /^Broken guide link: en\/notes -> none\.md$/],
      [links('links.md#section-3'), /^Broken guide link: en\/notes -> links\.md#section-3$/],
      [links('#section-3'), /^Broken guide link: en\/notes -> #section-3$/],
      [links('screens/none.png'), /^ENOENT: .*none\.png/],
    ] as const
  ).entries())
    assert.throws(() => build(`refused-${index}`, text), { message: problem }, text);
});
