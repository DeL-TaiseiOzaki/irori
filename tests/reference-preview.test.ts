import assert from 'node:assert/strict';
import { test } from 'node:test';
import { referencePreview } from '../src/domain/reference-preview';

test("a reference shows its first heading and the text after it, as plain text without the note's properties", () => {
  const cases: [name: string, text: string, title: string, excerpt: string][] = [
    [
      'the note as it is being edited, its markup inert',
      '\uFEFF---\r\ntitle: old title\r\n---\r\n# Current unsaved heading\r\n\r\nNew text.\r\n<img src="https://example.invalid/image" onerror="run()">\r\n<script>run()</script>\r\n',
      'Current unsaved heading',
      'New text.\n<img src="https://example.invalid/image" onerror="run()">\n<script>run()</script>',
    ],
    [
      "a line that only begins as the editor's delimiter",
      '---\ntitle: properties\n---not-a-delimiter\n# Hidden property text',
      'note.md',
      '',
    ],
    ['properties never closed', '---\nprivate: hidden\n', 'note.md', ''],
    [
      'a heading inside a code block',
      '```md\n# Example heading\n```\n# Real heading\n\nBody',
      'Real heading',
      '```md\n# Example heading\n```\n\nBody',
    ],
  ];
  for (const [name, text, title, excerpt] of cases)
    assert.deepEqual(
      referencePreview({ path: 'Knowledge_Base/note.md', text }),
      { title, excerpt, unavailable: false, truncated: false },
      name,
    );
});

test("a long reference's excerpt is bounded, says it was cut and never ends in half an emoji", () => {
  const cases: [name: string, text: string, excerpt: string, truncated: boolean][] = [
    ['just the bound', 'x'.repeat(640), 'x'.repeat(640), false],
    ['an emoji at the bound', `${'a'.repeat(639)}🎉 and more`, 'a'.repeat(639), true],
    // The heading lies past what is read of a file.
    ['a large file', `${'x'.repeat(13_000)}\n# Far away\n`, 'x'.repeat(640), true],
  ];
  for (const [name, text, excerpt, truncated] of cases)
    assert.deepEqual(
      referencePreview({ path: 'large.md', text }),
      { title: 'large.md', excerpt, unavailable: false, truncated },
      name,
    );
});

test('binary references retain their filename and can be chosen without a text preview', () => {
  assert.deepEqual(referencePreview({ path: 'contents/report.pdf', text: '', viewer: 'pdf' }), {
    title: 'report.pdf',
    excerpt: '',
    unavailable: true,
    truncated: false,
  });
  assert.equal(referencePreview({ path: 'empty.md', text: '' }).unavailable, false);
});
