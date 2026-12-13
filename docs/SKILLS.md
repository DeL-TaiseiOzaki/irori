# KB-declared skills

Date: 2026-09-16. A knowledge base can carry its own procedures, and the person
running an agent can choose one for a turn. This is the irori side of D9 in
`irori-templete`'s `docs/decisions/001-kb-structure.md` (open as
[pull request 1](https://github.com/DeL-TaiseiOzaki/irori-templete/pull/1) at
this date), which declines to duplicate the same skill into one directory per
CLI.

Extended 2026-09-21 with three techniques borrowed from teamai-cli after the
[reassessment](../../irori-extention/docs/research/teamai-cli-evaluation.md)
declined the tool itself: a reach check in the spirit of `teamai doctor`, a
retirement marker in place of its `.removed` tombstone, and role × project
scopes in place of its `manifest/roles.yaml` and `manifest/projects.yaml`.
Each is described in its own section below.

Revised 2026-12-13 (0.3.47,
[ADR 090](decisions/090-the-schema-a-folder-already-has.md)): irori runs Claude
Code, Codex and the Antigravity CLI only, and reads the skills a folder already
keeps in `.claude/skills` and `.codex/skills` beside `.agents/skills`. OpenCode,
Pi and Hermes Agent were retired; where a dated passage below names them, it is
a record of that date.

## Where skills live

`.agents/skills/<name>/SKILL.md`, in the KB's schema layer, is where irori
writes a new skill. The directory is the provider-neutral location Codex reads
as repository-scope skills and the Antigravity CLI reads as workspace skills,
following the Agent Skills convention, so a KB that declares skills there works
in irori and outside it without a second copy.

Corrected 2026-09-21: this paragraph previously said claudian used the same
directory as its vault store. It does not — it reads `.claude/skills` and
`.claude/commands` (`src/providers/claude/storage/SkillStorage.ts`,
`SlashCommandStorage.ts` at version 2.3.1), and `.agents` appears nowhere in its
source. The directory is still the right one, on the evidence above, but a KB's
skills are not visible to claudian without a second copy there. irori does not write into it, generate per-runtime stubs, or change a
native CLI's own skill configuration. (Since 0.3.47 irori reads `.claude/skills`
and changes a skill kept there when the person edits it in the Schema settings;
it still makes no skill there.)

Since 0.3.47 a skill is also read where a CLI keeps its own
([ADR 090](decisions/090-the-schema-a-folder-already-has.md),
`skillRoots` in `src/domain/schema-sources.ts`): a folder registered as a Vault,
a Container or a Corpus often has skills written for one CLI before irori saw
it.

| Skill folder | Read by itself by | Reading rule |
| --- | --- | --- |
| `.agents/skills/<name>` | Codex, Antigravity CLI | Agent Skills: `name` matches the folder, `description` required |
| `.claude/skills/<name>` | Claude Code | Claude Code's: the folder names the skill whatever `name` the front matter gives, front matter is not required, and without a `description` the first line that says something describes it |
| `.codex/skills/<name>` | Codex | Agent Skills |

- **One list.** The composer, the Schema settings, a run that names a skill and
  the reach view read all three folders. A name in several is one skill, taken
  from the first of `.agents/skills`, `.claude/skills`, `.codex/skills` that
  holds a package of it, a retired or unreadable one too. A folder without a
  `SKILL.md` or a `RETIRED.md` takes no name.
- **Every CLI gets every skill as its own.** A package in a folder the CLI does
  not read is given the way that CLI takes skills, with the shared Schema's
  skills (below, and [HARNESSES](HARNESSES.md#schema-sources-adr-090)): links
  for Claude Code, links in an extra skill root for Codex, copies in an added
  workspace folder for the Antigravity CLI. A name the CLI's own folder has is
  left to the CLI.
- **The words name them too.** A skill given from `.claude/skills` or
  `.codex/skills` is also listed in the folder's Schema words with where it is
  kept (`prompts/folder-schema.ts`), so a CLI that refused it still hears of it
  and an agent that changes it changes the original, not a copy.
- **Nothing is moved.** irori does not tidy a Schema into one place: a skill is
  edited, renamed and deleted in the folder it is in.

Since 0.2.33, irori gives Claude Code the skills of `.agents/skills` itself
([ADR 049](decisions/049-skills-for-claude-code.md)), and since 0.3.47 those of
`.codex/skills` too. Each Claude Code run that
irori starts gets a folder of links in irori's data directory,
`.claude/skills/<name>` pointing at each skill folder. irori passes that folder
to Claude Code as an additional directory and removes it when the run ends.
Nothing is written into the KB.

A package declares YAML front matter and instructions, following the skill shape
described in [OpenAI's skill documentation](https://learn.chatgpt.com/docs/build-skills):

```markdown
---
name: distill
description: Files yesterday's journal entries into the library.
---

Only ever append.
```

In `.agents/skills` and `.codex/skills`, `name` must match the directory, which
is lowercase letters, digits and hyphens, and `description` is required. In
`.claude/skills` the directory is the name and both keys may be absent, as
above. `description` is at most 1024 characters, the Agent Skills limit, and appears
beside the name in the picker. A longer one does not stop the skill from
loading: irori cuts it to 1024 characters, as Codex does in its own list, and
marks the skill 要確認 in Schema settings with the length it found. Quoted and
folded YAML scalars are accepted; additional metadata may be structured and,
apart from the `roles` and `projects` keys below, is not interpreted by irori.
The whole file is at most 16 KiB in UTF-8, and at most 50 packages are listed
across the three folders.

## What the user sees

With a KB selected, the composer shows a skill selector beside the agent
selector, defaulting to なし. It appears only when that KB declares at least one
skill. Choosing one and sending prepends its instructions to the request, states
that they come from this KB's schema layer at a named path, and leaves the
user's own words last. The prompt tells every harness to resolve relative paths
in those instructions from that skill's package directory. The conversation
records which skill ran.

The selector is one of the window's items
([ADR 059](decisions/059-the-window-shows-the-work.md)): on from the start, and
turned off under 設定 → 表示 → 画面に出すもの, after which no skill goes with a
request. 到達確認, on the vault's home under Schema, opens the reach view
described below; the composer had the same button until 0.2.62. When some
skill names a role or a project, 役割 and プロジェクト selectors appear before
the skill selector and narrow it to the reader's own choice. A retired skill is
named under the composer with the date and reason the KB recorded.

A package that cannot be read is named under the composer with the reason,
such as `description: Invalid input: expected string, received undefined`,
rather than dropped, so a skill that stops appearing has a visible reason. A directory without a
`SKILL.md` is not a skill and is not an error.

The list is read again when the active space changes and when a run settles,
because an agent can write a skill during a session. Skills belong to the space
that declares them: switching spaces replaces the list and clears the choice,
and a run naming a skill the space does not declare fails instead of running
without it.

## Schema settings

Added 2026-09-27. The brain panel's Schema section no longer shows the raw file
tree first. It lists four groups, each with an add (+) action, and selecting an
item opens a form on the stage (`src/app/SchemaSettings.tsx`):

| Group | Files behind it | Form |
| --- | --- | --- |
| 指示 / Instructions | `AGENTS.md` at the brain's root, and `AGENTS.md` in any knowledge folder (labelled by the folder); since 0.3.47 also a `CLAUDE.md`, `.claude/CLAUDE.md` or `GEMINI.md` the folder has | Markdown body; a new one picks the root or a knowledge folder without one, and is an `AGENTS.md` |
| スキル / Skills | `<skill folder>/<name>/SKILL.md` and the package's other files, in `.agents/skills`, `.claude/skills` or `.codex/skills`; one kept in a CLI's own folder carries that folder's name (`.claude`, `.codex`) | Name (the `skillName` rule; renaming renames the folder, within the skill folder it is in), description, instructions, and attached files: add by name and text or import a text file from disk, edit, delete. A new skill goes to `.agents/skills` |
| ルール / Rules | `.claude/rules/*.md` and, since 0.3.47, `.agents/rules/*.md` | File name and Markdown body. A new rule goes to `.claude/rules` |
| フック / Hooks | the `hooks` key of `.claude/settings.json`; since 0.3.47 `.codex/hooks.json` and `.agents/hooks.json` are named with the CLI that runs them | Event (Claude Code's `PreToolUse` … `PreCompact`), optional matcher, command. A CLI's own hook file opens as a file |

Storage is unchanged: each setting stays an ordinary file in the KB, versioned
by Git as before. The folder icon in the Schema heading (ファイルとして表示 / Show
as files) switches back to the file tree, so nothing becomes unreachable.
Retired skills are listed with a 退役 badge and open their `RETIRED.md`; a
package that cannot be read is listed with a 要確認 badge. Every item has a
delete action behind a confirmation.

The form writes `SKILL.md` with `name`, `description` and the instructions and
keeps every other front matter line (`metadata` roles and projects, a licence,
comments) as written (`writeSkillText` in `src/domain/schema-settings.ts`). A
description is written as a plain YAML scalar when that reads back unchanged and
double-quoted otherwise. A hook edit replaces only `hooks` in
`.claude/settings.json`, keeps every other key in its place, and writes 2-space
JSON; a malformed `hooks` value is reported, not overwritten. Hooks of another
`type` than `command` are listed but edited as a file. Hooks are written in
Claude Code's shape. Claude Code runs them itself, and irori runs them with the
same meaning for every other CLI ([ADR 058](decisions/058-every-schema-setting-reaches-every-cli.md),
[HARNESSES](HARNESSES.md#schema-reach-adr-058)). The hooks of
`.codex/hooks.json` and `.agents/hooks.json` are run by their own CLI alone:
each is written against that CLI's events, tool names and input, so irori names
the file and does not run it for another CLI
([ADR 090](decisions/090-the-schema-a-folder-already-has.md) decision 7). Under
Rules and Hooks, the settings say how each reaches every CLI. The list is
not every setting that runs code: `env` and `apiKeyHelper` in
`.claude/settings.json`, `.mcp.json`, `.codex/config.toml` and a connected
folder's `.claude` run too. The Hooks group says so, and when a vault's ones change
irori lists them for the person to confirm before an agent runs.

All reads and writes go through four `HostAPI` methods: `schemaSettings`,
`readSchemaFile`, `writeSchemaFile` and `moveSkill` (`src/host/schema-settings.ts`).
They accept only the paths `settingKind` names — the ones above, a CLI's own
hook file excepted, and within a
skill package plain names at most four levels deep, never hidden and never
`RETIRED.md` — in the layer each belongs to, inside the brain. No folder on the
way or the file itself may be an alias, except a folder linked to a folder of
the same name elsewhere in the brain's Schema, such as `.agents/skills` linked
to `.claude/skills` ([ADR 079](decisions/079-skills-linked-within-the-schema.md));
a package that is itself such a link is renamed or deleted where it is kept.
A replacement or deletion carries the
hash of the bytes the form read, so a file changed meanwhile is never
overwritten. Changes wait, like note operations, while the brain's AI runs, a
Git operation is in progress or a connection is being prepared; the forms are
disabled then.

### On the irori agent

Since 0.1.50 the irori agent's screen shows the same settings for its own
folder ([YOUR-AI](YOUR-AI.md)): the same groups, forms, add and delete actions
and the ファイルとして表示 toggle, which shows the folder read-only, including
the vault sub-agent definitions irori writes. The four methods take the
irori agent's id as the scope. The service resolves where a scope's files are
through a `SchemaFolder` (`src/host/schema-folder.ts`): a vault's checkout
through the file service, or the irori agent's folder through
`YourAiService.schemaFolder`, which confines every path to the folder's real
path and marks links. The same `settingKind` paths, alias checks and hashes
apply. Two differences: only the root `AGENTS.md` counts as instructions (the
folder has no knowledge folders), and that file cannot be deleted, since it
marks the folder as set up. Its skills are listed from its own `.agents/skills`
by the same reader as a vault's (`readFolderSkills`), and changes wait while
the irori agent runs.

### Shared Schema and Settings → Schema

Since 0.1.80 ([ADR 027](decisions/027-shared-schema.md)) **設定 → Schema**
opens one dialog with every Schema: the shared Schema (共通), the irori agent's
and, while vault agents are on, each vault's of the workspace, edited with
the same forms (`src/app/SchemaDialog.tsx`). The shared Schema is the folder
`.irori/shared/` inside the irori agent's folder (`YourAiService.sharedFolder`),
with `AGENTS.md`, `.agents/skills/` and, since 0.2.26
([ADR 048](decisions/048-shared-schema-settings-and-irori-agent-files.md)),
`.claude/rules/` and `.claude/settings.json` hooks. The four methods take the
fixed `sharedSchemaId` as its scope.

irori puts the shared instructions and each shared skill's name, description
and file first in every agent's request (`prompts/shared-schema.ts`). A
vault's composer offers the shared skills after its own, marked (共通); its
own skill wins a name both have, and a run naming a skill its Schema lacks
takes the shared one.

No CLI reads the shared Schema's folder, so irori also gives each one the
shared skills as skills of its own (`givenSkillReach` in
`src/domain/schema-reach.ts`): Claude Code links in an added folder
([ADR 049](decisions/049-skills-for-claude-code.md)), and since 0.2.84
([ADR 066](decisions/066-shared-skills-are-every-clis-own.md)) Codex a folder
of links as an extra skill root (`skills/extraRoots/set`) and the Antigravity
CLI copies in an added workspace folder. For those two the folder is
`given-skills/<conversation>/.agents/skills` in irori's data directory, removed
when the run ends. Since 0.3.47 the same folders carry the vault's own skills
kept where the CLI does not read them. A shared skill whose name the vault's
own skills have, in any of the three skill folders, is not given. A vault on an
SSH host gets no shared Schema yet.

## Roles and projects

A skill can say who it is for. The Agent Skills specification reserves
`metadata` for "additional properties not defined by the Agent Skills spec" as
a map from string keys to string values
([specification, `metadata` field](https://agentskills.io/specification)),
and a harness ignores keys it does not know there: Codex reads only
`metadata.short-description` (`codex-rs/skills/src/parser.rs` at
`rust-v0.155.1`). irori reads two keys:

```markdown
---
name: promote
description: Opens a promotion pull request.
metadata:
  roles: editor, maintainer
  projects: thesis
---
```

`roles` and `projects` are names separated by commas or spaces, following the
specification's string values; a YAML list is tolerated. A name is letters,
digits, `-` and `_`, at most 64 characters and at most 20 per key, so Japanese
role names are ordinary. A skill without either key is for everyone.

The reader's own role and project are chosen per KB in the composer and kept
in the device record (`device-settings.json`, `skillAudiences` keyed by scope
ID), never in the KB. The rule is teamai's unfiltered fallback: a reader who
chose nothing sees every skill; one who chose a role sees the skills naming it
plus the unscoped ones, and a project narrows independently in the same way. A
choice that hides the selected skill clears the selection, so a hidden skill is
never sent. The narrowing is a view, not a permission: a queued message naming a
skill outside the reader's choice still runs, because the KB declares it.

teamai resolves a member's namespaces as the union of role and project
namespaces from two manifests (`docs/usage-guide.md`, "Multi-project", at
v0.24.0). irori keeps the vocabulary and the union but puts the declaration on
the skill, so the layout stays `.agents/skills/<name>/SKILL.md` and native
discovery is untouched.

## Retirement

A skill removed from a KB used to just stop being listed; nobody downstream
learned that it was retired on purpose, and a personal copy of the name went on
being found. teamai records a removal as a name in `<type>/.removed`, a
newline-separated list its next pull deletes from every machine
(`src/resources/base.ts` at v0.24.0). irori's marker says more and asks nothing
of other machines:

```markdown
---
retired: 2026-09-21
reason: Folded into journal, which now carries the same steps.
replacement: journal
---

A longer explanation may follow; irori does not read it.
```

`<skill folder>/<name>/RETIRED.md` replaces the package's `SKILL.md`, which is
deleted. `retired` is a date, `reason` is at most 400 characters, and
`replacement` is an optional skill name. The file must not declare `name` or
`description`, so that no tool takes the marker for a skill. The rule was made
for Pi, which irori ran until 0.3.47 and which discovers a nested Markdown file
under `.agents/skills` as a skill once its front matter carries a non-empty
`description`; Codex and Claude Code read only `SKILL.md`. A marker that
carries either key is reported as a problem, as is a package that keeps both files; neither is offered or retired.

irori honours the marker in three places: the composer names the retired skill
with its date, reason and replacement; a run — selected or queued — that names
it fails with that sentence instead of "no such skill"; and the reach view
flags a personal copy that still carries the retired name. irori reads markers
and never writes one. They are written by the KB's own contract or skills, or
by the user, so the schema-layer property in `tests/harnesses.test.ts` and
`scripts/real-agents.ts` still holds.

## Reach

irori delivers the selected skill in the request to every harness, so a skill
always reaches the agent the user chose. The reach view answers a different
question, the one `teamai doctor` asks of the directories it synced: would each
CLI find the KB's skills on its own — for an agent invoking one unprompted, and
for the same KB opened outside irori — and would a same-named skill at user
scope hide it? That is teamai's R7 lesson: a personal skill silently shadows the
project's.

irori launches every harness with the KB root as its working directory. The
table is what each CLI does from there, with the version whose documentation or
source states it.

| Harness | The KB's skill folders it reads by itself | User-scope directories it reads | Same name in both |
| --- | --- | --- | --- |
| Codex CLI 0.155.1 (the KB's folders read again at rust-v0.177.4) | `$CWD/.agents/skills` and every directory up to the repository root (`REPO`), and the project's `.codex/skills`. Inside irori, irori links `.claude/skills` into an extra skill root (ADR 090) | `~/.agents/skills` (`USER`); `$CODEX_HOME/skills`, `~/.codex/skills` by default, deprecated but still read | Not merged; both appear in the skill selector |
| Claude Code 2.1.278 | `.claude/skills` only. Inside irori, irori links `.agents/skills` and `.codex/skills` into a folder it adds (ADR 049, checked with 2.1.295; ADR 090) | `~/.claude/skills` (personal) | Personal over project; with a linked skill this was not tried |
| Antigravity CLI 1.4.2 changelog | `.agents/skills`, with the manifests of every `.agents/` from the working directory up to the project root. Inside irori, irori copies `.claude/skills` and `.codex/skills` into a workspace folder it adds (ADR 090) | `~/.gemini/config/skills` | Not stated |

The rows of OpenCode, Pi and Hermes Agent left with 0.3.47; they and their
sources are in this file's history.

Sources, read on 2026-09-21 unless a bullet says otherwise:

- Codex: [Where Codex loads local skills](https://developers.openai.com/codex/skills)
  ("If two skills share the same `name`, Codex doesn't merge them; both can
  appear in skill selectors"), and `codex-rs/ext/skills/src/host_roots.rs` at
  tag `rust-v0.155.1` for the root list, including the deprecated
  `$CODEX_HOME/skills` root and `/etc/codex/skills` at admin scope; the same
  file at `rust-v0.177.4`, read on 2026-12-13, for the project's
  `.codex/skills` (the `skills` folder of every project configuration layer).
- Claude Code: [Choose where skills load](https://code.claude.com/docs/en/skills.md)
  and "Resolve skills that share a name" on the same page: "With `deploy` in
  both `~/.claude/skills/` and the project's `.claude/skills/`, `/deploy` runs
  the personal one". `.agents` is not among its locations. irori starts Claude
  Code through the Agent SDK with `settingSources: ['user', 'project', 'local']`
  (`src/agents/service.ts`), so personal and project skills load as in a
  terminal session.
- Antigravity CLI: the changelog `agy changelog` prints in 1.4.2, read on
  2026-10-19 (1.2.x: a `.agents/` directory's manifests load "from every
  `.agents/` directory between the working directory and the project root",
  and a directory entry loads "the same as a `.agents/skills/` folder"; global
  customizations live in `~/.gemini/config/`, the binary naming
  `~/.gemini/config/skills/`).
- teamai-cli v0.24.0: `docs/usage-guide.md`, `teamai doctor` ("`Skills
  delivered to <tool>` compares the skills your role namespaces … resolve to
  against what is on disk for each installed tool: it reports a skill that was
  never delivered separately from one that arrived unreadable").

The host reads the home directory — only there, only these directories, only
`<dir>/<name>/SKILL.md` for the names the KB declares or retired — and returns
home-relative names such as `~/.claude/skills`. No absolute path leaves the
host, and nothing is written. The renderer combines that with the table above,
which lives in `src/domain/skill-reach.ts`. Since 0.3.47 a skill kept in
`.claude/skills` or `.codex/skills` inside the KB is in the view too, with the
folder it is kept in, so that each CLI's cell follows `nativeSkillRoots`: the
CLI reads it there, or irori gives it. Enterprise and admin scopes
(`/etc/codex/skills`, Claude Code's managed settings directory) are not
checked.

## Boundaries

A skill package must resolve inside its own KB's schema layer. It may be an
alias only of a package of the same name elsewhere in that layer, such as
`.agents/skills` linked to `.claude/skills` ([ADR 079](decisions/079-skills-linked-within-the-schema.md));
an alias of another package, of any other file, into another layer or out of the
KB is refused. The chosen name crosses the
`HostAPI` boundary as a validated skill name, so it cannot address a path. The
instructions are stated to the agent as the KB's own contract; text captured
from `contents/` is not, and remains data.

irori supplies the same skill to whichever of Claude Code, Codex and the
Antigravity CLI is selected, because the instructions travel in the request
rather than through each CLI's discovery. Each CLI additionally finds the
package as a skill of its own, natively or from irori; irori does not
deduplicate that, and a user who selects the skill explicitly gets it once in
the prompt.

## Verification

`tests/skills.test.ts` covers front-matter parsing including BOM, CRLF, quoted and
folded values, comments, structured optional metadata, a repeated key, a name
that disagrees with its directory, UTF-8 byte limits and an empty body; roles
and projects in both string and list form, an invalid name, and the visibility
rule for each combination of declaration and choice; the retirement marker's
required fields, a marker that declares `description` or `name`, and the
notice sentence; the composed prompt ordering; the run input accepting a skill
name and refusing a path; listing against a disposable KB — ordering, a
directory without `SKILL.md`, a malformed package reported as a problem, an
unknown name refused, a retired name refused with its reason, a package with
both files reported, and a symlinked `SKILL.md` refused as an alias; packages
linked within the Schema, the whole folder or one package, listed under their
`.agents/skills` paths, while a link to another package or into Knowledge is
refused; and the
reach check against a disposable home directory, including that a retired name
found there is flagged and that no machine path leaves the host.
`tests/settings.test.ts` holds the per-KB audience record and its request
bounds.

`tests/schema-sources.test.ts` (0.3.47) covers the three skill folders in a
disposable vault: one list across them, the order a name in several is taken
in, links, retired and unreadable packages, the Claude Code reading rule against
the Agent Skills rule, the instruction files and rules of each CLI and the
words made from them, an instruction file that only leads to `AGENTS.md`, and
the settings listing, editing and moving each where it is kept while a CLI's
own hook file is refused.

`tests/harnesses.test.ts` runs a protocol fixture and asserts the
instructions, selected-note context and retained source references reach the
harness ahead of the user's request, that an undeclared skill fails the run,
and that a retired one fails with the KB's reason.
`scripts/skills-ui-smoke.ts`, in `npm run test:ui`, drives the actual picker
under a disposable home directory: option order, the unreadable package notice,
the retired notice, the role selector narrowing the list and writing only the
device record, the reach view naming `~/.claude/skills` and the retired name
without the machine path, delivery to the fixture, the recorded status, and
that a second space without skills shows no picker.

`tests/schema-settings.test.ts` covers which paths are settings, the skill form
keeping other front matter and agreeing with the host's YAML reader, hook
reading and writing with other keys kept and malformed shapes refused, and the
host service against a disposable KB: listing, hash-checked replacement,
creation with folders, rename and removal of a package, pruning emptied
folders, and refusal of other paths and of aliases leading out of the brain;
and skills linked within the Schema read, written, created, renamed and removed
where the copy is kept, a linked package refused a rename or removal, and a link
to another name or into Knowledge refused.
`scripts/schema-settings-ui-smoke.ts` drives the forms and checks the files on
disk: editing `AGENTS.md`, creating a skill with two attached files (one typed,
one imported), renaming a skill with its roles kept, creating and deleting a
rule, adding a hook beside existing settings keys, a folder's `AGENTS.md`, and
the file toggle.

## What irori does not write

irori reads `.agents/skills/` and creates it only when the person adds a skill
in the Schema settings. It likewise creates `.claude/rules/` or
`.claude/settings.json` only for a rule or hook the person adds there. It
writes in `.claude/skills/`, `.codex/skills/` or `.agents/rules/` only to change
a setting the person edits where the folder already keeps it, and never creates
`.codex/` or another tool's folder in a KB. It does not pre-create a
directory a user has not asked for. `tests/harnesses.test.ts` holds this as a
property: the KB's schema-layer entries are identical before and after a turn.
A retirement marker is likewise read and never written; the reader's role and
project stay in the device record.

A KB that another tool also writes to is left alone rather than tidied: `.claude/`
and `.claudian/`, which claudian creates in a vault when its plugin loads, are
classified as schema and simply displayed there.

That check runs through protocol fixtures, without a model (until 0.3.46 it
also drove the Pi and OpenCode adapters through real child processes). Claude
Code needs an authorized model turn, so
`scripts/real-agents.ts` (`npm run test:agents`) holds the same property there:
it records every file in the KB's schema layer with its hash before the turn,
and fails if the turn adds, removes or rewrites one. irori answers each
permission request through `canUseTool` and never persists an allow rule.

Verified on 2026-09-17 with the owner's authorization, using Claude Code 2.1.273
on its native account:

- One `real-agents.ts` turn edited its note after one granted permission. The
  schema layer was identical afterwards, and no `.claude/` directory or settings
  file appeared in the KB. The CLI keeps its session record under the user's
  home directory instead.
- A copy of the merged `irori-templete`, registered as a KB, listed its five
  skills without problems. One Claude Code turn with `journal` selected followed
  the skill and the template's daily note. The only change in the KB was the new
  entry under `Knowledge_Base/journal/`.

Codex has not been run against the new check.

## Remaining

Skills are chosen per turn from a flat list; there is no search, no per-skill
argument; editing is through the Schema settings form or the file itself. A
skill is not offered to the agent as something it may invoke on its own. Whether Codex should be given the name rather than the body, so its native
repository-scope resolution is used instead, is open.

The reach table is a statement about documented versions, not a probe of the
installed CLI: a newer Codex, Claude Code or Antigravity CLI that changes its
locations or its collision rule changes the answer without irori noticing, and
the table names the version it describes for that reason. The check reads the
user's home directory only; enterprise and admin scopes and `CODEX_HOME` set
away from `~/.codex` are not examined. A name kept differently in two CLIs'
folders is each CLI's own there: Claude Code runs its `.claude/skills/<name>`
while irori lists the `.agents/skills/<name>` of that name. Other parts of a
CLI's own Schema (`.claude/commands`, `.agents/workflows`, MCP servers) are not
read ([ADR 090](decisions/090-the-schema-a-folder-already-has.md)), and the
three skill folders were not tried on real CLIs for 0.3.47. A retirement marker is checked for shape, not for
its `replacement` existing. Roles and projects are one choice per KB and per
device; a reader with two roles chooses one at a time.
