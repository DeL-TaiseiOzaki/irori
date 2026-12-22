import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainMarkdown } from '../src/domain/markdown-text';

test('a reply in Markdown reads as the words its rendering shows', () => {
  // As Codex and Claude Code write a reply: a heading, a list, links to web pages
  // and to files by their absolute paths, inline code and a code block.
  const reply = [
    '### 手順',
    '',
    '1. `note.md` を開く',
    '2. 見出しを**追加**',
    '',
    '[公開ページ](https://example.com/irori)',
    '',
    '[second.md](/home/me/vault/second.md:1) and [My Note.md](</home/me/vault/My Note.md:1>)',
    '',
    '![図](/home/me/vault/figure.png "a title")',
    '',
    '[危険](javascript:alert(1)), <https://example.com/a>, see [the notes][notes].',
    '',
    '[notes]: /home/me/vault/notes.md',
    '',
    '> Quoted, with *emphasis*, _this_ and ~~that~~; snake_case and 2 * 3 * 4 stay.',
    '',
    '| File | Change |',
    '| --- | :---: |',
    '| `a.md` | Added \\| kept |',
    '',
    '---',
    '',
    '```ts',
    'const ok = true;',
    '```',
    'Done: `` `ticks` `` and \\*stars\\*.',
  ].join('\n');
  assert.equal(
    plainMarkdown(reply),
    [
      '手順',
      '1. note.md を開く',
      '2. 見出しを追加',
      '公開ページ',
      'second.md and My Note.md',
      '図',
      '危険, https://example.com/a, see the notes.',
      'Quoted, with emphasis, this and that; snake_case and 2 * 3 * 4 stay.',
      'File  Change',
      'a.md  Added | kept',
      'const ok = true;',
      'Done: `ticks` and *stars*.',
    ].join('\n'),
  );
});

test('the end of a reply cut inside its code block still reads as words', () => {
  // The kept end of a long reply may start inside a code block: the fence that
  // closes it must not turn the words after it into code.
  assert.equal(
    plainMarkdown('return 1;\n```\n\nSee [the file](/home/me/vault/a.md) for **more**.'),
    'return 1;\nSee the file for more.',
  );
});
