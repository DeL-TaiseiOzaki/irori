import test from 'node:test';
import assert from 'node:assert/strict';
import { catchUp, resolveRun, type Api, type Git } from '../scripts/release-source';

const repo = 'owner/irori';
const head = 'a'.repeat(40);
const testMerge = 'b'.repeat(40);
const merged = 'c'.repeat(40);
const pushed = 'd'.repeat(40);
const earlier = 'e'.repeat(40);
const treeOfMerge = 'tree-of-merge';
const movedOn = 'tree-before-main-moved';

const packages = (sha: string, ...others: string[]) =>
  ['linux-x64', 'win32-x64', 'darwin-arm64'].map((platform, index) => ({
    name: `unsigned-irori-${platform}-${others[index] ?? sha}`,
    expired: false,
  }));
const passed = {
  status: 'completed',
  conclusion: 'success',
  path: '.github/workflows/app.yml',
  head_repository: { full_name: repo },
};

/**
 * GitHub and Git as a merged pull request leaves them. Run 1 is the pull request's own, which
 * built `testMerge`; run 2 is main's own of `pushed`, a direct push; run 3 is main's own of
 * `merged`, started by hand. `mainRuns` is what GitHub lists for the commit on main.
 */
interface Changes {
  run?: object;
  artifacts?: object[];
  builtTree?: string;
  onMain?: boolean;
  mainRuns?: object[];
}
function fixture(changes: Changes = {}) {
  const runs: Record<string, object> = {
    '1': { ...passed, event: 'pull_request', head_sha: head },
    '2': { ...passed, event: 'push', head_sha: pushed },
    '3': { ...passed, event: 'workflow_dispatch', head_sha: merged },
  };
  const built: Record<string, string> = { '1': testMerge, '2': pushed, '3': merged };
  const pull = {
    number: 7,
    merged_at: '2026-10-12T00:00:00Z',
    base: { ref: 'main' },
    head: { sha: head },
    merge_commit_sha: merged,
  };
  const api: Api = (path) => {
    const run = /^repos\/owner\/irori\/actions\/runs\/(\d+)(\/artifacts.*)?$/.exec(path);
    if (run)
      return run[2]
        ? { artifacts: changes.artifacts ?? packages(built[run[1]]) }
        : { ...runs[run[1]], ...changes.run };
    // GitHub lists the pull request for every commit of its branch and for its merge.
    if (new RegExp(`^repos/${repo}/commits/(${head}|${earlier}|${merged})/pulls$`).test(path))
      return [pull];
    if (path === `repos/${repo}/commits/${pushed}/pulls`) return [];
    if (path === `repos/${repo}/git/commits/${testMerge}`)
      return { tree: { sha: changes.builtTree ?? treeOfMerge } };
    if (path.includes('event=pull_request') && path.includes(`head_sha=${head}`))
      return { workflow_runs: [{ id: 1 }] };
    if (path.includes('branch=main')) return { workflow_runs: changes.mainRuns ?? [] };
    throw new Error(`Unexpected ${path}`);
  };
  const git: Git = (...args) => {
    if (args[0] === 'merge-base') {
      if (changes.onMain === false) throw new Error('not an ancestor');
      return '';
    }
    if (args[0] === 'rev-parse')
      return args[1] === `${merged}^{tree}` ? treeOfMerge : 'tree-of-push';
    throw new Error(`Unexpected git ${args.join(' ')}`);
  };
  return { api, git };
}

test("A preview is published from the merged pull request's run of the same tree, or from main's own run", () => {
  const { api, git } = fixture();
  for (const [run, source] of [
    ['1', { commit: merged, built: testMerge, tree: treeOfMerge, pullRequest: 7 }],
    ['2', { commit: pushed, built: pushed, tree: 'tree-of-push', pullRequest: undefined }],
  ] as const)
    assert.deepEqual(resolveRun(repo, run, api, git), source);
});

test('A run that did not build and test exactly what main holds is refused', () => {
  for (const [run, changes, message] of [
    // main moved between the run and the merge: nobody tested the source main received.
    ['1', { builtTree: movedOn }, /main changed after the run/],
    ['1', { run: { head_sha: earlier } }, /no pull request merged into main/],
    ['1', { onMain: false }, /is not on main/],
    ['1', { run: { conclusion: 'failure' } }, /did not succeed/],
    ['1', { run: { status: 'in_progress' } }, /not completed/],
    ['1', { run: { path: '.github/workflows/website.yml' } }, /not a verify and package run/],
    ['1', { run: { head_repository: { full_name: 'fork/irori' } } }, /outside owner\/irori/],
    ['1', { artifacts: [] }, /one commit, found 0/],
    ['1', { artifacts: packages(testMerge, pushed) }, /one commit, found 2/],
    [
      '1',
      { artifacts: packages(testMerge).map((item) => ({ ...item, expired: true })) },
      /one commit, found 0/,
    ],
    ['2', { artifacts: packages(merged) }, /not its own commit/],
  ] as [string, Changes, RegExp][]) {
    const { api, git } = fixture(changes);
    assert.throws(() => resolveRun(repo, run, api, git), message);
  }
});

// GitHub dropped the push of a merge and no workflow started for it (2026-12-07, irori 0.3.32).
test("Catching up on a dropped push publishes from the pull request's run or main's own, waits for a run that is going, builds what never ran and stops at a failure", () => {
  const own = { id: 3, event: 'workflow_dispatch', status: 'completed', conclusion: 'success' };
  const going = { id: 4, event: 'push', status: 'in_progress', conclusion: null };
  const failed = { id: 5, event: 'push', status: 'completed', conclusion: 'failure' };
  const pullRequest = { id: 6, event: 'pull_request', status: 'completed', conclusion: 'success' };
  for (const [says, commit, changes, action, run] of [
    ["the pull request's run", merged, {}, 'publish', '1'],
    ["main's run, main having moved", merged, { mainRuns: [own] }, 'publish', '3'],
    ['a direct push', pushed, { mainRuns: [{ ...own, id: 2 }] }, 'publish', '2'],
    ["main's run going", merged, { mainRuns: [going] }, 'wait'],
    ['going after a failure', merged, { mainRuns: [failed, going] }, 'wait'],
    ['nothing ran', merged, { mainRuns: [] }, 'build'],
    // Only main's own runs count here; a pull request's run was already considered.
    ["another pull request's run", merged, { mainRuns: [pullRequest] }, 'build'],
    ['a failure', merged, { mainRuns: [failed] }, 'stop'],
    ['no packages', merged, { mainRuns: [own], artifacts: [] }, 'stop'],
  ] as [string, string, Changes, string, string?][]) {
    const { api, git } = fixture(changes.mainRuns ? { builtTree: movedOn, ...changes } : changes);
    const next = catchUp(repo, commit, api, git);
    assert.equal(next.action, action, says);
    assert.equal(next.action === 'publish' ? next.run : undefined, run, says);
  }
});
