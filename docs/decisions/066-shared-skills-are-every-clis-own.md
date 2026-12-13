# 066 — The shared Schema's skills are every CLI's own skills

Date: 2026-11-19. Status: owner request; implemented for 0.2.84.
Extends [ADR 058](058-every-schema-setting-reaches-every-cli.md) decision 4 and
[ADR 049](049-skills-for-claude-code.md) to Codex and the Antigravity CLI. Keeps [ADR 027](027-shared-schema.md) decision 8 (the folder's own skill
wins a name both have).

## Context

The owner asked again whether what is set in the shared Schema reaches Codex and
the other CLIs, not Claude Code alone, and asked that no part be left half
delivered, such as rules reaching a CLI while skills do not.

A check on 2026-11-19 of 0.2.82, setting by setting and CLI by CLI:

| Shared Schema setting | Claude Code | Codex | Antigravity CLI |
| --- | --- | --- | --- |
| Instructions | Words | Words | Words |
| Rules | Words | Words | Words |
| Hooks | Flag settings | irori's hooks | irori's hooks folder |
| Skills | **Skills** (links) | Listed only | Listed only |

Instructions and rules are words for every CLI, and every CLI runs the hooks.
Skills were not even: Claude Code took the shared skills as its own
skills, listed with their descriptions and run by name, while Codex and
the Antigravity CLI only heard them listed in the request with a path to read.
The folder's own `.agents/skills` those two find themselves, so a shared skill
was a lesser skill there than a vault's own: Codex could not take it as a
`$name` or `/name` skill item, and neither of the two offered it on its own.

Each of the two has a way to take more skills, read from its source:

- **Codex** (`openai/codex` rust-v0.170.0, `29eb79e`; the same method in
  rust-v0.156.0, 0.160.0, 0.165.0 and 0.167.0): the app server's
  `skills/extraRoots/set` takes folders of skill folders
  (`SkillsExtraRootsSetParams.extraRoots`). They are user-scope roots whose
  links are followed (`ext/skills/src/host_roots.rs`,
  `ext/skills/src/loader/host.rs`), and every later turn's skill catalog
  includes them (`app-server/tests/suite/v2/host_skills.rs`). It is not an
  experimental method.
- **The Antigravity CLI** ([customization discovery](https://antigravity.google/docs/customization-discovery/),
  read 2026-11-19): every workspace folder, a folder added with `--add-dir`
  among them, is searched for `.agents/skills/<name>/SKILL.md`. irori already
  relies on the same rule for its hooks folder (ADR 058).

## Decisions

1. **The shared skills are each CLI's own skills.** Beside the words, which
   stay (ADR 049 D4), irori gives the shared Schema's skills to every CLI as the
   CLI takes skills (`sharedSkillReach` in `src/domain/schema-reach.ts`):
   - Claude Code: links in an added folder (ADR 049, unchanged).
   - **Codex:** a folder of links,
     `given-skills/<conversation>/.agents/skills` in irori's data directory, set
     with `skills/extraRoots/set` before the thread starts, resumes or forks, and
     again when Codex is started once more for its hooks' trust. Links serve:
     Codex names a skill by its real path, which its `workspace-write` sandbox
     does not let it change.
   - **The Antigravity CLI:** copies of the skill folders in the same place,
     with `given-skills/<conversation>` added as a workspace folder.
   - Copies, not links, for the Antigravity CLI: its standard
     mode (`accept-edits`) changes a workspace folder's files without asking.
     Through a link it would change the shared Schema. A link inside a skill
     is copied as what it leads to; one that leads nowhere is left out.
   - *Revised by [ADR 090](090-the-schema-a-folder-already-has.md) (0.3.47):
     the table is `givenSkillReach`, and the same folders carry the skills the run's folder
     keeps where the CLI does not read them (`.claude/skills`, `.codex/skills`,
     and `.agents/skills` for Claude Code).*
2. **The folder's own skill wins.** A shared skill is not given where the
   folder's `.agents/skills` has a folder of its name, a malformed, retired or
   unlisted one too, as the CLI may still load it.
   *Revised by [ADR 090](090-the-schema-a-folder-already-has.md) (0.3.47): the
   folder's own skill wins whichever of `.agents/skills`, `.claude/skills` and
   `.codex/skills` holds it.*
3. **One place per conversation.** The folder is named by the conversation, not
   the run, so a skill's place is the same on every run of it. It is made
   afresh for each run.
4. **Nothing is written into a vault or the irori agent's folder.** The folder
   is removed when the run ends; those of runs that did not end are removed when
   irori starts.
5. **A CLI that does not take them still hears them.** A Codex that refuses
   `skills/extraRoots/set`, or a folder irori cannot make, leaves the skills to
   the words, and the run says so in a status line.

## Consequences

- Every shared Schema setting now reaches every CLI the same way a vault's own
  does: instructions, rules and hooks as before, and skills as each CLI's own
  skills.
- Codex also takes a shared skill as a skill item when the request names it
  (`$name`, `/name`), and its sub-agents in the same app server see the skills.
  The composer's skill menu already offers the shared skills on every CLI
  (ADR 027 D8); Codex's own `/` list, read from an app server started without
  the extra root, does not repeat them.
- A skill changed during a run on the Antigravity CLI is a change to
  the copy, gone when the run ends.
- An independent review of the first version found that a malformed vault skill
  did not keep its name from the shared one, and that a link inside a copied
  skill stayed a link. Both are fixed as decided above, each with a test that
  fails without the fix.
- Not verified with real CLIs: the stand-ins in `tests/schema-reach.test.ts`
  follow each CLI's source as read above. Installing Codex was not
  possible in this session, and the Antigravity CLI needs a signed-in account.
  That the Antigravity CLI reads `.agents/skills` in an `--add-dir` folder is
  from its documentation only.
- Still uneven or not covered:
  - A vault on an SSH host gets no shared Schema at all on any CLI: neither its
    instructions, rules, skills nor hooks (ADR 061, "the shared Schema for runs
    there"). The guide now says so.
  - Hook events a CLI cannot run stay as ADR 058 D5 says: the Antigravity CLI
    has no compaction or sub-agent events.
  - A CLI's own sub-agents (Claude Code's agents) do not see
    irori's words, so they get the shared instructions and rules only when the
    agent passes them on.
  - A shared skill of the same name in the person's own skill folders
    (`~/.agents/skills`, `~/.claude/skills`, …), in a folder above the vault, or
    named otherwise in a malformed skill's front matter is not looked for; the
    skill reach view covers the person's folders for a vault's skills only.
