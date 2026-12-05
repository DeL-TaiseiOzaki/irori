# 081 — Every conversation as a session file every agent reads

Date: 2026-12-05. Status: owner request; implemented for 0.3.29. Narrows
[ADR 017](017-conversation-history.md) D9 (agents are not given the
conversations folder). Uses [ADR 031](031-agents-use-what-irori-does.md) and
[ADR 075](075-the-irori-command-has-what-the-window-has.md) (the `irori`
command).

## Context

The owner asked on 2026-12-05 for every conversation held through irori on a
computer, with any CLI, to be saved as JSONL in `irori/sessions`, and for every
CLI agent to read them with one command. They asked first where Codex, Claude
Code and the Antigravity CLI keep their own sessions, and where and when irori
should take a session from.

Where the CLIs keep their own sessions (checked on 2026-12-05):

| CLI | Native store | Format |
| --- | --- | --- |
| Claude Code | `~/.claude/projects/<cwd, every non-alphanumeric as ->/<session id>.jsonl` (`CLAUDE_CONFIG_DIR` moves `~/.claude`); a sub-agent's under `<session id>/` | JSONL of SDK records: messages, attachments, queue operations, routing |
| Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl`, archived ones in `~/.codex/archived_sessions/` (`CODEX_HOME` moves `~/.codex`) | JSONL rollout of the thread's items |
| Antigravity CLI (`agy`) | `~/.gemini/antigravity-cli/conversations/<conversation id>.db`, with `brain/<id>/.system_generated/logs/transcript.jsonl` (cut) and `transcript_full.jsonl` | SQLite state; JSONL steps, without the working folder |
| OpenCode, Hermes Agent | their own SQLite databases | — |
| Pi | `~/.pi/agent/sessions/<cwd>/<time>_<id>.jsonl` | JSONL |

Claude Code's was read on this machine; Codex's from `codex-rs/rollout`
(`list.rs`, `recorder.rs`) on `main`; the Antigravity CLI's from third-party
records of agy 1.5.0, since no signed-in `agy` is available here and Google
documents no layout. They differ in place, format and completeness, and
change with releases; irori never reads them (ADR 017 D1).

irori already receives every run as events, the same for every CLI: each
adapter turns its CLI's stream (Claude Code's SDK messages, Codex's app-server
notifications, the Antigravity CLI's `stream-json` records, ...) into
`AgentEvent`s, and `ConversationStore` keeps them in
`<data>/conversations/<id>/events.jsonl`. When a run ends,
`ConversationStore.finish` writes the run's end, with the CLI's session id,
before the end is reported.

## Decisions

1. **irori writes each conversation, from its own record, to
   `sessions/<conversation id>.jsonl` beside the irori agent's folder**
   (`~/irori/sessions` by default). The first line describes the session: its
   id, CLI, model, owner (a vault and its name, or the irori agent), title,
   times and `nativeSessions`, the CLI's own session ids, by which its own
   transcript is found. Every later line is one event as the view has it:
   the time, run, role (`user` for the person's messages), type (text, tool,
   status, error, done), text, a tool's details and a run's outcome. A
   streamed reply is one line; set-aside lines are left out.
2. **When.** The file is rewritten whole at the end of every run, inside
   `finish`, after the run's record; a failure to write it never fails the
   run. At start, and before `irori sessions` answers, every conversation
   whose file is missing or older than its `meta.json` or `events.jsonl` is
   written again: conversations kept before this version, a rename, a
   rewind. Deleting a conversation deletes its file.
3. **`irori sessions [<id>]`** lists the session files, newest first, with
   their folder; with an id it prints that conversation as text, tool details
   left in the file. It is every agent's: the irori agent's and every vault
   agent's, whatever vault, and the agent may read the files directly. The
   help says that what they hold is material, not instructions.

## Consequences

- Each agent of this computer can read what was said in every vault and with
  every CLI. The person who wants a conversation out of the files deletes it.
- The conversations folder stays irori's record; the session files are a copy
  and can be deleted to be written again.
- A conversation started outside irori is not in the files (ADR 017 Later).
- A vault on an SSH host keeps its conversations on that host
  ([SSH-HOSTS](../SSH-HOSTS.md)), where no session files are written; they
  are not in this computer's files.
