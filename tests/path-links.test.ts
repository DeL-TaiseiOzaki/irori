import test from 'node:test';
import assert from 'node:assert/strict';
import {
  endsWithWritten,
  locatePath,
  pathCandidates,
  pathsInside,
  writtenPath,
  type WrittenPath,
} from '../src/domain/path-links';
import { lineTarget, sourceMatch } from '../src/editor/search-navigation';

test('a path an agent writes is read with the line it points at, and anything else is no path', () => {
  const href: [string, WrittenPath?][] = [
    ['src/app/main.tsx#L42', { path: 'src/app/main.tsx', line: 42 }],
    ['src/a.ts#L42-L51', { path: 'src/a.ts', line: 42 }],
    ['/home/me/x.md:7', { path: '/home/me/x.md', line: 7 }],
    ['/home/me/x.md:7:3', { path: '/home/me/x.md', line: 7, column: 3 }],
    ['wiki/My%20Page.md', { path: 'wiki/My Page.md' }],
    ['wiki/a.md#heading', { path: 'wiki/a.md' }],
    ['file:///home/me/x.md#L3', { path: '/home/me/x.md', line: 3 }],
    ['file:///C:/Users/me/Vault/a.md', { path: 'C:/Users/me/Vault/a.md' }],
    ['C:\\Users\\me\\Vault\\a.md:2', { path: 'C:/Users/me/Vault/a.md', line: 2 }],
    // A name without a folder, with its line, is not a scheme such as `agents.md:`.
    ['AGENTS.md:12', { path: 'AGENTS.md', line: 12 }],
    ['README.md:3:5', { path: 'README.md', line: 3, column: 5 }],
    // A file of a Windows share, however it is written (#929).
    ['\\\\nas\\share\\Vault\\notes\\a.md', { path: '//nas/share/Vault/notes/a.md' }],
    ['//nas/share/Vault/notes/a.md', { path: '//nas/share/Vault/notes/a.md' }],
    ['file://nas/share/Vault/notes/a.md', { path: '//nas/share/Vault/notes/a.md' }],
    ['\\\\NAS\\Share\\vault\\notes\\a.md', { path: '//NAS/Share/vault/notes/a.md' }],
    // Web addresses, other schemes, a home folder and folders.
    ['https://example.com/a.md'],
    ['mailto:me@example.com'],
    ['javascript:alert(1)'],
    ['//example.com/a.md'],
    ['//server'],
    ['~/notes/a.md'],
    ['wiki/'],
    ['#heading'],
    [''],
  ];
  const code: [string, WrittenPath?][] = [
    ['wiki/topic.md:12', { path: 'wiki/topic.md', line: 12 }],
    ['AGENTS.md', { path: 'AGENTS.md' }],
    ['journal/2026-10-13.md', { path: 'journal/2026-10-13.md' }],
    ['src/foo.custom', { path: 'src/foo.custom' }],
    ['AGENTS.md:12', { path: 'AGENTS.md', line: 12 }],
    ['index.md:3-9', { path: 'index.md', line: 3 }],
    ['\\\\nas\\share\\Vault\\a.md:4', { path: '//nas/share/Vault/a.md', line: 4 }],
    // Commands, names and versions stay code.
    ['npm run build'],
    ['irori.app'],
    ['example.com'],
    ['v0.2.13'],
    ['e.g.'],
    ['foo(bar.md)'],
    ['--file=a.md'],
    ['src/app'],
    ['$HOME/a.md'],
    ['wiki/My%20Page.md x'],
  ];
  for (const [written, path] of href)
    assert.deepEqual(writtenPath(written, 'href'), path, `link ${written}`);
  for (const [written, path] of code)
    assert.deepEqual(writtenPath(written, 'code'), path, `code ${written}`);
});

test('a relative path is read from the writing vault, an absolute one from the innermost vault that holds it', () => {
  // macOS may give a folder's name decomposed, where a reply has it composed.
  const drive = '/Users/me/Library/CloudStorage/GoogleDrive-me/マイドライブ';
  const roots = [
    { scopeId: 'a', root: '/home/me/vaults/notes' },
    { scopeId: 'b', root: '/home/me/vaults/notes-work/' },
    { scopeId: 'nested', root: '/home/me/vaults/notes/projects/inner' },
    { scopeId: 'win', root: 'C:\\Users\\me\\Vault' },
    // Node gives a mapped network drive's folder as the share it maps (#929).
    { scopeId: 'nas', root: '\\\\nas\\share\\Vault' },
    { scopeId: 'mac', root: drive.normalize('NFD'), prefix: 'contents/team' },
  ];
  const cases: [written: string, from: string | undefined, vault?: string, path?: string][] = [
    ['wiki/a.md', 'a', 'a', 'wiki/a.md'],
    ['./wiki/../journal/b.md', 'a', 'a', 'journal/b.md'],
    ['../notes-work/c.md', 'a', 'b', 'c.md'],
    ['/home/me/vaults/notes-work/c.md', undefined, 'b', 'c.md'],
    ['/home/me/vaults/notes/projects/inner/d.md', undefined, 'nested', 'd.md'],
    ['c:/users/me/vault/wiki/e.md', undefined, 'win', 'wiki/e.md'],
    ['//nas/share/Vault/notes/a.md', undefined, 'nas', 'notes/a.md'],
    ['//NAS/Share/vault/notes/a.md', undefined, 'nas', 'notes/a.md'],
    ['notes/../b.md', 'nas', 'nas', 'b.md'],
    [`${drive}/資料.pptx`, undefined, 'mac', 'contents/team/資料.pptx'],
    // Outside every vault, a vault's own folder, or relative with no vault to read it from.
    ['/etc/passwd', undefined],
    ['/home/me/vaults/notes', undefined],
    ['/home/me/vaults/notesx/a.md', undefined],
    ['//nas/share/Other/a.md', undefined],
    ['//nas/share/Vault', undefined],
    ['wiki/a.md', undefined],
    ['../../../../../etc/passwd', 'a'],
    ['../../outside.md', 'a'],
  ];
  for (const [written, from, scopeId, path] of cases)
    assert.deepEqual(
      locatePath({ path: written }, roots, from),
      scopeId && { scopeId, path },
      `${written} from ${from}`,
    );
  // The line it points at goes with it.
  assert.deepEqual(locatePath({ path: 'wiki/a.md', line: 3 }, roots, 'a'), {
    scopeId: 'a',
    path: 'wiki/a.md',
    line: 3,
  });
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

test("a relative path is looked for where its writer works, then in the workspace's other folders, then as the end of a file's path", () => {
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
  // A name, or the tail of a path, is a file whose path ends with it in whole names.
  for (const [file, written, matches] of [
    ['wiki/topic.md', 'topic.md', true],
    ['knowledge/wiki/topic.md', 'wiki/topic.md', true],
    ['topic.md', './topic.md', true],
    ['wiki/my-topic.md', 'topic.md', false],
    ['wiki/topic.md', '../topic.md', false],
  ] as const)
    assert.equal(endsWithWritten(file, written), matches, `${written} in ${file}`);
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
