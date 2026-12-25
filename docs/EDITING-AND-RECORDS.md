# Continuous editing and retained records — 0.1.3

The [0.1.4 daily-workflow follow-up](DAILY-WORKFLOW.md) addresses repeated
installed-app feedback, fixes save/undo notification loss, adds native clipboard
coverage and revises the assistant and Git UI. The sections below describe the
earlier implementation and its remaining record/cloud boundaries.

Source follow-up, 2026-09-14: [record search and source/artifact navigation](KNOWLEDGE-NAVIGATION.md) now expose explicit matching-version reconnection after a move, current-file status/opening, artifact links and version-specific reverse navigation. Shared portable identities, full-text search and in-app file moves remain open.

Source follow-up, 2026-09-14: [conversation recovery](CONVERSATIONS.md) now persists bounded history and pending instructions, with explicit restart resumption and no automatic replay of interrupted work. The in-memory limitation below describes the published 0.1.3 preview; the remaining D04/D06 gates still apply.

This continuation addresses the owner's note, Git and conversation feedback at checkpoint `d1b828c`. It keeps the existing Milkdown/CodeMirror editors, native Git runner, provider adapters, rclone and CI. No provider model inference or real Google account operation is part of its automated verification.

## Writing and images

Markdown notes always open as documents, including read-only cloud Markdown. Saving updates the observed disk version without recreating the editor: selection, focus and undo history survive Ctrl/Cmd+S. Changes save after one second of inactivity and before opening another note, Git review or sending a message. Saves remain hash checked; external changes preserve the device draft and require reconciliation. With nothing left to save, the editor takes in the version another application wrote where it is: only what differs changes, outside the undo history, and the cursor, focus and page stay; text an input method holds open is waited for (`src/editor/take-version.ts`). A note that comes on show by its tab or from search takes what is typed next, where its cursor was left or at its start; a row of the tree keeps the focus, so its arrow keys go on. Tab indents in the text; after Esc it moves the focus on past the note, as in the code editor (`src/editor/tab-focus.ts`). An edit the disk version replaced, and a draft the note opened with, wait on this device beside what is typed next, each with the version it was written on, until the person restores or discards them (`src/domain/note-drafts.ts`). A note whose file another program moves goes on where that file is, by its identity or as the one file made since with the same text (`src/host/moved-notes.ts`); when it was deleted or cannot be told, unsaved words stay on show until they are saved at its place again or given up, also after a restart. Saves during an agent run use the same protection instead of a blanket prohibition. A native agent or another application still shares filesystem access: the final check/rename race remains a release gate.

Crepe handles image paste, drop and its image picker. The host accepts PNG, JPEG, GIF and WebP up to 20 MiB, checks signatures, writes a content-addressed image under `_assets/` beside the note and returns a relative Markdown URL. Identical bytes reuse the same asset. Local images load through the scoped host as data URLs; Markdown never receives device paths or temporary blob URLs. SVG and arbitrary network image loading are not enabled. Orphaned assets are retained when an upload is undone; automatic garbage collection is not implemented.

Frontmatter and detected unsupported extensions (HTML, display math, directives, templates) appear as literal editable blocks within the document. Footnote marks, wiki links and callout markers are instead inline pieces (`irori_inline`) of ordinary blocks and are written back as their exact text, so a paragraph, list or table holding them is edited richly; a block whose pieces the parser cannot account for exactly stays literal. A `<br>` inside a line, inline math, an escape and a character reference are pieces of the same kind, read as written (`src/editor/as-written.ts`). Their raw block content, BOM and CRLF are retained. An edit rewrites only the blocks it touched, in their own and the note's style; the other blocks keep their text and the note keeps its ending ([compatibility matrix](compatibility/MATRIX.md#markdown-boundary)). No-op opens retain exact original bytes. This does not claim exhaustive dialect preservation. CSV retains table/source views; other text/configuration formats retain CodeMirror.

The selected transparent `irori_icon-Photoroom.png` replaces the old checkerboard image byte for byte. Platform ICO/ICNS encodings feed Forge and the Windows installer; the app and website share the PNG.

## Git and conversation

The Git list supports **すべて追加** and **すべて解除**, with a single native NUL-delimited pathspec operation. Conflict/blocked paths are excluded from bulk addition, and unrelated partial staging remains intact. The staged list plus message is the local commit review; **コミット** commits directly. Remote push retains its separate repository/branch confirmation. Independent KBs are never combined into one commit.

The composer stays editable during native work. Enter submits and Shift+Enter inserts a newline; composition events do not submit. A running turn accepts up to twenty pending messages, bound to the same provider/KB and the note/source selection at submission. The next turn starts after successful completion using existing native session continuation. Failure or explicit stop pauses pending messages until **送信を再開**; pending messages can be removed. Users can read/edit other notes in the active KB and browse workspace Drive while a turn runs. Provider/KB switching remains locked while work is active or queued. The conversation follows streamed output unless the user scrolls upward.

Display history and pending messages remain in renderer memory; native session handles persist as before. Queue durability, live turn steering and restoring full conversation text after restart are follow-up work. Protocol fixtures verify this UI flow; they are not real-model acceptance.

## D06: observed source versions and manual artifacts

**参照に追加** explicitly selects sources, including sources from another registered KB or workspace Drive. Sources are shown in the composer and passed with the selected note through the typed host boundary. Before launching the CLI, the host retains the current saved bytes (including Git-uncommitted changes), SHA-256, file ID, owning scope and relative path. A second read rejects a file changing during capture. Each file is limited to 64 MiB. The prompt identifies these retained observations and their private snapshot locations; native filesystem permissions still apply and no extra permission is silently granted.

`knowledge/` under device data contains content-addressed blobs, a per-scope path/UUID index, immutable run-start records, separate completion records and separately appended artifact registrations. A source keeps its ID across edits/restarts. Copies at different paths receive different IDs. Explicit matching-version rebinding after a move now has a [location/reconnection UI](KNOWLEDGE-NAVIGATION.md); in-app file moves and provider-native file IDs remain open. Prior records retain their original paths and exact bytes even after source deletion. Hash validation detects altered retained bytes.

**資料と成果物** displays the most recent 100 runs and artifact registrations, previews retained text, links back to runs that reference the same source ID, and restores retained bytes into a new user-selected file. Existing destination files are not overwritten. Artifacts can be arbitrary files, including PPTX; each registration stores a version and an explicitly selected run. `manual-registration` denotes a human association, not proof that a model produced those bytes. Earlier registrations remain available.

These records are device-local. They are not portable shared KB identity metadata, complete lineage automation, a real generated PPTX acceptance test, or a cross-device provenance export. Records with no completion observation remain visibly incomplete. Unregistered external renames, search/backlinks/properties, portable identity sharing, cloud-native document versions, complete source selection for non-text formats and scale/retention management remain D06 gates. No existing notes are rewritten merely to assign identities.

## D04: durable preparation and bounded delivery engine

Recovery follow-up, 2026-09-23: **端末の送信準備を復元** is available at startup
and in the workspace sidebar, independently of current owner/account
registration. It lists retained preparations across this device, isolates
unreadable records, and restores their verified bytes into a new local file.
Existing files are never overwritten. A removed connection is not recreated
and the retained version is not sent automatically. Writable Google delivery
and its user-selected permission policy remain separate implementation work.

**Drive への送信準備** retains the selected local file version and exact owner/attachment/folder, device account and optional shared-drive identity in a separate device-local outbox. New preparation requires a locally registered, authenticated account binding, but works independently of a mounted destination and never creates a fallback directory under `contents`. The UI labels the current Google connection read-only and does not claim that preparing a file has uploaded it. Pending bytes and their restore action remain available after restart.

The delivery service has pending/uploading/confirmed/failed states. Before any remote operation, it compares the retained destination with the supplied current owner, attachment, folder, account and shared-drive identity. Rebinding does not silently redirect prepared bytes. Older records without an account remain readable and restorable, but delivery refuses to infer an account for them; the retained version must be restored and explicitly prepared again. The service verifies retained local bytes, observes the destination, rejects a different existing version, delegates copying to rclone, then downloads/hashes the destination before recording confirmation. Retrying an uncertain copy recognizes already matching bytes without another upload. Errors keep both the record and retained bytes. Tests cover failure after remote copy, restart in uploading state, destination conflicts, account/drive rebinding and legacy restore access; an actual rclone local-backend test exercises copy/stat/downloaded SHA-256. See [rclone RC copy/stat/hash operations](https://rclone.org/rc/).

The Google HostAPI intentionally exposes preparation/list/restore only. The transport engine has not been connected to a writable Google capability. OAuth scope, re-consent, binding the native writable transport to the validated account/destination, native Google document conversion, version-aware overwrite, connection-removal recovery UX, queue cancellation/retention, mount refresh, actual network/power-loss testing and provider-side conditional writes remain open. There is no automatic upload on restart and no general cloud-write release claim. Google client registration and existing repository secrets do not need repeating.

## Verification boundary

Required checks are production build, behavior tests with the bundled local rclone opt-in, all eight Electron suites, website fixtures, and native Forge package CI. Added tests exercise repeated edits without remount, actual clipboard image bytes/reopen, auto-save before navigation, bulk Git staging, message queuing/cancellation, source/artifact/outbox persistence and restoring bytes through a native save dialog. Package smoke also checks retained editor state and image bytes/rendering outside the checkout. Exact final results and distribution identity are recorded in CHECKPOINT.

Windows 11 Google consent, WinFsp mounts, folder reads/reconnect, IME and upgrade results are still awaiting device evidence. An acknowledgement is not acceptance. RELEASE-PLAN D03–D10 remains the complete-release gate. The owner authorized updates to the unsigned Windows testing channel only; Mac publication and real model execution remain separately gated.
