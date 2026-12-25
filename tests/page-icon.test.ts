import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageIcon, setPageIcon, withIcon } from '../src/domain/page-icon';

test('One emoji is an icon; anything else in the key is left alone', () => {
  for (const emoji of ['💡', '👨‍👩‍👧‍👦', '🇯🇵', '❤️', '#️⃣', '👍🏽'])
    assert.equal(pageIcon(emoji), emoji, emoji);
  for (const other of ['', 'rocket', '💡💡', '💡 idea', 'a', '1', 'icons/x.png', 5, ['💡'], null])
    assert.equal(pageIcon(other), undefined, String(other));
});

test('Writing an icon changes only its line', () => {
  const yaml = 'title: A  # kept\ntags: [x]';
  assert.equal(withIcon(yaml, '💡'), 'title: A  # kept\ntags: [x]\nicon: 💡');
  assert.equal(withIcon('icon: 💡\ntitle: A', '🔥'), 'icon: 🔥\ntitle: A');
  assert.equal(
    withIcon('title: A\nicon: 💡   # mine\ntags: [x]', undefined),
    'title: A\ntags: [x]',
  );
  assert.equal(withIcon('title: A\nicon: 💡', undefined), 'title: A');
  // A blank line the person left before the closing line stays where it is.
  assert.equal(withIcon('title: A\n', '💡'), 'title: A\nicon: 💡\n');
  assert.equal(withIcon('title: A', undefined), 'title: A');
});

test('A page without frontmatter gets one for its icon, and loses it with the icon', () => {
  const plain = '# Title\n\nWords.\n';
  const set = setPageIcon(plain, '💡');
  assert.equal(set, '---\nicon: 💡\n---\n# Title\n\nWords.\n');
  assert.equal(setPageIcon(set, undefined), plain);
  const crlf = '\uFEFF---\r\ntitle: A\r\n---\r\n\r\nWords.\r\n';
  assert.equal(
    setPageIcon(crlf, '💡'),
    '\uFEFF---\r\ntitle: A\r\nicon: 💡\r\n---\r\n\r\nWords.\r\n',
  );
  assert.equal(setPageIcon(setPageIcon(crlf, '💡'), undefined), crlf);
  assert.equal(setPageIcon(plain, undefined), plain);
});
