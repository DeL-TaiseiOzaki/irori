# Status

Where irori's records are kept. To resume development, read [HANDOFF](HANDOFF.md)
for the threads still open, the newest [release notes](releases/), and the actual
Git state.

| What | Where |
| --- | --- |
| What irori does now | The [user guide](../website/docs/content/en/index.md) in `website/docs/`; the README is only an introduction |
| A change that ships: what changed, and how it was verified | its release notes, `docs/releases/<version>-preview.1.md`; the highest version is the latest |
| A change that does not ship (tests, documentation, CI, tooling) | its pull request |
| Implementation detail for the next developer: identifiers, what was not run | the pull request's description and the commit messages |
| Why the product behaves as it does | [decisions](decisions/) |
| What was published: source commit, CI run, files and digests | the GitHub release, whose **Exact package** section `release.yml` writes ([DISTRIBUTION](DISTRIBUTION.md)) |
| Threads still open, and what to check next | [HANDOFF](HANDOFF.md) |
| Gates that need a device, an account or the owner | [ACCEPTANCE](ACCEPTANCE.md) (kept since 0.1; older rows may be out of date) |
| Everything recorded up to 0.3.45 | [STATUS-HISTORY](STATUS-HISTORY.md) and [HANDOFF-HISTORY](HANDOFF-HISTORY.md) |

## How the records are kept

Until 0.3.45 every change added an entry at the top of both this file and
HANDOFF, beside its release notes, and a second pull request wrote its
publication back. The two files grew to about 670 KB, any two pull requests
open at once conflicted at their first lines, and from November to 0.3.45 over
a third of the commits on `main` touched nothing else. From 0.3.46:

- A change's record is its release notes when it ships and its pull request
  when it does not. Neither this file nor HANDOFF gains an entry per change.
- HANDOFF changes only when a thread opens or closes: work handed over
  unfinished, a question for the owner, a follow-up the owner asked to keep.
- A publication is not written back. The release, its **Exact package**
  section and the drift check record it; the checks after a merge are reported
  to the owner instead of committed.

The [contributor contract](../AGENTS.md) holds the same rule.
