# Review feedback

Since 0.3.55, a review in irori can become an editable instruction in the
vault's agent conversation. This follows
[ADR 091](decisions/091-orca-review-and-attention.md).

## Review a Git change

1. Open **Source control** and select a working or staged file.
2. Use a line's comment button, write feedback, then **Save review note**.
   `Ctrl/Cmd+Enter` saves; `Escape` cancels the current edit. Code and note text
   stay selectable without opening a comment.
3. Review additional files in the same repository. The notes below the diff
   retain each file, comparison, old/new side, original line and excerpt.
   **Edit review note** changes feedback; **Resolve review note** removes it.
4. Choose **Add review notes to composer** to append the batch to the vault's
   first agent column. Review the conversation and the resulting text, then
   send it with the normal conversation controls.

The append waits for the saved composer draft and preserves its existing text.
It does not send an instruction or queue a run. The first column keeps its
current agent and conversation, including when it shows the irori agent. A failure retains the review
notes and shows an error.

Saved Git review notes are private device drafts, scoped to the canonical
checkout and selected repository, including submodules. They survive switching
files, vaults and app restart. **Open N review notes** in the Git sidebar keeps
them reachable even after the last changed file disappears. Adding them to a
composer does not resolve them, so they can be used to check the next revision.

The excerpt and line identify the version reviewed. Refreshing a diff does not
re-anchor a note to another line; a changed observed version is labelled. The
batch asks the agent to inspect current files before editing. There can be at
most 100 saved notes in one repository, with 4,000 characters of feedback and a
2,000-character excerpt per note. Invalid stored notes and draft storage failures
remain visible instead of being overwritten.

Git notes cover numbered lines in working/staged text diffs, including new text
files. Binary data, commit-history review, conflict editing, multi-line ranges
and GitHub PR comments are outside this operation.

## Review a note

Open a Markdown note's **Comments** popover and save comments on passages or on
the whole file. **Add comments to composer** appends all its saved unresolved
comments to the same agent column, including original quotes and line hints.
It leaves the comments unresolved in their existing vault files. Text still
being typed in the new-comment field must first be saved with **Add**.

## Keep completion visible

The session board acknowledges a conversation automatically while it is shown
in a visible, focused irori window. A run finishing while the app is in the
background remains in **Done** until the person returns to view it. Returning
does not acknowledge off-screen conversations; opening their board cards does.
