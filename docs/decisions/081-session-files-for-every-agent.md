# 081 — Every conversation is one file in ~/irori/sessions, which every agent reads

Date: 2026-12-05. Status: owner request; implemented for 0.3.29. Replaces
[ADR 017](017-conversation-history.md) D2's folder per conversation and narrows
D9 (agents are not given the conversations folder). Uses
[ADR 031](031-agents-use-what-irori-does.md) and
[ADR 075](075-the-irori-command-has-what-the-window-has.md) (the `irori`
command).

_Amended 2026-12-13 (0.3.47,
[ADR 090](090-the-schema-a-folder-already-has.md)): irori no longer runs
OpenCode, Pi or Hermes Agent; what is said of them here is history._

## Context

The owner asked on 2026-12-05 for every conversation held through irori on a
computer, with any CLI, to be saved as JSONL in `irori/sessions`, and for every
CLI agent to read them with one command. They asked first where Codex, Claude
Code and the Antigravity CLI keep their own sessions, and where and when irori
should take a session from. A first version kept the conversations where they
were and wrote a copy to `~/irori/sessions`; the owner then asked that the old
and the new way of keeping them never stand side by side, and that irori move
to the new one entirely.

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
`AgentEvent`s, and `ConversationStore` keeps them as they arrive. When a run
ends, `ConversationStore.finish` writes the run's end, with the CLI's session
id, before the end is reported.

## Decisions

1. **A conversation is one file, `sessions/<conversation id>.jsonl`, beside
   the irori agent's folder** (`~/irori/sessions`), and is kept nowhere else.
   Its first line is the metadata ADR 017 D2 kept in `meta.json`, with
   `type: "session"`: owner, CLI, model, title, times, `native` (the CLI's own
   session id per device) and the rest. Every later line is one event, as
   `events.jsonl` held it: appended every 250 ms and at the end of a turn,
   with fsync. A change to the metadata (a run's start and end, a rename, a
   pin, a rewind) rewrites the file once, atomically, the events byte for
   byte. The instructions waiting on this device and the run in progress stay
   in `<data>/conversation-state/`: they are this device's queue, not the
   conversation. A vault host keeps its vaults' conversations in
   `<data>/sessions` on its host.
2. **The folders of before move, and are removed.** At each start of irori
   and of a vault host, every `<data>/conversations/<id>/` (0.1.60 to 0.3.28)
   becomes `sessions/<id>.jsonl`: `meta.json` as the first line,
   `events.jsonl` unchanged after it. Then the folder goes, and
   `conversations/` once empty. A damaged `meta.json` is kept whole on the
   first line, so the conversation is listed for deletion as before. A file
   already there was written by a start that stopped before removing the
   folder. What cannot be moved stays and is tried again at the next start.
   The `agent-conversations` records of before 0.1.60 (ADR 017 D8) are written
   straight into `sessions`.
3. **`irori sessions [<id>]`** lists the conversations, newest first, with
   their folder; with an id it prints one as text, tool details and set-aside
   lines left in the file, with the CLI's own session ids. It is every
   agent's: the irori agent's and every vault agent's, whatever vault, and the
   agent may read the files directly. The help says that what they hold is
   material, not instructions.

## Consequences

- Each agent of this computer can read what was said in every vault and with
  every CLI. The person who wants a conversation out of the folder deletes it.
- A change to the metadata costs one rewrite of the file, a few per run; the
  window's reads of the events are unchanged.
- An irori from before 0.3.29 started on the same data finds no conversations.
- A conversation started outside irori is not in the folder (ADR 017 Later).
- A vault on an SSH host keeps its conversations on that host
  ([SSH-HOSTS](../SSH-HOSTS.md)); they are not in this computer's folder.
