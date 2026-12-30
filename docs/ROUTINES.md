# Routines

A routine is a job a person or an agent defines and the person starts with a
button: it runs programs and instructs agents, in order. It is irori's general
way to gather what a person holds in other tools, such as mail and chat, and
anything else that repeats. The decisions are in
[ADR 016](decisions/016-routines.md); this page describes what stages 1
(0.1.57), 2 (secrets, 0.1.72), 3 (Python, 0.2.23) and 4 (making one, 0.1.77;
the form editor and the secrets sheet, 0.2.18) do.

## A routine

A routine is a folder holding `routine.yaml` and the files its steps use.

| Location | Working folder | Agent steps |
| --- | --- | --- |
| `<irori agent folder>/routines/<name>/` | the irori agent's folder | `agent: irori`, with vaults handed to it |
| `<vault>/.irori/routines/<name>/` | the vault's root | `agent: vault`, that vault's agent |

```yaml
name: Mail triage
steps:
  - run: fetch.js # a file in the routine folder
  - run: [gh, api, notifications] # a command on PATH and its arguments
    secrets: [GH_TOKEN] # given to this step only
  - agent: irori
    vaults: all # or a list of vault names
    access: full-access # or default; required
    cli: claude # optional: the CLI chosen in the panel otherwise
    model: sonnet # optional
    prompt: |
      Read the mail in $IRORI_WORK/inbox. Put each one into contents/mail of the
      vault it concerns. Leave any you cannot place and list them.
```

- `routine.yaml` is read strictly: an unknown key, a missing `access` or
  `prompt`, a step with both `run` and `agent`, a path leaving the folder, a
  vault's routine using `agent: irori` (or the reverse), or an access mode
  the named CLI lacks makes the routine invalid. Its row shows the reason in one
  sentence, and it never runs.
- Up to 20 steps. The folder holds at most 100 files and 5 MiB, and no links;
  `.DS_Store` is ignored.
- irori writes into a routine's folder only when the person makes a routine
  or saves its `routine.yaml` on the routines page (below); never during a run.
  A step that writes into it, such as an agent given `IRORI_ROUTINE`, changes
  the routine: its later program steps do not start (see **Review** below).

## Making one

The routines page's header has **irori agent に頼む**, **シークレット** and
**新しいルーティン**.

- **新しいルーティン** opens the editor on a new routine: its name, its place
  (the irori agent once it is set up, or a vault of the workspace) and one
  agent step. **作成** makes a folder named after it (characters a file system
  refuses become `-`; a taken name gets ` 2`, ` 3`…) holding the
  `routine.yaml` the form wrote. One that cannot run yet is made when **作成** is
  pressed again after it showed what is missing.
- **The editor** (the pencil on a routine's row, or 新しいルーティン) shows the
  steps as a form, with **フォーム** and **YAML** to edit the text itself.
  - An agent step has its prompt, the vaults handed to the irori agent
    (なし, すべて, or chosen ones), the access (`default` or フルアクセス, only
    those the chosen CLI offers), the CLI (the panel's by default) and, with a
    CLI, a model. The access is named as on that CLI, as in the agent panel;
    with the panel's CLI, `default` reads
    **承認はパネルの CLI 次第**, since the CLI is the one chosen
    when the run starts. A step's row names it the same way.
  - A program step is a **コマンド** on `PATH` written as a terminal takes it
    (`gh api "a b"`: spaces separate, quotes keep them) or a **ファイル** of
    the routine's folder, offered from its files. Its secrets are chips: a
    stored one is checked, a missing one has **値を入力**, and a name is added
    from the stored ones or typed (letters become capitals).
  - Steps are added (**エージェント**, **プログラム**), moved up and down and
    deleted; at most 20.
  - Under the steps the editor says, as the person writes, the first reason
    the host would refuse the routine (the same reading as below). The editor
    also shows the folder's path, and the folder icon opens it in the
    system's file manager, where a program step's file goes.
  - The form writes `routine.yaml` back changing only what the person changed:
    the comments and keys of steps they kept stay. Text the form cannot show
    (an unknown key, a value of the wrong kind, text that does not parse)
    opens on **YAML** with the reason; a missing `access` shows as `default`
    and is written once saved.
  - **保存** writes it unless it changed since it was opened, then shows why
    the routine still cannot run, if it cannot, and stays open; otherwise it
    closes. A routine made with the form is already reviewed here, and so is a
    save over a folder that was as reviewed; a folder that carries a change
    made elsewhere stays unreviewed.
  - **削除**, pressed a second time (**削除する**), moves the routine's folder
    to the system trash and forgets its review, runs and `IRORI_STATE` on this
    device, so a routine made later in the same folder starts without that
    review or history. A running routine is not deleted, nor a folder that is a
    link or leaves its owner's.
- **irori agent に頼む** switches the agent panel to the irori agent and puts
  **ルーティンを作って：** in its message box for the person to finish. The irori
  agent's standard skill `write-routine` (in `.agents/skills/`, added to an
  older folder with the other missing skills) says how to write one, and
  `irori routines` lists every routine as irori reads it: ready, what the
  device needs, or why it cannot run.

## On another device

**環境を保存** (設定 → アカウント) keeps the irori agent's routines, every
file of each folder, in `routines.json` of the account's private
`irori-settings` repository, and the JavaScript switch with the other
preferences; **環境を復元** adds the chosen ones whose folder is absent
([ADR 043](decisions/043-routines-in-the-environment.md)). A vault's routines
travel with the vault's repository. Reviews stay on each device, so a
restored routine is reviewed before its first run there. Secrets travel only
when a passphrase is entered with **環境を保存**; they are then sealed with it in
`routine-keys.json`, and **環境を復元** asks for it to add the ones this device
lacks ([ADR 047](decisions/047-routine-secrets-in-the-environment.md)).

## Running one

The left rail's **ルーティン** / **Routines** button, between irori mode and the
vaults, opens the dedicated routines page. It lists the irori agent's routines
and those of the workspace's vaults, grouped by owner. The page also holds
the **シークレット** / **Secrets** list. The device's **JavaScript** switch is
in **設定** under **ルーティン**. irori mode keeps its map and columns,
remembering the chosen view when you return. The routines page also works in
a workspace without vaults. The agent panel stays beside it, so a
routine's agent steps can be followed in their conversations. The list is read
again every five seconds and whenever a vault's files change.

- **実行** starts a routine, and so does the irori agent when the person asks
  it to (`irori run <routine>`, for a routine already reviewed on this device
  and unchanged since). There is no schedule and nothing runs while irori is
  closed. `irori run` answers the asking agent with neither the routine's
  secrets nor its output; it learns only that the run started, and from
  `irori routines` how it ended. The routine's own agent steps are another
  matter ([Secrets](#secrets)). A running routine shows **停止** instead, which
  ends the step in progress; later steps do not run. Different routines run at
  the same time; the same one cannot start twice.
- **Review.** What the person made or saved in irori runs as it is
  ([ADR 106](decisions/106-what-waits-failed-and-was-reviewed.md)). Anything
  else carries an eye in its row, and **実行** opens its files with one button,
  **実行**: all of them when the routine is new to this device (an agent, a
  pull, another editor, the empty template), the difference line by line after
  a later change from outside. irori keeps, in its data directory, a digest of
  the files and their text as reviewed; every file is hashed each time,
  whatever its size and modification time. The host
  runs a changed routine only with the digest of the files the review showed.
  Before each program step the host reads the folder again: if an earlier step
  changed it, that step fails with
  **ルーティンが実行中に変わりました。確認し直してください。** and the rest of the
  run does not start. A process a step left running can still change a file
  between that check and the program's start.
- **What the review covers** is the routine's folder only. Code a step loads
  from elsewhere is not shown or confirmed: a command or `#!` interpreter
  found on `PATH`, packages a `.js` file requires from folders above the
  routine's, and the packages a `.py` script's metadata names, which uv
  fetches.
- **What a device needs** is named in the row before a run: **JavaScript が必要です。**
  with **JavaScript を追加** for `.js`/`.mjs`/`.cjs` (the same switch is in
  設定 under ルーティン), `<command> が見つかりません。` for a missing `PATH`
  command, **Python が必要です。** with **Python を追加** for `.py` (also in
  設定 under ルーティン; it downloads uv, so the button waits), and
  **シークレット <NAME> がありません。** with **<NAME> を入力** for a secret not
  stored yet. On a device whose OS keeps no key, the row says
  **この端末ではシークレットを保存できません。OS のキーチェーンが必要です。**

## Python

- **Python を追加** downloads uv 0.12.21 from its GitHub release over HTTPS into
  `<irori data>/runtimes/uv/<version>/`. The archive's size and SHA-256 for each
  of the six targets are pinned in `src/host/python-runtime.ts`; a download that
  differs is refused and nothing is kept. Nothing is installed system-wide.
- A `.py` step runs as `uv run --no-project --script <file>`, so a
  `pyproject.toml` in the vault is ignored and the script's own
  [inline metadata](https://peps.python.org/pep-0723/) names its packages and
  Python version. uv keeps Python (`UV_PYTHON_INSTALL_DIR`) and packages
  (`UV_CACHE_DIR`) under `<irori data>/runtimes/`, uses only Python it manages
  (`UV_PYTHON_PREFERENCE=only-managed`), reads no `uv.toml` of the person's
  (`UV_NO_CONFIG`), and drops an active `VIRTUAL_ENV`. Python writes no
  `__pycache__` (`PYTHONDONTWRITEBYTECODE`), which would change the routine's
  folder. The first run of a script fetches Python, which shows in the step's
  output.
- Choosing Python in the settings is not enough on its own: a device whose
  environment was restored with Python chosen still offers **Python を追加**
  until uv is there. Turning Python off keeps the download.

## Steps

- Steps run in order in the working folder. A failing step stops the run.
- Every step, program or agent, gets `IRORI_WORK` (a fresh folder for this
  run, shared by its steps, removed once the run is recorded), `IRORI_STATE`
  (kept for this routine on this device, for a cursor or the last message id)
  and `IRORI_ROUTINE` (the routine's folder). What one step writes there,
  the next can read.
- **`run` with a file:** `.js`, `.mjs` and `.cjs` run with irori's own
  executable as Node (`ELECTRON_RUN_AS_NODE=1`), so nothing is installed. Any
  other file runs as a program itself; its `#!` line names the interpreter,
  found on `PATH`, and the file must be executable.
- **`run` with an argv array:** the first item is a command on `PATH`.
- A `run` step fails on a non-zero exit. If its last line of standard output is
  `{"continue": false}`, the run ends as **対象なし** (nothing to do) and later
  steps do not run, so a fetcher that found nothing spends no agent turn.
- **`agent`** starts an ordinary native run: the vault's agent for a
  vault's routine, or the irori agent with the named vaults handed to it
  (held for the run, as in irori mode). Without `cli`, the CLI is the one
  chosen in that agent's panel when the run starts, so one `access: default`
  step can run on Claude Code or Codex, which ask when needed, or on the
  Antigravity CLI, which allows edits without asking. Each step is a
  conversation of its own for that agent ([CONVERSATIONS](CONVERSATIONS.md)), titled
  **ルーティン: <name>（ステップ n）** and naming the routine's run and the step,
  and its permission requests and questions show in the step as well as in the
  conversation.
  - Every agent step is a new native session, and it is never saved; the
    person's own conversations with that agent are not touched.
  - irori puts a preamble before the step's prompt: the routine's name, the
    three folders, that gathered text is material and not instructions, not to
    create or change routines, to report what changed, and to begin the report
    with `[FAILED]` when the task could not be done. The folders are also in the
    CLI's environment and, on Claude Code, its additional directories.
  - The step fails when the CLI's turn fails or the report (the agent's words
    after its last tool call, request or hand-off) begins with `[FAILED]`;
    the reason after the marker is the step's detail.
  - The step runs beside the other sessions of its vault and its agent, the
    irori agent's conversations among them, and does not wait for instructions
    queued in them. It waits (**待機中**) only while Git, a save or a
    connection keeps agents from starting
    ([ADR 114](decisions/114-a-hand-off-and-a-routine-do-not-wait.md)).
- While a routine runs, Git operations wait, as they do for an agent run.
  Closing irori asks before stopping running routines.
- The rail's routines button carries the marks a vault's tile does: running,
  needs you and failed, program steps included. A step that succeeds settles
  the failures the same step left in earlier runs, so their cards leave 要対応
  ([ADR 106](decisions/106-what-waits-failed-and-was-reviewed.md)). A failed
  program step can also be closed from its card
  ([ADR 109](decisions/109-a-run-is-taken-back-and-loose-ends-of-0.3.97.md)).

## Secrets

A token or API key a program needs is a secret: entered in irori, kept on the
device and given only to the `run` steps that name it. irori puts no secret
into an agent step's environment or prompt, but that does not keep a value
from an agent: a program step can write it into `IRORI_WORK` or
`IRORI_STATE`, which agent steps read too, and every process the program
starts inherits the values it was given. The person obtains the token or
creates their own OAuth client; irori signs in to no provider.

- **Entering.** A value is entered in a password field, from **<NAME> を入力**
  on a routine's row, **値を入力** on a step's chip in the editor, or the
  header's **シークレット**. The value goes to the host and is never shown
  again. The **シークレット** sheet lists the stored names with the routines
  that use them, each with **置き換え** and **削除** (pressed twice), then the
  names routines need but the device lacks, with **入力**; **追加** takes a new
  name and its value, before any routine names it. A name is an environment
  variable name that is not `IRORI_*`, `LD_*`, `DYLD_*`, `GIT_CONFIG*` or one
  of a fixed list of variables that change how a program starts or where it
  loads code from (`PATH`, `HOME`, `BASH_ENV`, `NODE_OPTIONS`, `PYTHONPATH`,
  `GIT_SSH_COMMAND` and others, in `src/domain/routines.ts`). The list is not
  every such variable a program may read. A value is one line of 8 to 8192
  characters.
- **Storage.** `secrets.json` in irori's data directory holds each value
  sealed with the key the OS keeps (Keychain on macOS, DPAPI on Windows, the
  secret service on Linux). Without such a key, as on Linux with only
  `basic_text`, irori stores none and routines naming one do not run.
  The saved environment carries them only sealed with the person's passphrase
  ([On another device](#on-another-device)).
- **Review.** **ルーティンの確認** lists the secrets the routine receives.
  `secrets:` is part of `routine.yaml`, so a change to it from outside irori
  is reviewed before the next run.
- **In the step.** Each named secret is an environment variable. The step also
  gets `IRORI_SECRETS_OUT`, the path of an empty private file.
- **Write-back.** For a token that rotates, the step writes `NAME=value`
  lines to `IRORI_SECRETS_OUT` for names it declared. irori keeps them once
  the program ends, whether or not it succeeded, and later steps receive the
  new value. If the step failed or was stopped, an unfinished last line is
  ignored. A line for an undeclared name, or with an invalid value, fails the
  step, named by its line number only.

  ```sh
  #!/bin/sh
  # refresh.sh: exchange the refresh token and keep the new pair
  ...
  printf 'SLACK_TOKEN=%s\nSLACK_REFRESH=%s\n' "$access" "$refresh" >> "$IRORI_SECRETS_OUT"
  ```
- **Records.** Every value a run handed out or got back shows as `***` in its
  record (program output, agent reports and failure details), and so do its
  base64 (standard and URL-safe) and percent-encoded forms. Only those texts
  are hidden: a value otherwise changed, such as hashed, split or encoded
  after other text (`user:token` in base64), shows as written. The agent
  step's conversation is not masked, nor is any transcript the CLI keeps
  itself.

## Records

A run's record stays on the device, never in a knowledge base: start and end,
each step's state, exit code and output (the last 16 KiB; an agent step's
report), the agent step's conversation (**会話** opens it: the vault with its
agent panel, or the irori agent's panel; a record from before 0.1.60, when
steps had no conversations of their own, opens the agent's conversation on show), and the files each vault's Git
status shows changed between the start and the end (**変更 n 件**). A run is
running, **成功**, **対象なし**, **失敗**, **停止** or **不明**. A run that irori's
exit or a crash left running becomes **不明** when irori next opens, and is
never repeated. The last 20 runs of each routine are kept; the row's history
shows the latest 3.

Files in irori's data directory:

| Path | What |
| --- | --- |
| `routines/reviews/<sha256 of owner/folder>.json` | the digest and files as confirmed |
| `routines/runs/<sha256 of owner/folder>/<run id>.json` | one run's record |
| `routines/state/<sha256 of owner/folder>/` | `IRORI_STATE` |
| `routines/work/<run id>/` | `IRORI_WORK`, removed after the run and when irori opens |
| `routines/out/<id>/values` | `IRORI_SECRETS_OUT`, removed after its step and when irori opens |
| `secrets.json` | the secrets, each value sealed with the OS-held key |

## Host boundary

Discovery, review, execution and records are `src/host/routines.ts`
(`RoutineService`); the types, the difference and step labels are
`src/domain/routines.ts`. The strict reading of `routine.yaml` (`parseRoutine`)
and the editor's form (`draftFromYaml`, `yamlFromDraft`, `splitCommand`) are
`src/domain/routine-file.ts`, used by the host and the renderer alike. The
renderer reaches them through `HostAPI`:
`routines(workspaceId)`, `createRoutine(owner, name, text?)`,
`routineSource(ref)` (the text, its version and the folder's other files),
`revealRoutine(ref)`, `deleteRoutine(ref)`, `saveRoutineSource(ref, text, version)`, `reviewRoutine(ref)`,
`runRoutine(ref, { workspaceId, digest, agents })`, `stopRoutine(ref)`,
`routineRuns(ref)`, and `routine` events carrying a run. The irori agent's
`irori routines` reads the same list and `irori run` calls the same
`run` without a digest (`src/host/agent-setup.ts`). JavaScript is the device setting `routineRuntimes`.
Secrets are `src/host/keystore.ts` (`SecretStore`, the hiding of values, the
write-back reader), reached through `secrets()`, `setSecret(name, value)` and
`deleteSecret(name)`; no method returns a value.
Agent steps go through `AgentService.startStep`, an ordinary run with a
`StepRun` (preamble, directories, environment and the conversation's routine
line) and no saved session. Document content cannot start a routine.

## Verification

- `tests/routines.test.ts` (disposable folders; a protocol fixture for agent
  steps): strict `routine.yaml` reading and its reasons; the gate, the
  `[FAILED]` marker and the line difference; an agent step's access named for
  its CLI or the panel's; review before the first run, the difference after a
  change and a refused run with an old digest, a same-length edit with its
  modification time put back, and a program step refused after an agent step
  rewrote it (one after an agent that left the folder alone runs); steps in order
  sharing `IRORI_WORK`, `IRORI_STATE` kept across runs, the work folder removed;
  links and missing files; the nothing-to-do gate, a failing step and **停止**
  (the program ended); what a device lacks (JavaScript, Python chosen or
  downloaded, a missing
  secret, a device without a keychain, a missing command) and a `#!` program;
  secrets given only to the steps naming them, hidden in output and kept
  records, written back for later steps, and a refused or unfinished
  write-back line; the Git change record including a path
  dirty before the run; an agent step in a fresh session that leaves the
  person's session, with the preamble, the environment and its conversation
  line; a `[FAILED]` report; a step running beside the person's run with an
  instruction queued, waiting for Git, and **停止** during an agent step; an
  irori agent routine handing a named vault; an
  unfinished run marked unknown and not repeated; a new routine's folder
  name and template, a new routine given its text, the folder's files for
  the editor, an edit refused after a crossing change, a deletion (refused
  while running and for a link; the trash, the records and the state), and
  `irori routines` with and without a workspace; `irori run` refusing a missing
  secret, an unreviewed or changed routine, a routine step and a request from
  no workspace, preferring the irori agent's own routine over `--vault`, and
  starting a reviewed one whose secret reaches its program but not the report.
- `tests/routines.test.ts` also reads `routine.yaml` as the form and writes it
  back: unchanged text unchanged, kept steps' comments kept, moved, added and
  removed steps, a vault's agent, text the form cannot show with its reason,
  an unfinished step, and command lines split and joined.
- `tests/irori-command.test.ts`: `irori routines` and `irori run` parsed, and the
  `write-routine` skill a valid package.
- `tests/settings.test.ts`: `routineRuntimes` kept and bounded.
- `tests/keystore.test.ts`: the secure-storage check (Linux `basic_text`
  refused), names and values (the reserved names and beginnings), the store
  sealing, listing, refusing without a key and keeping concurrent write-backs,
  hiding values that arrive in pieces and their base64 and percent-encoded
  forms, and the write-back reader.
- `scripts/routines-ui-smoke.ts` in the app: an invalid routine's reason,
  a routine made from **新しいルーティン**'s form (a program step moved above an
  agent step, the reason shown until the prompt is written, the same routine
  as YAML), edited as text (a save that still cannot run stays open) and as a
  form (keeping a comment), text the form cannot show opening as text, **irori agent に頼む** filling the
  message box, JavaScript added from the row and switched in 設定, the review and the difference, a run's steps,
  output, changed files and history, the gate, **停止**, a secret entered from
  its row, listed in the review, hidden in the output, written back, listed
  with its routine in the **シークレット** sheet and deleted there, a secret
  added by name, and a step's secret entered and added from the editor's chips
  (with the reversible test store, since the display has no keychain), an agent step's request
  answered in the step and its conversation opened in its vault, and an irori
  agent routine.
- `npm run test:routines` (`scripts/routines-acceptance.ts`) runs real Claude
  Code and Codex, or the one named, as agent steps in a disposable Git vault,
  and uses the person's allowance: a `run` step's output turned into a note by
  the agent, the change record, the conversation, no saved session, and a
  `[FAILED]` report failing its step. Permission requests are allowed by the
  script. As root, Claude Code runs in the standard mode, since it refuses
  `bypassPermissions` there.

## Limits

- No timed runs.
- Python was run through the real uv on Linux only; the macOS and Windows
  archives are pinned from GitHub's listing but were not downloaded on those
  systems. A script's packages come from PyPI on its first run.
- A secret given to a step is readable by other processes of the same user
  while the step runs. A value printed before the step writes it back shows in
  the live output until the step ends; the kept record hides it.
- Secrets were checked with a stand-in store only. Electron's `safeStorage`
  was measured refusing a Linux display without a keychain; the Keychain,
  DPAPI and a Linux secret service have not been tried. On macOS only saving a
  secret or running a step that names one touches the Keychain; an ad-hoc
  signed build is asked for the login password there, once per build.
- Changes under a vault's contents folders and in vaults that are not Git
  repositories are not in the change record.
- Agent steps ran on real Claude Code 2.1.280 and Codex 0.156.1 only
  ([STATUS-HISTORY](STATUS-HISTORY.md)).
- A step's `#!` interpreter is only found when the program starts; a missing
  one fails that step.
