# Integrated native terminal

The owner requested an embedded terminal with automatic detection of installed shells. The implementation reuses **xterm.js 6.0.0** and its **FitAddon 0.11.0** for rendering/input/resize, **node-pty 1.1.0** for native PTYs/Windows ConPTY, **default-shell** for the OS default, **which** for executable lookup, and the existing **tree-kill** dependency for child cleanup. No terminal emulation, escape-sequence parser or shell protocol is implemented by irori. [node-pty](https://github.com/microsoft/node-pty), [xterm.js](https://xtermjs.org/).

## User flow

Open a KB and choose **ターミナル** in the bottom bar. It starts the first detected shell in that KB's root, in a drawer at the foot of the KB's lane, below its vault panel, page and agents ([ADR 089](decisions/089-vault-lanes.md) D6); with one lane that is the width of the window beside the rail. Each lane has its own terminal and its header's terminal button; the bottom bar's button and Ctrl+` act on the focused lane. A lane's terminal keeps running as the focus moves between lanes, and while its vault has no lane it waits out of sight. In irori mode (and on the routines and irori agent screens) the same button opens irori mode's own terminal, a drawer in the same place that starts in the irori agent's folder. Each stays running, hidden, while the other screen is on show. Windows discovery includes PowerShell 7, Windows PowerShell, Command Prompt and Git Bash; macOS/Linux discovery starts with the user's default and reads `/etc/shells`. Only executables actually found are offered. Windows Terminal and iTerm are separate terminal frontends; their underlying shells are used inside irori.

Each KB keeps its own terminal: choosing another KB shows that KB's terminal, if open, and never silently changes a shell's cwd. Its header names that KB. Stop the process, choose another detected shell and press **開く** to restart. Closing the pane terminates its shell and descendants. Going home (choosing another workspace) while a terminal is open asks first, then closes it. Normal app closure confirms stopping live terminals/agents; renderer reload/crash stops old terminal sessions. Note/agent workflows do not require opening this pane.

## Copy and paste

The terminal uses the keys of each platform's own terminals. On Windows and Linux, Ctrl+C copies the selection and clears it; with nothing selected it is still the shell's interrupt. Ctrl+V pastes, and Ctrl+Shift+C/Ctrl+Shift+V copy and paste. On macOS, ⌘C and ⌘V go to the Edit menu, and Ctrl+C and Ctrl+V keep their meaning to the shell. A right click offers Copy, Paste and Select all on every platform. `terminalClipboardKey` (`src/domain/terminal-keys.ts`) decides which keys these are.

A copy runs inside the person's key press or click, where xterm's own copy handler writes the selection. A paste asks the host to run the window's Paste (`pasteText`), so the clipboard's text reaches xterm's paste event, bracketed when the shell asks for it, without crossing IPC. The window's permission handler still refuses clipboard reads from the renderer.

## Boundary and lifecycle

Terminal requests use the existing typed/Zod-validated HostAPI and trusted main-frame checks. The host validates the shell against its discovery list, resolves the registered KB root and creates a random session ID. Command input cannot supply a new executable, cwd or environment through IPC. Once opened by the user, this is an ordinary native shell with the user's permissions; it can run commands and change directories. It is not a KB sandbox or an agent with structured approval prompts.

The frontend loads xterm only on demand. Output is passed solely to xterm, with no raw HTML, external-link handlers, clipboard escape handlers or extra network listener. xterm write callbacks acknowledge consumed characters; node-pty pauses/resumes around bounded outstanding output, following [xterm flow-control guidance](https://xtermjs.org/docs/guides/flowcontrol/). Scrollback is bounded to 3,000 lines and the host caps concurrent sessions at four. Terminal transcripts are not persisted by irori; native shell history/configuration still belongs to the shell. Credential/build configuration variables are removed using the existing process environment helper.

Forge's native-unpack plugin and explicit unpacking of node-pty helpers preserve native binaries outside ASAR. Windows reuses node-pty 1.1's official Node-API prebuilds; an unnecessary Electron rebuild failed to recognize the runner's newer MSVC installation. The package smoke runs the actual packaged terminal and writes a Japanese file through keyboard input, using a copied installation outside the checkout. Shell discovery uses default-shell's named export because CJS host bundles must not double-wrap an ESM default export.

## Evidence and remaining acceptance

Native service tests cover shell detection, foreign shell/scope rejection, Japanese/spaced cwd and output-file creation, resizing, large-output backpressure, Ctrl-C, exit, stale input and foreground-child termination. The Electron UI test covers real keyboard input/file bytes, the smaller viewport/footer, stop/reopen and workspace switching. Package CI repeats terminal startup and file creation on Windows x64, macOS arm64 and Linux x64.

[Native CI run 34755088101](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34755088101) passes all three package jobs at `3d5678cba27cc0fbcae438a6e4bda13e8aff1449`, including terminal keyboard input/Japanese file bytes and bundled rclone startup. Record publication outcomes in [CHECKPOINT](CHECKPOINT.md). CI does not prove hardware IME behavior, all user shell profiles or every native CLI login/model journey. No model inference is part of these terminal tests.
