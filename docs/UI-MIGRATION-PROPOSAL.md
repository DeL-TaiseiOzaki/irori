# UI migration proposal

Status: proposal, 2026-12-04. No product behavior or visual decision is adopted
by this document. The owner requested a major redesign study, with Codex as
the lead and the shared Claude Code workspace remaining usable.

## Evidence and open inputs

| Input | Observed | Consequence |
| --- | --- | --- |
| [Astryx decision](decisions/076-astryx-design-system.md), [UI direction](UI-DESIGN.md), current renderer source | Astryx already supplies tokens, controls and overlays; irori owns IDE-specific parts. | Explore composition and hierarchy before replacing component infrastructure. |
| [Emil Kowalski skills](https://github.com/emilkowalski/skills/tree/f2a50de0df80919bea4a498af1c7d2b38bce5ebf) | Design engineering, motion review and isolated variant exploration are available upstream. | Use them as craft guidance under irori's contributor contract. |
| [Microsoft's article source](https://github.com/microsoft/vscode-docs/blob/bd394d06dfe8beb46ff0124bce03f21fded07758/blogs/2026/10/15/modern-ui.md) | Developers asked for more compact spacing and a clearer connection between tabs and their editor. The team aligned editing and agent controls across layouts. | The study joins the selected tab to the note, uses dense file rows and shares Astryx color roles across the editor and companion. A user-controlled density setting and resizable dividers remain candidates for evaluation in Electron. |
| Owner-supplied parts sheet (16 stills) | Cards 01, 05 and 09 show press feedback, check feedback and a short save notification. | Try those on explicit save and reference selection. Use the existing theme roles and respect reduced motion. |

The shared checkout now has a working Xvfb display. Electron validation
still depends on the frozen app installation, which is blocked by access to
`cdn.sheetjs.com`.

## First exploration: the work surface

Compare the same task in three directions, using current Astryx tokens and
realistic disposable knowledge data. Keep the active note, its vault and the
agent's target visible in every direction. Change the arrangement rather than
offering three palettes of the same screen.

| Direction | Axis | Proposed composition | Cost to evaluate |
| --- | --- | --- | --- |
| Focus | Minimum persistent chrome | Keep the note central; reveal navigation and agent details through existing panel toggles. | More navigation actions; hidden running or waiting agents must remain discoverable. |
| Studio | Persistent parallel work | Keep vault navigation, editor and agent column alongside one another; make boundaries and headers quieter. | Less note width, especially with Japanese labels and a terminal open. |
| Context | Note and changes together | Fold the file tree and show the unsaved diff under the note. The same agent column stays on the right. | Check the remaining height for writing with a long diff. |

### Try the comparison

Open [the interactive work surface](prototypes/work-surface/index.html) from
the checkout in a browser, or serve the repository root with a local static
server and open `/docs/prototypes/work-surface/`. Studio opens first. Switch
between Focus, Studio and Context in the bottom bar. Use the theme selector to
try Hearth, Light and Dark. The layout is recorded in the URL fragment.

The right column has one identity, **エージェント**, in every layout. It follows
the existing vault column in [AgentColumn.tsx](../src/app/AgentColumn.tsx) and
uses its [stylesheet](../src/app/agent-panel.css). The provider and history
are at the top, conversation in the middle, references and composer below.
Switch layouts while typing an instruction; the same column stays mounted.
Conversation data and sends in this browser study are local fixtures.

Open a second note under **ファイル**, edit its body, and toggle **変更** in
the document toolbar. Context opens that diff under the document by default.
Choose **参照資料**, select a note, then check its chip in the composer.
**保存** or Ctrl/⌘+S saves the active note in browser storage. On a storage
error the note stays dirty and available for another save attempt.

### Parts used in the comparison

| Card | Interaction | Evaluation |
| --- | --- | --- |
| 01 · Button press | Pressing Save adds an inset shadow and lowers its label by 1 px. | Its hit area and surrounding text stay in place. |
| 05 · Check | A selected reference gains a short check transition; the source chip reflects the same selection. | Keyboard and mouse use the same native checkbox state. |
| 09 · Toast | A successful explicit save briefly names the note that was saved. | An unchanged note produces no new notification. An unsuccessful write reports the error and preserves the draft. |

Reduced motion shows each final state immediately. The gallery supplies
component ideas; the existing agent column supplies the visual baseline
across layouts. Progress rings and skeletons would require an actual wait
state to evaluate. The local study loads its fixtures synchronously.

## Candidate improvements to assess

| Current evidence | Proposed evaluation | Why |
| --- | --- | --- |
| `Rail.tsx` exposes vault groups, global destinations and activity states. | Separate global navigation, current vault identity and background activity through spacing and hierarchy. | Clarify where an action applies without losing the overview. |
| `StageTabs.tsx`, `SessionBoard.tsx` and panel headers share limited space. | Give note identity first priority and keep secondary actions contextual, with keyboard and focus access. | Reduce competing headers while preserving discoverability. |
| `shell.css` has Overview-to-vault transitions lasting hundreds of milliseconds. | Compare immediate keyboard navigation with a brief pointer-triggered spatial transition. | Frequent navigation should not wait for decorative motion; verify focus and interruption behavior before changing timing. |
| Existing tokens and common controls already encode theme roles. | Unify spacing and elevation through existing role aliases and Astryx values. | Avoid introducing another independent visual system. |
| Settings and panel visibility are already configurable. | Test how each composition preserves saved layouts and restores focus. | A visual refresh must remain compatible with existing work. |

Do not add Motion, a toast library, a replacement UI kit or a new token
generator just because a third-party skill mentions one. First test whether
the existing CSS, Astryx and panel infrastructure can express the design.

## Migration sequence

1. **Establish the baseline.** Unblock frozen dependency installation; run
   `npm run build`, `npm test` and the real Electron UI smokes. Capture the
   existing app with `scripts/ui-screens.ts` and the shared test desktop.
   Record themes, language, viewport, commit and fixture data with each image.
2. **Evaluate the supplied parts.** Check whether the save and reference cues
   are noticeable without interrupting writing, including with reduced motion.
3. **Compare the work surface.** Exercise note opening, Japanese editing,
   save, reference attachment and conversation continuity using disposable
   data. Compare the shell layouts with the same agent column in each.
4. **Migrate the selected shell.** Use a dedicated irori feature branch and a
   small PR for layout and navigation. Preserve editor mounting, dirty drafts,
   focus return, panel persistence and access to running sessions. Record a
   durable decision only after a direction has been selected.
5. **Migrate supporting surfaces.** Start with navigation and tabs; then
   evaluate search, settings and empty/error states. Preserve the existing
   agent column across layouts. Keep Astryx
   overlays together; avoid a second overlay stack. Change website styling
   only if the final product direction calls for it.
6. **Polish motion and verify.** Audit input feedback, interruption, animation
   frequency and reduced motion. Run the applicable behavior and renderer
   checks after each change. Remove temporary comparison code after selection
   unless the owner requests its retention.

## Acceptance gates

- Themes: Hearth, Light and Dark. Languages: Japanese and English. Test long
  vault names, empty and large lists, failures and disconnected resources.
- Screens: compare at 1280×800, 1440×960 and 1920×1080, including folded panels
  and a resized window; review actual Electron output, not only mockups.
- Keyboard: visible focus, command palette, panel shortcuts, dialogs and focus
  return. Reduced motion removes spatial movement without removing state.
- Data: editing, autosave, reopening, dirty navigation protection, reference
  chips and session state continue to work. Keep HostAPI, IPC/CSP and provider
  permissions unchanged unless a separate functional change is authorized.
- Verification: `npm run build`, `npm test`, and `npm run test:ui` for renderer
  changes. These are planned checks, not passing results in this instance.
  Native provider execution remains separately authorized and optional.
- Release: each shipping change follows the contributor contract's version,
  release-note and PR requirements. A documentation proposal ships no UI.

## Ownership

Codex remains the lead: it chooses scope, integrates bounded investigations,
reviews diffs and owns the final verification. Claude Code can use the same
physical skills under the shared workspace contract. No additional CLI,
account, model or worktree is required just to follow this plan. Shared skill
integration belongs in dev-irori; application implementation and design
decisions belong in irori. The retired extension and the KB template are not
redesign targets.
