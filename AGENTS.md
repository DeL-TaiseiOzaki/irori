# irori contributor contract

irori is the independent Electron / React / TypeScript desktop IDE/ADE. It owns
note editing, knowledge and Drive connections, and execution of local CLI
agents. `irori-extention` ended development on 2026-09-18 and remains a readable
design reference; new VS Code compatibility work belongs in irori.
`irori-templete` is the recommended main-KB repository template under development. Keep each
repository's changes and Git history separate. What ships, as `scripts/release-policy.ts`
decides, does not name irori-templete or restate its rules: it cites irori's own decisions,
and how irori relates to the template is written in `docs/`, so a template change never
needs a release.

Within `dev-irori`, follow the [workspace contract](../AGENTS.md); shared agent
skills and runtime configuration live at the workspace root. Load only the
context needed for the task:

- Current features: the [user guide](website/docs/content/en/index.md), whose pages are the only place they are described (the README stays an introduction); running from source and verification: [development guide](docs/DEVELOPMENT.md).
- Resuming development or checking completion: [HANDOFF](docs/HANDOFF.md)
  (the threads still open), the newest [release notes](docs/releases/) and the
  actual Git diff. [STATUS](docs/STATUS.md) says where each kind of record is kept.
- Host or architecture changes: [initial host decision](docs/decisions/001-initial-host.md).
- Product behavior: relevant [decisions](docs/decisions/) and
  [acceptance backlog](docs/ACCEPTANCE.md). The initial specifications in
  `../docs/irori/` are historical; current decisions and implementation records
  take precedence.

For every new feature, create a dedicated branch from the current integration
branch before implementation. Verify the change, commit and push the feature
branch, then open a pull request targeting `main`. Do not commit or push new
features directly to `main`; leave the PR open unless merging is authorized.
This supersedes older handoff wording about direct commit/push authorization.

`main` and the published preview stay in step. A pull request that changes what
ships, as `scripts/release-policy.ts` decides, advances the version in
`package.json` and `package-lock.json` past the latest published preview. It also
adds `docs/releases/<version>-preview.1.md`; CI enforces both. After merging such
a change, publish it as [DISTRIBUTION](docs/DISTRIBUTION.md) describes, or tell
the owner why it is not published. Within three minutes of any merge to `main`,
check that its push started `publish.yml`: GitHub can lose a push, and the
catch-up schedule runs hours late. If none started, dispatch `publish.yml` on
`main` (owner request, 2026-12-07). The owner has authorized agents to publish
previews after an authorized merge. Signing identities, notarization, non-preview
releases and account changes still need separate authorization.

A change's record is its release notes when it ships and its pull request when it
does not; the pull request also carries the implementation detail the next
developer needs. Do not add a per-change entry to STATUS or HANDOFF: change
HANDOFF only when a thread opens or closes. Do not commit a record of a
publication: the release, its **Exact package** section and the drift check hold
it, so report the checks after a merge to the owner instead.

Words irori gives a CLI agent — request preambles, sub-agent definitions,
hook notices, refusal reasons — live in [prompts/](prompts/README.md), one file
per situation. Code imports them from there instead of writing its own; a new
situation adds a file and a row to that README.

Keep filesystem/process operations behind `src/domain/types.ts`'s `HostAPI`.
Never expose raw IPC, Node access or shell execution to document content.
Use disposable KBs for mutation tests. Keep credentials, provider transcripts
and machine paths out of tracked evidence.

For a change to a screen, a component or a style:

1. Read [UI-DESIGN](docs/UI-DESIGN.md) first; it is the one basis for the interface.
2. Take a colour, a spacing, a font size and a radius from a token, never written out;
   `npm run check:design` (part of `npm test`) fails otherwise.
3. Afterwards, open the changed screen in the real app and look at screenshots of it.

Test as much as the change calls for, not everything each time. For code changes, run
`npm run typecheck`, `npm run format:check` and the unit files near the change: those
that import the changed file, or a file that imports it. For renderer
changes, also run `npm run build` and the UI smokes of the areas the change touches, by name
(`npm run test:ui -- lanes git`, see [DEVELOPMENT](docs/DEVELOPMENT.md#verification)).
Run the whole `npm test` when a change reaches everything, such as a dependency, and the
whole `npm run test:ui` when it reaches the shell, layout or styles every screen shares.
The pull request's CI builds and runs every unit file and every smoke; merge only after it passes.
Documentation-only changes need link and diff checks. Real provider tests use the user's existing CLI account and
may consume its allowance; run them only when agent execution testing is
authorized. Do not bypass provider permissions or modify authentication to
make a test pass. Mocks and model-API chat cannot substitute for a real local
CLI acceptance test.

For a new or changed test or UI smoke, read [TESTING](docs/TESTING.md) first: one test
for each behaviour, at the lowest level that can show it, waiting for the thing itself and
never for a time. `tests/test-rules.test.ts` (part of `npm test`) fails on what a file's
text shows of a broken rule.

Respond in Japanese; write code, identifiers, technical documents and commit
messages in English.
