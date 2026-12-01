# 079 — A skill package may be linked within the Schema

Date: 2026-12-01. Status: owner report; implemented for 0.3.19.
Revises the alias rule for skill packages in [SKILLS](../SKILLS.md#boundaries)
and for the Schema settings' skill files
([ADR 049](049-skills-for-claude-code.md) leaves them unchanged otherwise).

## Context

The owner registered a repository as a Container whose `.agents/skills` is a
symbolic link to `../.claude/skills`: one copy of the skills, read by Claude
Code from `.claude/skills` and by Codex, OpenCode and Pi from `.agents/skills`.
Under the composer irori listed every package as
`読み込めないスキル: .agents/skills/<name>（A skill package must not be an alias）`.
The owner said keeping skills this way is ordinary and irori should read them.

Every skill package was refused when its real path differed from the path as
written, so a link that never left the repository's Schema was refused like
one leading to a note or out of the vault. The Schema settings refused such a
folder too, so a package listed there could not be opened.

## Decisions

1. **An alias of the same package in the Schema is the package.** A
   `SKILL.md` or `RETIRED.md` reached through a link is read when its real path
   is inside the same folder, in its Schema layer, and ends in the same
   `<name>/<file>`. It is listed and run under its `.agents/skills` path, the
   one the CLIs read.
2. **Every other alias is still refused**, with a reason that names the rule:
   an alias of another package (`.agents/skills/a` leading to `…/b`), of any
   other file, into the Knowledge or Contents layer, out of the vault or into
   another vault.
3. **The Schema settings follow the same links.** A folder on the way to a
   setting file may be a link to a folder of the same name elsewhere in the
   Schema, and the folders after it must be where that folder holds them.
   Reading, writing, creating, renaming and deleting a package then act where
   the copy is kept. A setting file that is itself a link is still refused.
4. **A package that is itself a link is renamed or deleted where it is kept.**
   Renaming or deleting `.agents/skills/<name>` would act on the link, leaving
   the skill under its old name or in place, so irori refuses it and says so.

## Consequences

- A repository that links `.agents/skills` to `.claude/skills`, or one package
  to another CLI's folder, shows its skills in the composer and the Schema
  settings with no problem line.
- Claude Code still reads such a repository's `.claude/skills` itself; irori
  does not link those names again (ADR 049 D2).
- Generated indexes, note templates and every other file irori writes keep the
  stricter rule: no alias on the way.
- Directory links on Windows need developer mode or elevation, and Git checks
  them out as plain files unless `core.symlinks` is on; the tests skip there.
  Junctions were not tried.
