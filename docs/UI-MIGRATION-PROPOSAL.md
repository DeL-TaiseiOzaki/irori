# UI migration proposal

Status: proposal, 2026-12-04. No product behavior or visual decision is adopted
by this document. The owner requested a major redesign study, with Codex as
the lead and the shared Claude Code workspace remaining usable.

## Evidence and open inputs

| Input | Observed | Consequence |
| --- | --- | --- |
| [Astryx decision](decisions/076-astryx-design-system.md), [UI direction](UI-DESIGN.md), current renderer source | Astryx already supplies tokens, controls and overlays; irori owns IDE-specific parts. | Explore composition and hierarchy before replacing component infrastructure. |
| [Emil Kowalski skills](https://github.com/emilkowalski/skills/tree/f2a50de0df80919bea4a498af1c7d2b38bce5ebf) | Design engineering, motion review and isolated variant exploration are available upstream. | Use them as craft guidance under irori's contributor contract. |
| [VS Code modern UI article](https://code.visualstudio.com/blogs/2026/10/15/modern-ui) | The cloud proxy denied the request before the article body was received. | Article-specific observations and adoption decisions remain pending. This is a reference article, not an installable skill. |
| [Requested video](https://x.com/UT_Codex/status/2126870023927111892/video/1) | Retrieval denied; no frames or audio observed. | Do not attribute any proposed layout, animation or interaction to the video yet. |

The application has not been rendered in this cloud instance: dependency
installation is blocked by access to `cdn.sheetjs.com`, and `xvfb-run` is
absent. Source observations below are hypotheses for an actual screen review,
not measured usability or performance defects.

## First exploration: the work surface

Compare the same task in three directions, using current Astryx tokens and
realistic disposable knowledge data. Keep the active note, its vault and the
agent's target visible in every direction. Change the arrangement rather than
offering three palettes of the same screen.

| Direction | Axis | Proposed composition | Cost to evaluate |
| --- | --- | --- | --- |
| Focus | Minimum persistent chrome | Keep the note central; reveal navigation and agent details through existing panel toggles. | More navigation actions; hidden running or waiting agents must remain discoverable. |
| Studio | Persistent parallel work | Keep vault navigation, editor and agent column alongside one another; make boundaries and headers quieter. | Less note width, especially with Japanese labels and a terminal open. |
| Context | Task-driven supporting panels | Keep the note stable while the supporting area switches between references, changes and agent work. | Mode awareness and preserved panel state need explicit interaction tests. |

Start with the editor shell and one agent column, not the entire application.
Explore in a disposable prototype surface without replacing production views.
Use the shared `prototype` skill when building the comparison; selection and
production promotion follow its documented workflow. This document does not
select a winner or claim those variants already exist.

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
2. **Review the requested references.** Read the article and watch the video.
   Record video timestamps and concrete features in an adoption table: source,
   observed behavior, irori equivalent, benefit, compatibility and decision.
   Preserve an explicit rejected/deferred column. Avoid copying a whole IDE
   layout before testing its value for note-centered work.
3. **Compare the work surface.** Build the three isolated variants above.
   Exercise note opening, Japanese editing, save, agent target selection,
   reference attachment and permission review using disposable data. Do not
   make real provider requests as part of visual exploration.
4. **Migrate the selected shell.** Use a dedicated irori feature branch and a
   small PR for layout and navigation. Preserve editor mounting, dirty drafts,
   focus return, panel persistence and access to running sessions. Record a
   durable decision only after a direction has been selected.
5. **Migrate supporting surfaces.** Separate PRs for navigation/tabs, agent
   work/session board, then search/settings/empty/error states. Keep Astryx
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
