import test from 'node:test';
import assert from 'node:assert/strict';
import {
  endsWithWritten,
  locatePath,
  pathCandidates,
  pathsInside,
  writtenPath,
} from '../src/domain/path-links';
import { lineTarget, sourceMatch } from '../src/editor/search-navigation';

const roots = [
  { scopeId: 'a', root: '/home/me/vaults/notes' },
  { scopeId: 'b', root: '/home/me/vaults/notes-work/' },
  { scopeId: 'nested', root: '/home/me/vaults/notes/projects/inner' },
  { scopeId: 'win', root: 'C:\\Users\\me\\Vault' },
];

test('link destinations name files with the line Claude Code or Codex points at', () => {
  assert.deepEqual(writtenPath('src/app/main.tsx#L42', 'href'), {
    path: 'src/app/main.tsx',
    line: 42,
  });
  assert.deepEqual(writtenPath('src/a.ts#L42-L51', 'href'), { path: 'src/a.ts', line: 42 });
  assert.deepEqual(writtenPath('/home/me/x.md:7', 'href'), { path: '/home/me/x.md', line: 7 });
  assert.deepEqual(writtenPath('/home/me/x.md:7:3', 'href'), {
    path: '/home/me/x.md',
    line: 7,
    column: 3,
  });
  assert.deepEqual(writtenPath('wiki/My%20Page.md', 'href'), { path: 'wiki/My Page.md' });
  assert.deepEqual(writtenPath('file:///home/me/x.md#L3', 'href'), {
    path: '/home/me/x.md',
    line: 3,
  });
  assert.deepEqual(writtenPath('file:///C:/Users/me/Vault/a.md', 'href'), {
    path: 'C:/Users/me/Vault/a.md',
  });
  assert.deepEqual(writtenPath('C:\\Users\\me\\Vault\\a.md:2', 'href'), {
    path: 'C:/Users/me/Vault/a.md',
    line: 2,
  });
  assert.deepEqual(writtenPath('wiki/a.md#heading', 'href'), { path: 'wiki/a.md' });
  // A name without a folder, with its line, is not a scheme such as `agents.md:`.
  assert.deepEqual(writtenPath('AGENTS.md:12', 'href'), { path: 'AGENTS.md', line: 12 });
  assert.deepEqual(writtenPath('README.md:3:5', 'href'), {
    path: 'README.md',
    line: 3,
    column: 5,
  });
});

test('web addresses and other schemes are not paths', () => {
  for (const value of [
    'https://example.com/a.md',
    'mailto:me@example.com',
    'javascript:alert(1)',
    '//example.com/a.md',
    '//server',
    '~/notes/a.md',
    'wiki/',
    '#heading',
    '',
  ])
    assert.equal(writtenPath(value, 'href'), undefined, value);
});

test('inline code is a path only when it reads as a file', () => {
  assert.deepEqual(writtenPath('wiki/topic.md:12', 'code'), { path: 'wiki/topic.md', line: 12 });
  assert.deepEqual(writtenPath('AGENTS.md', 'code'), { path: 'AGENTS.md' });
  assert.deepEqual(writtenPath('journal/2026-10-13.md', 'code'), {
    path: 'journal/2026-10-13.md',
  });
  assert.deepEqual(writtenPath('src/foo.custom', 'code'), { path: 'src/foo.custom' });
  assert.deepEqual(writtenPath('AGENTS.md:12', 'code'), { path: 'AGENTS.md', line: 12 });
  assert.deepEqual(writtenPath('index.md:3-9', 'code'), { path: 'index.md', line: 3 });
  for (const value of [
    'npm run build',
    'irori.app',
    'example.com',
    'v0.2.13',
    'e.g.',
    'foo(bar.md)',
    '--file=a.md',
    'src/app',
    '$HOME/a.md',
    'wiki/My%20Page.md x',
  ])
    assert.equal(writtenPath(value, 'code'), undefined, value);
});

test('a relative path is read from the writing vault, an absolute one from any vault', () => {
  assert.deepEqual(locatePath({ path: 'wiki/a.md', line: 3 }, roots, 'a'), {
    scopeId: 'a',
    path: 'wiki/a.md',
    line: 3,
  });
  assert.deepEqual(locatePath({ path: './wiki/../journal/b.md' }, roots, 'a'), {
    scopeId: 'a',
    path: 'journal/b.md',
  });
  assert.deepEqual(locatePath({ path: '../notes-work/c.md' }, roots, 'a'), {
    scopeId: 'b',
    path: 'c.md',
  });
  assert.deepEqual(locatePath({ path: '/home/me/vaults/notes-work/c.md' }, roots), {
    scopeId: 'b',
    path: 'c.md',
  });
  // The innermost vault holding the file takes it.
  assert.deepEqual(locatePath({ path: '/home/me/vaults/notes/projects/inner/d.md' }, roots), {
    scopeId: 'nested',
    path: 'd.md',
  });
  assert.deepEqual(locatePath({ path: 'c:/users/me/vault/wiki/e.md' }, roots), {
    scopeId: 'win',
    path: 'wiki/e.md',
  });
});

test('a vault on a network share or a mapped drive takes the paths its agent writes (#929)', () => {
  // Node gives a mapped network drive's folder as the share it maps.
  const shared = [
    { scopeId: 'nas', root: '\\\\nas\\share\\Vault' },
    { scopeId: 'local', root: 'C:\\Users\\me\\Vault' },
  ];
  for (const written of [
    '\\\\nas\\share\\Vault\\notes\\a.md',
    '//nas/share/Vault/notes/a.md',
    'file://nas/share/Vault/notes/a.md',
    '\\\\NAS\\Share\\vault\\notes\\a.md',
  ]) {
    const found = writtenPath(written, 'href');
    assert.deepEqual(found, { path: found!.path }, written);
    assert.deepEqual(locatePath(found!, shared), { scopeId: 'nas', path: 'notes/a.md' }, written);
  }
  assert.deepEqual(writtenPath('\\\\nas\\share\\Vault\\a.md:4', 'code'), {
    path: '//nas/share/Vault/a.md',
    line: 4,
  });
  // Relative paths are read from the share's folder, and `..` stays inside it.
  assert.deepEqual(locatePath({ path: 'notes/../b.md' }, shared, 'nas'), {
    scopeId: 'nas',
    path: 'b.md',
  });
  assert.equal(locatePath({ path: '//nas/share/Other/a.md' }, shared), undefined);
  assert.equal(locatePath({ path: '//nas/share/Vault' }, shared), undefined);
});

test('a folder named decomposed, as macOS may give it, takes a path written composed', () => {
  const drive = '/Users/me/Library/CloudStorage/GoogleDrive-me/マイドライブ'.normalize('NFD');
  const linked = [{ scopeId: 'a', root: drive, prefix: 'contents/team' }];
  assert.deepEqual(
    locatePath(
      { path: '/Users/me/Library/CloudStorage/GoogleDrive-me/マイドライブ/資料.pptx' },
      linked,
    ),
    { scopeId: 'a', path: 'contents/team/資料.pptx' },
  );
});

test('paths outside every vault, or relative without a vault, lead nowhere', () => {
  assert.equal(locatePath({ path: '/etc/passwd' }, roots), undefined);
  assert.equal(locatePath({ path: '/home/me/vaults/notes' }, roots), undefined);
  assert.equal(locatePath({ path: '/home/me/vaults/notesx/a.md' }, roots), undefined);
  assert.equal(locatePath({ path: 'wiki/a.md' }, roots), undefined);
  assert.equal(locatePath({ path: '../../../../../etc/passwd' }, roots, 'a'), undefined);
  assert.equal(locatePath({ path: '../../outside.md' }, roots, 'a'), undefined);
});

test('a pointed line is selected by its words, past the marks a rich view hides', () => {
  const text = '# Title\r\n\n- [ ] Buy **milk** today\n> quoted line\nplain `code` here\n';
  assert.deepEqual(lineTarget(text, 1, true), {
    query: 'Title',
    line: 1,
    preview: '',
    column: 2,
  });
  assert.equal(lineTarget(text, 2, true), undefined);
  assert.equal(lineTarget(text, 3, true)?.query, 'Buy');
  assert.equal(lineTarget(text, 4, true)?.query, 'quoted line');
  assert.equal(lineTarget(text, 5, true)?.query, 'plain');
  assert.equal(lineTarget(text, 99, true), undefined);
  // Source shows the whole line, which the source view selects.
  const whole = lineTarget(text, 3, false)!;
  assert.equal(whole.query, '- [ ] Buy **milk** today');
  const match = sourceMatch(text, whole)!;
  assert.equal(text.slice(match.from, match.to), whole.query);
});

test("a relative path is looked for where its writer works, then in the workspace's other folders", () => {
  const folders = [
    { scopeId: 'a', root: '/home/me/vaults/notes' },
    { scopeId: 'b', root: '/home/me/vaults/notes-work' },
    { scopeId: 'you', root: '/home/me/irori/you' },
    // A connected folder's real place stands for its path inside its vault.
    { scopeId: 'a', root: '/home/me/Drive/Shared', prefix: 'contents/Drive' },
  ];
  // The irori agent's own plan, though vault `a` is on show.
  assert.deepEqual(pathCandidates('plans/today.md', folders, 'you'), [
    { scopeId: 'you', path: 'plans/today.md' },
    { scopeId: 'a', path: 'plans/today.md' },
    { scopeId: 'b', path: 'plans/today.md' },
  ]);
  // A vault agent's report, relayed by the irori agent.
  assert.deepEqual(pathCandidates('wiki/x.md', folders, 'b')[0], {
    scopeId: 'b',
    path: 'wiki/x.md',
  });
  // A diff's `b/` comes off after the path as written.
  const diff = pathCandidates('b/wiki/x.md', folders, 'a');
  assert.deepEqual(diff[0], { scopeId: 'a', path: 'b/wiki/x.md' });
  assert.ok(diff.some((found) => found.scopeId === 'a' && found.path === 'wiki/x.md'));
  // An absolute path in a connected folder's real place is that folder in its vault.
  assert.deepEqual(pathCandidates('/home/me/Drive/Shared/q3/plan.pdf', folders), [
    { scopeId: 'a', path: 'contents/Drive/q3/plan.pdf' },
  ]);
  assert.deepEqual(pathCandidates('/home/me/irori/you/plans/today.md', folders), [
    { scopeId: 'you', path: 'plans/today.md' },
  ]);
  assert.deepEqual(pathCandidates('/etc/hosts', folders), []);
  // A relative path is never read from a connected folder's real place.
  assert.ok(
    pathCandidates('q3/plan.pdf', folders).every(
      (found) => !found.path.startsWith('contents/Drive'),
    ),
  );
});

test('a name, or the tail of a path, matches a file whose path ends with it', () => {
  assert.equal(endsWithWritten('wiki/topic.md', 'topic.md'), true);
  assert.equal(endsWithWritten('knowledge/wiki/topic.md', 'wiki/topic.md'), true);
  assert.equal(endsWithWritten('topic.md', './topic.md'), true);
  assert.equal(endsWithWritten('wiki/my-topic.md', 'topic.md'), false);
  assert.equal(endsWithWritten('wiki/topic.md', '../topic.md'), false);
});

test("a target's paths read from their vault's folder, and any other stays whole", () => {
  const root = '/home/me/vaults/notes';
  assert.equal(pathsInside(`${root}/wiki/a.md`, root), 'wiki/a.md');
  assert.equal(pathsInside(`${root}/wiki/a.md`), `${root}/wiki/a.md`);
  // A folder whose name only starts alike is another one.
  assert.equal(
    pathsInside('/home/me/vaults/notes-work/a.md', root),
    '/home/me/vaults/notes-work/a.md',
  );
  assert.equal(pathsInside('C:\\Users\\me\\Vault\\a.md', 'C:\\Users\\me\\Vault'), 'a.md');
  assert.equal(
    pathsInside(`${root}/a.md\nDelete: ${root}/b: c.md\nMove: ${root}/d.md → /srv/d.md`, root),
    'a.md\nDelete: b: c.md\nMove: d.md → /srv/d.md',
  );
});
