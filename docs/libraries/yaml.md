# yaml

> **Last Updated**: 2026-12-14
> **Version Checked**: 2.9.1

## Overview

`yaml` parses the YAML front matter in KB-declared `SKILL.md` files. It replaces
the former line-oriented parser so skill authors can use ordinary YAML quoting,
comments and folded descriptions without irori maintaining a partial YAML
grammar.

## Core Features

The package supports YAML 1.2, checks key uniqueness by default, reports source
locations in parse errors and has no runtime dependencies. irori uses the simple
`parse()` API with the failsafe schema so metadata scalars remain strings:

```ts
parse(source, { schema: 'failsafe', logLevel: 'error', stringKeys: true });
```

Zod then validates the fields for the [skill folder](../SKILLS.md#where-skills-live),
including any roles and projects declared in `metadata`.

## Constraints & Notes

- `yaml` is a direct, exactly pinned runtime dependency. Vite and Electron Forge
  mentioning it as an optional peer did not make it available to the app.
- The host reads skill files with the ordinary text file reader. Its scope,
  alias and package-count checks still apply.
- Only the front matter goes through the synchronous YAML parser. Syntax and
  duplicate-key errors are surfaced as unreadable skill problems.

## References

- [yaml v2 documentation](https://eemeli.org/yaml/)
- [OpenAI: Build skills](https://learn.chatgpt.com/docs/build-skills)
- [yaml source repository](https://github.com/eemeli/yaml)
