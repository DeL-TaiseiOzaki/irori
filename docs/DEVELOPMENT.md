# Developing irori

How to run irori from a checkout, verify a change, and find the design records.
The [user guide](https://irori-ai.com/docs/en/) covers using the application; the contributor
contract is [AGENTS.md](../AGENTS.md).

## Run from source

End users should install from the [download site](https://del-taiseiozaki.github.io/irori/) instead.

Requires Node.js **24.15+ (24.x) or 26+**, npm and a desktop session. See [harness compatibility](HARNESSES.md).

```sh
git clone https://github.com/DeL-TaiseiOzaki/irori.git
cd irori
npm ci
npm run setup:electron
npm run build
npm start
```

`setup:electron` downloads the pinned Electron binary; it also helps when npm lifecycle scripts are disabled. Windows and macOS use the same commands from their own checkout.

- On a **root-owned Linux container**, use `npm run start:container` after a successful build. It explicitly disables Chromium's OS sandbox for that test environment and does not change agent permission policy. On a normal desktop, use a non-root user and `npm start`.
- A GUI display must actually be visible to you; an SSH or container shell alone will not show an Electron window. For a Linux VM, `npm run preview:vm` starts a private browser viewer of the real desktop ([VM preview](VM-PREVIEW.md)). For headless verification use `xvfb-run -a npm run test:ui`.
- If the system Node is still 20, `npm ci` prints engine warnings even though later npm scripts use the pinned local Node 24. The Vite chunk-size warning is not a build failure.

## Preview the download and documentation sites

```sh
npm run dev:website      # local preview
npm run build:website    # static output in dist-website/
```

`website/` contains the download entrance and the user guide at `/docs/ja/`
and `/docs/en/`. Both build into `dist-website/`; the desktop application does not
run in the browser. For authoring, translations and website verification, see
[the documentation website guide](../website/docs/README.md). Publication steps
are in [DISTRIBUTION](DISTRIBUTION.md).

## Verification

```sh
npm run typecheck
npm run format:check
# The unit files near a change, or all of them:
npx tsx --test tests/lanes.test.ts tests/settings.test.ts
npm test
# Type check, then the renderer and host that Electron runs:
npm run build
# Actual Electron; Linux CI needs xvfb-run -a before this command:
npm run test:ui
# Only the smokes named (scripts/<name>-ui-smoke.ts), going on past a failure:
npm run test:ui -- lanes git --keep-going
# Actual provider accounts and disposable KBs; consumes native account allowance:
npm run test:agents
npm run test:lifecycle
# Both providers through the actual UI (POSIX example):
IRORI_UI_REAL_AGENTS=1 xvfb-run -a npm run test:ui
```

A change runs the checks it reaches, as the [contributor contract](../AGENTS.md) says; the
pull request's CI runs them all. In the dev-irori workspace the module-tests skill chooses
the unit files and the smokes from the change and runs them side by side.

`npm run test:ui` runs every Electron smoke, one after another (about ten minutes on a
four-core Linux machine). While working on a renderer change, run the smokes of its area
by name; the pull request's CI runs all of them in three groups (`npm run test:ui -- 2`
runs the second). A failure stops the run unless `--keep-going` is given, and the run
ends with each smoke's result and time; a name that is not a smoke lists them all. A smoke
that can check nothing on the machine shows as skipped, and one that passes ten minutes is
ended. [TESTING](TESTING.md) has the rules for a test and a smoke.

`npm test` runs test files side by side but the tests of one file one after another, so
a file whose tests mostly wait (on processes, timers or a reconnection) sets how long the
whole run takes. Keep such a file short, or split it by subject with its fixture under
`tests/fixtures/`, as `tests/remote-hosts*.test.ts` are.

A test file that runs the installed Git imports `./fixtures/own-git-config` first, so your own
Git configuration and ignore list neither change its result nor slow it down.

`IRORI_TEST_SSH=<destination> npm test` also checks vaults on SSH hosts over a real connection to a disposable Linux machine ([SSH-HOSTS](SSH-HOSTS.md#trying-it)); without it that test is skipped and the rest stand this machine in for a host.

On PowerShell, set `$env:IRORI_UI_REAL_AGENTS="1"` and run `npm run test:ui` on the desktop. Detailed evidence goes to the ignored `test-results/`, and tests mutate only disposable directories.

## Architecture

- React renderer → typed, validated `HostAPI` → Electron preload/main. No renderer Node access, raw IPC export, remote page navigation or document script execution.
- Milkdown Crepe for the document editor, CodeMirror 6 for other text and CSV source. Markdown is authoritative; unsupported blocks stay literal in the document.
- PDF, Office and image viewing: the host hands over only the bytes of a file whose extension has a viewer, up to 100 MiB, and pdf.js, docx-preview, pptx-to-html and SheetJS draw it in the sandboxed renderer. Office output is stripped of scripts, frames and external URLs before it is shown ([viewer libraries](libraries/file-viewers.md)).
- A Node `FileService` owns canonical paths, scope ownership, portable UUID declarations, local bindings/drafts/backups, bounded lazy directory listing, watchers and version-aware writes.
- Codex uses the native app-server JSONL protocol; the Claude Agent SDK controls the installed unmodified `claude` binary. Session handles and bounded display history / pending messages persist in device data, bound to scope UUID, provider and canonical checkout root. A failed resume keeps the handle instead of silently starting a new conversation.
- A vault can live on an SSH host ([ADR 061](decisions/061-vaults-on-ssh-hosts.md), [SSH-HOSTS](SSH-HOSTS.md)): irori's own vault services run there as a *vault host*, reached through the system's `ssh`, and the main process sends each read of such a vault to its host.
- Device data lives in Electron's standard `userData` (override with `IRORI_DATA_DIR` for tests): workspace selections, and sync-folder bindings. Existing `contents` bytes are never moved or deleted by setup.

Design decisions are recorded in [ADR 001 (host)](decisions/001-initial-host.md) and [ADR 002 (release and workspace)](decisions/002-release-and-workspace.md).

## Documentation map

| Topic | Documents |
| --- | --- |
| Distribution and publication | [DISTRIBUTION](DISTRIBUTION.md) / [UPDATES](UPDATES.md) / [PACKAGING](PACKAGING.md) / [RELEASE-PLAN](RELEASE-PLAN.md) |
| Status and acceptance | [STATUS](STATUS.md) / [ACCEPTANCE](ACCEPTANCE.md) / [CHECKPOINT](CHECKPOINT.md) |
| Daily editing and records | [DAILY-WORKFLOW](DAILY-WORKFLOW.md) / [EDITING-AND-RECORDS](EDITING-AND-RECORDS.md) / [EDITOR-ASSISTANCE](EDITOR-ASSISTANCE.md) / [RECOVERY-AND-NOTE-TOOLS](RECOVERY-AND-NOTE-TOOLS.md) |
| Agents and conversations | [HARNESSES](HARNESSES.md) / [YOUR-AI](YOUR-AI.md) / [SKILLS](SKILLS.md) / [CONVERSATIONS](CONVERSATIONS.md) / [WORKSPACE-CONNECTIONS](WORKSPACE-CONNECTIONS.md) / [SSH-HOSTS](SSH-HOSTS.md) |
| Git and cloud | [GIT](GIT.md) / [CLOUD-SETUP](CLOUD-SETUP.md) / [WORKSPACE-DRIVE](WORKSPACE-DRIVE.md) / [DISTRIBUTOR-GOOGLE](DISTRIBUTOR-GOOGLE.md) |
| UI and knowledge views | [UI-DESIGN](UI-DESIGN.md) (the rules; `npm run check:design`) / [UI-DESIGN-HISTORY](UI-DESIGN-HISTORY.md) / [ADR 014 (v5)](decisions/014-ui-v5.md) / [LAYERED-EXPLORER](LAYERED-EXPLORER.md) / [ONTOLOGY](ONTOLOGY.md) / [KB-SEARCH](KB-SEARCH.md) / [NOTE-LINKS](NOTE-LINKS.md) / [KNOWLEDGE-NAVIGATION](KNOWLEDGE-NAVIGATION.md) / [TERMINAL](TERMINAL.md) |
| File viewers | [file viewer libraries](libraries/file-viewers.md) |
| Tests | [TESTING](TESTING.md) (the rules; `tests/test-rules.test.ts`) |
| Development environment | [VM-PREVIEW](VM-PREVIEW.md) / [compatibility matrix](compatibility/MATRIX.md) / [measurements](measurements/2026-09-12.md) |

To continue development, start from [HANDOFF](HANDOFF.md) and the newest [release notes](releases/); [STATUS](STATUS.md) says where each kind of record is kept. The contributor contract is [AGENTS.md](../AGENTS.md).
