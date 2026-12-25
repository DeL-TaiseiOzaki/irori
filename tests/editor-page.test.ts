import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isPageLink,
  pageCaption,
  pageExtension,
  pageLink,
  pagePath,
} from '../src/domain/page-embed';

test('Only a relative link to a page file is drawn as the page', () => {
  for (const url of ['chart.html', '../out/report.HTM', 'a%20b.xhtml', '_assets/page-x.html'])
    assert.ok(isPageLink(url), url);
  for (const url of [
    'chart.png',
    'https://example.invalid/chart.html',
    '/chart.html',
    'file:///chart.html',
    'chart.html?x=1',
    'chart.html#top',
    'notes.html.md',
  ])
    assert.ok(!isPageLink(url), url);
});

test('A link resolves from the note, and a picked file is written as one', () => {
  assert.equal(pagePath('a/b/note.md', 'chart.html'), 'a/b/chart.html');
  assert.equal(pagePath('a/b/note.md', '../c/%E5%9B%B3%20.html'), 'a/c/図 .html');
  assert.equal(pagePath('note.md', '../outside.html'), '../outside.html');
  assert.equal(pageLink('a/b/note.md', 'a/b/chart.html'), 'chart.html');
  assert.equal(pageLink('a/b/note.md', 'a/c/d.html'), '../c/d.html');
  assert.equal(pageLink('note.md', 'out/100% #1.html'), 'out/100%25 %231.html');
  for (const path of ['x/図 1.html', 'out/100% #1.html', 'a/b/(v2).html'])
    assert.equal(pagePath('a/b/note.md', pageLink('a/b/note.md', path)), path);
});

test('A title is a caption unless it only names a file', () => {
  assert.equal(pageCaption('chart.html', 'Sales by month'), 'Sales by month');
  assert.equal(pageCaption('_assets/page-ab.html', 'chart.html'), '');
  assert.equal(pageCaption('out/chart.html', 'chart'), '');
  assert.equal(pageCaption('chart.html', '  '), '');
  assert.equal(pageExtension('A.HTML'), 'html');
  assert.equal(pageExtension('a.md'), undefined);
});
