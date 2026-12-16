# ADR 091 — Borrow Orca's review loop and foreground attention

Date: 2026-12-17. Status: implemented for 0.3.55; proposed for merge.
Builds on [ADR 005](005-host-and-references.md),
[ADR 069](069-session-board.md) and [ADR 089](089-vault-lanes.md).

## Context

The owner asked to assess the latest Orca against irori's present capabilities
and intended direction, then implement the useful parts. The comparison used
Orca main at
[`1af0bc2d5010eeefe246304e367011dad4a17d32`](https://github.com/stablyai/orca/tree/1af0bc2d5010eeefe246304e367011dad4a17d32),
dated 2026-12-16 in its author's time zone (December 17 in Japan). Its package
version is 1.4.214. This was a separate disposable reading checkout; the shared
reference pin was not moved.

irori is a note-centered workspace with independent vaults, Schema / Knowledge /
Contents layers, native CLI conversations and local or SSH vault services.
Parallel conversations, hand-offs, CLI sub-agent cards, a session board, file
viewers and vault lanes already cover several of Orca's useful ADE patterns.
The missing step was turning a person's review of an output into specific
feedback in the conversation that continues the work.

## Comparison and priorities

| Pattern in current Orca | irori today | Decision |
| --- | --- | --- |
| Line comments collected into a single review batch, with an add-to-chat mode | Numbered Git diffs without feedback delivery | Adopt for working and staged diffs. Preserve both old and new coordinates, including deleted lines. |
| Markdown and diff review notes share delivery to agents | Markdown comments already keep a quote and an original line | Adopt the same draft delivery for existing unresolved Markdown comments. |
| A conversation is read only when actually visible in a foreground window | On-screen layout alone acknowledges live completions | Adopt the visibility and window-focus gate. |
| A jump palette spans worktrees, tabs, projects and hosts | KB content search and workspace/vault/session navigation are separate | A useful next slice, requiring an irori-specific workspace/vault/session model and shortcut decision. |
| Changed-hunk navigation and folding large diffs | A selectable unified diff | Consider after review feedback; no new editor engine is needed to start. |
| Bots, triggers, mobile relay, isolated worktrees and many CLI adapters | Vault hand-offs, external local jobs, native CLI permissions and SSH vaults | Keep these as separate product choices. They do not justify replacing the vault/layer model or expanding accounts and transport in this change. |

## Decision

1. **Review is a draft operation.** A person's explicit action appends one
   batch to the first agent column of the vault on show, preserving its current
   owner, conversation and every existing composer character. That column may
   show the vault agent or the irori agent. Loading the existing draft precedes the append. The delivery
   is acknowledged after the draft is saved; it never starts or queues a run.
   The person can inspect and edit the destination conversation before sending.
2. **A Git note describes a reviewed snapshot.** It keeps the repository-relative
   path, working/staged comparison, before/after side, original line, bounded
   excerpt, body and observed diff version. A refreshed version does not move
   the note onto a new line. The UI identifies an observed version change and
   the prompt tells the agent to read current files before acting. Notes from
   several files of one repository form a batch, with the submodule prefix
   added to paths when delivered.
3. **Git notes are device-local drafts.** The existing validated DraftService
   adds the `git-review` key, isolated by vault identity, canonical checkout and
   repository. At most 100 saved notes, 4,000 characters of feedback and 2,000
   characters of excerpt per note are kept. They survive selection changes and
   restart, and remain available from the Git sidebar after changes disappear.
   Edit and resolve are explicit. Adding them to a conversation leaves them
   available for checking the revision. Storage errors and malformed saved data
   are visible and cannot be silently replaced by an empty list.
4. **Knowledge gets the same review loop.** Existing unresolved Markdown
   comments are batched with their quotes and original lines. They stay in the
   vault's existing comment files and remain unresolved after delivery. Their
   storage format does not change.
5. **Foreground viewing acknowledges completion.** Automatic acknowledgement
   requires both `document.visibilityState === 'visible'` and
   `document.hasFocus()`. Returning to the window acknowledges only conversations
   currently shown in its columns. Explicitly opening a board card still
   acknowledges that card.

This borrows techniques, not Orca code. The existing Astryx controls, HostAPI,
draft persistence and native permission paths remain the implementation pieces.
The formatter lives in `prompts/review-feedback.ts`; quoted file excerpts are
reference data and the person's feedback is a separate JSON field.

## Reference evidence

Paths below are relative to the exact Orca commit linked above:

- `docs/site/content/docs/review/annotate-ai-diff.mdx`: line and range comments
  collected into a coherent revision batch.
- `src/renderer/src/components/editor/diff/review/DiffNotesSendMenu.tsx` and
  `src/renderer/src/components/editor/review-note-delivery/ReviewNotesSendMenuContent.tsx`:
  current-file/all-unsent scope, target selection and `add-to-chat` delivery.
- `src/shared/file-review/diff-comment-types.ts` and
  `src/shared/file-review/diff-comments-format.ts`: diff/Markdown sources and
  quoted text that can still locate a passage after line numbers move.
- `src/renderer/src/attention/on-screen-attention-scan.ts` and
  `src/renderer/src/attention/orca-window-foreground-focus.ts`: reading requires
  actual visible, foreground viewing.
- `docs/site/content/docs/recipes/jump-worktrees.mdx` and
  `docs/site/content/docs/review/diff-viewer.mdx`: deferred navigation ideas.

## Limits

This slice supports single-line Git notes on working and staged text diffs,
including untracked text files. Commit history and conflict editing remain
their existing review surfaces. It does not track comments across edited lines,
add GitHub PR comments, choose a different conversation from a delivery menu,
create isolated worktrees, or add remote/mobile connectors. The notes' original
coordinates and excerpts are evidence, not a promise that the current file
still has that line. See [Review feedback](../REVIEW.md) for the user operation.
