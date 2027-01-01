import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageIcon, setPageIcon } from '../src/domain/page-icon';

test('One emoji is an icon; anything else in the key is left alone', () => {
  for (const emoji of ['💡', '👨‍👩‍👧‍👦', '🇯🇵', '❤️', '#️⃣', '👍🏽'])
    assert.equal(pageIcon(emoji), emoji, emoji);
  for (const other of ['', 'rocket', '💡💡', '💡 idea', 'a', '1', 'icons/x.png', 5, ['💡'], null])
    assert.equal(pageIcon(other), undefined, String(other));
});

test('Setting, changing or removing an icon changes only its line, and leaves no empty frontmatter', () => {
  // Taken out again, an icon that was set leaves the page's first bytes.
  for (const [name, page, set] of [
    [
      'a page without frontmatter',
      '# Title\n\nWords.\n',
      '---\nicon: 💡\n---\n# Title\n\nWords.\n',
    ],
    [
      'other keys and a comment',
      '---\ntitle: A  # kept\ntags: [x]\n---\nWords.\n',
      '---\ntitle: A  # kept\ntags: [x]\nicon: 💡\n---\nWords.\n',
    ],
    [
      'a blank line left before the closing line',
      '---\ntitle: A\n\n---\nWords.\n',
      '---\ntitle: A\nicon: 💡\n\n---\nWords.\n',
    ],
    [
      'CRLF and BOM',
      '\uFEFF---\r\ntitle: A\r\n---\r\n\r\nWords.\r\n',
      '\uFEFF---\r\ntitle: A\r\nicon: 💡\r\n---\r\n\r\nWords.\r\n',
    ],
  ]) {
    assert.equal(setPageIcon(page, '💡'), set, name);
    assert.equal(setPageIcon(set, undefined), page, `${name}, taken out again`);
    assert.equal(setPageIcon(page, undefined), page, `${name}, with none to take out`);
  }
  assert.equal(
    setPageIcon('---\nicon: 💡\ntitle: A\n---\nWords.\n', '🔥'),
    '---\nicon: 🔥\ntitle: A\n---\nWords.\n',
    'changed in its place',
  );
  assert.equal(
    setPageIcon('---\ntitle: A\nicon: 💡   # mine\ntags: [x]\n---\nWords.\n', undefined),
    '---\ntitle: A\ntags: [x]\n---\nWords.\n',
    'taken out from between other keys, with its comment',
  );
});
