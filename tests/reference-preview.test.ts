import assert from 'node:assert/strict';
import { test } from 'node:test';
import { referencePreview } from '../src/domain/reference-preview';

test('reference excerpt uses the current buffer, skips properties and keeps payloads inert', () => {
  const preview = referencePreview({
    path: 'Knowledge_Base/ノート.md',
    text: '\uFEFF---\r\ntitle: old title\r\n---\r\n# Current unsaved heading\r\n\r\nNew text.\r\n<img src="https://example.invalid/image" onerror="run()">\r\n<script>run()</script>\r\n',
  });
  assert.equal(preview.title, 'Current unsaved heading');
  assert.ok(preview.excerpt.startsWith('New text.'));
  assert.ok(preview.excerpt.includes('<script>run()</script>'));
  assert.equal(preview.excerpt.includes('old title'), false);
  assert.equal(preview.truncated, false);
});

test('large references have bounded excerpts and do not scan beyond the preview budget', () => {
  const preview = referencePreview({
    path: 'large.md',
    text: 'x'.repeat(13_000) + '\n# Far away\n',
  });
  assert.equal(preview.title, 'large.md');
  assert.equal(preview.excerpt.length, 640);
  assert.equal(preview.truncated, true);
});

test("a reference's preview does not end in half an emoji", () => {
  const text = `${'a'.repeat(639)}🎉 and more`;
  const preview = referencePreview({ path: 'note.md', text });
  assert.equal(preview.excerpt, 'a'.repeat(639));
  assert.equal(preview.truncated, true);
  assert.ok(!/[\uD800-\uDFFF]/.test(preview.excerpt));
});

test('binary references retain their filename and can be chosen without a text preview', () => {
  assert.deepEqual(referencePreview({ path: 'contents/report.pdf', text: '', viewer: 'pdf' }), {
    title: 'report.pdf',
    excerpt: '',
    unavailable: true,
    truncated: false,
  });
  assert.equal(referencePreview({ path: 'empty.md', text: '' }).unavailable, false);
  assert.equal(
    referencePreview({ path: 'unfinished.md', text: '---\nprivate: hidden\n' }).excerpt,
    '',
  );
});

test('frontmatter needs the editor delimiter and headings inside fences stay literal', () => {
  const note = referencePreview({
    path: 'note.md',
    text: '---\ntitle: properties\n---not-a-delimiter\n# Hidden property text',
  });
  assert.equal(note.title, 'note.md');
  assert.equal(note.excerpt, '');
  const code = referencePreview({
    path: 'note.md',
    text: '```md\n# Example heading\n```\n# Real heading\n\nBody',
  });
  assert.equal(code.title, 'Real heading');
  assert.ok(code.excerpt.includes('# Example heading'));
});
