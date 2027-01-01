# Tests

irori's tests are a list of behaviours. Each behaviour that a person, or another part of
irori, relies on has one check, at the lowest level that can show it. This note is the
rule for adding, changing and removing a test. The commands are in
[DEVELOPMENT](DEVELOPMENT.md#verification); what a change has to run is in the
[contributor contract](../AGENTS.md).

## Where a check goes

| Level  | Files                                                                                   | Holds                                                                                              |
| ------ | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Rule   | `tests/*.test.ts` on `src/domain`, `src/editor` and other pure code                     | What is accepted, refused or derived.                                                              |
| Host   | `tests/*.test.ts` with a service on a disposable folder, a stand-in CLI, a local server | What is written, started, sent and kept.                                                           |
| Window | `scripts/*-ui-smoke.ts`, the built app driven by Playwright                             | What only a window shows: that a rule reaches the screen, focus and keys, layout, a restart's end. |

- A rule is tested once, where it is decided. A smoke shows one case of it reaching the
  window, not its table again.
- A check that needs the window only because its rule sits inside a component stays in
  its smoke until the rule is taken out as a function. Say so in the pull request instead
  of copying the rule into a test.

## One behaviour, one test

- The title is the behaviour, as a sentence someone could dispute: "a name that differs
  only in case is the same name", not the function's name. No two tests share a title.
- The cases of one rule stand side by side in one test, as a table or a loop, and a
  failure names its case. Keep every case on a boundary and every case that came with a
  fix; name the issue beside it.
- Before adding a test, look for the behaviour (`grep -rn "<its words>" tests scripts`).
  If a test holds it, add the case there.
- Before removing a test, open the test that is to hold its behaviour and read the
  assertion. A title is not enough.
- A check of how much work is done (the `*-host-load` tests and their like: reads, walks,
  requests, processes counted) guards a slowdown that was fixed. It stays even when it
  looks like a detail.
- No test reads the source's text to learn what irori does. The exceptions check a
  contributor's rule on files: `release-policy`, `desktop-ci`, `design-values`,
  `test-rules`, and in `prompts` the test that every prompt file is in the index.

## Waiting

- Wait for the thing itself: a role on screen, a file's content, a process's end. Never
  for a time. To show that nothing happened, do the next action and assert the state then.
- A smoke takes `expect`, `firstWindow`, `quit` and `skip` from `tests/fixtures/smoke.ts`.
  Its deadline is 30 seconds, for a disk or a machine that others keep busy. A wait gets a
  longer one of its own only with the reason beside it.
- What the window asks irori for is held, refused or answered through
  `tests/fixtures/window-requests.ts`, not raced.
- In a unit test a poll steps in 50 ms or less, inside a loop with a deadline.
- The waits by the clock that remain are listed with their reasons in
  `tests/test-rules.test.ts`, which fails on one that is not.

## What a test brings

- Everything it needs: a disposable vault, stand-in CLIs, its own Git configuration
  (`./fixtures/own-git-config`), a local relay or SSH server. No network, no account.
- A skip depends on the machine and says why. A smoke skips with `skip(reason)`, and the
  runner shows it apart from the passed ones.
- Nothing of the machine decides a result: not its screen (`firstWindow` gives the window
  one width, and a step about a narrow window sets that width itself), its umask, its time
  zone, its system trash or the person's own Git settings.
- `npm run test:agents` and `npm run test:lifecycle` use real provider accounts and are
  not part of this list; the contributor contract says when they run.

## Running

`npm test` runs every unit file; `npm run test:ui` every smoke, one after another, and
`npm run test:ui -- lanes git` the ones named. The runner ends a smoke that passes ten
minutes and reports each as `ok`, `skip`, `FAIL` or `TIME`. CI runs the smokes in three
groups; `tests/desktop-ci.test.ts` holds every smoke to exactly one group.

## Known reaches

A few tests reach where they should not, because the other way needs a change in `src/`:

- `tests/vault-command.test.ts` sets the private `ownTurns` of `AgentService` to reach the
  limit of turns an agent may take by itself.
- `tests/search-host-load.test.ts` and `tests/search-index.test.ts` replace the private
  `read` of `SearchService` to count reads.
