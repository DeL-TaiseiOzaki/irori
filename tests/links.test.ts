import test from 'node:test';
import assert from 'node:assert/strict';
import { webAddress } from '../src/domain/links';
import { dispatchHost, hostArguments, type HostHandlers } from '../src/domain/host-requests';

test('a link in a reply opens in the browser only when it is a web address', () => {
  // The window's request goes by the same rule, so nothing else reaches the device.
  const opens = (...args: unknown[]) => hostArguments.openUrl.safeParse(args).success;
  for (const [value, href] of [
    ['https://example.com/docs', 'https://example.com/docs'],
    ['http://example.com', 'http://example.com/'],
    [
      'https://例え.テスト/ページ?q=日本語',
      'https://xn--r8jz45g.xn--zckzah/%E3%83%9A%E3%83%BC%E3%82%B8?q=%E6%97%A5%E6%9C%AC%E8%AA%9E',
    ],
  ]) {
    assert.equal(webAddress(value)?.href, href);
    assert.ok(opens(value), value);
  }
  for (const value of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,<script>alert(1)</script>',
    'mailto:someone@example.com',
    'irori://open',
    'vscode://file/etc/passwd',
    '//example.com',
    '/notes/README.md',
    'notes/README.md',
    'example.com',
    '',
    'https://',
    `https://example.com/${'x'.repeat(4096)}`,
  ]) {
    assert.equal(webAddress(value), undefined, `${value || '(empty)'} must not be openable`);
    assert.ok(!opens(value), `${value || '(empty)'} must not validate`);
  }
  assert.ok(!opens(), 'a request names an address');
});

test("a refused request says why in words, not as the validator's issues", () => {
  // Codex links a file by its absolute path; one irori cannot open must not
  // reach the window as `[ { "code": "custom", ... } ]`.
  const handlers = { openUrl: async () => {} } as unknown as HostHandlers;
  assert.throws(
    () => dispatchHost(handlers, 'openUrl', ['/Users/me/project/app.py:12']),
    (error: Error) => {
      assert.equal(error.message, 'http または https のリンクだけを開けます。');
      assert.equal(String(error), 'Error: http または https のリンクだけを開けます。');
      return true;
    },
  );
});
