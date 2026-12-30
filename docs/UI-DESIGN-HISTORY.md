# UI direction: the record

How irori's interface came to its present rules: the sections of the earlier UI-DESIGN,
each as it was written at the time. **Nothing here is a rule today**: the rules are in [UI-DESIGN](UI-DESIGN.md),
which was this document until 2026-12-31 ([ADR 115](decisions/115-one-set-of-interface-rules.md)).
A section below is kept as evidence of what was decided and checked when; where it and
UI-DESIGN disagree, UI-DESIGN stands.

## Astryx — the design system (2026-11-28)

[ADR 076](decisions/076-astryx-design-system.md) makes
[Astryx](https://github.com/meta/astryx) irori's design system, in stages; where
this section and those below disagree, this section stands. The roles of ADR 053
hold, but their values are Astryx's.

- **Tokens.** `src/app/astryx-tokens.css` is written by
  `tsx scripts/astryx-tokens.ts` from the installed Astryx (core's tokens with
  the neutral theme's values, and each two-sided colour as `--light-…` and
  `--dark-…`); do not edit it. `tokens.css` names those tokens for every role.
  Use Astryx's tokens directly for what they name: `--radius-*`, `--spacing-*`,
  `--shadow-*`, `--duration-*`, `--ease-*`, `--color-*`.
- **Themes.** Hearth: Astryx's dark side on the chrome, its light side on the
  stage. Light and Dark are Astryx's light and dark throughout.
- **Type.** Figtree for the interface, Noto Sans JP or the system's Japanese
  face for Japanese, Geist Mono for code and the terminal. The body is 13 px;
  the root stays 16 px so Astryx's rem values hold.
- **Shape.** Controls and rows `--radius-element`, menus, popovers, dialogs and
  cards `--radius-container`, small marks `--radius-inner`, pills
  `--radius-full`, the instruction box `--radius-chat`. The stage is Astryx's
  elevated surface: rounded corners on the chrome, with the hairlines beside it
  shown only as a handle's focus colour.
- **Focus.** `--focus` is Astryx's accent resolved where it is drawn: no hue,
  dark on paper and light on graphite. A chosen option takes the accent with
  `--act-soft` (Astryx's muted accent) behind it.
- **Buttons** (0.3.4). Use `Button` and `IconButton` from `src/app/controls.tsx`,
  never a styled `<button>`. Variants are Astryx's: `primary` for a place's one
  action, `secondary`, `ghost` for quiet ones, and `destructive`. The size is
  `sm` on the chrome and `md` for a page's or a sheet's main actions. A rule for
  irori's own buttons inside a part selects `button:not(:where(.astryx-button))`.
- **Other controls** (0.3.6).
  - Checkboxes are `CheckboxInput` and switches are `Switch`.
  - A choice of views is `Segmented`, a radio group.
  - Shortcut hints are `Kbd` (`mod+…`) and counts are a neutral `Badge`.
  - A running mark is an `aria-hidden` `Spinner` beside its words, and an
    empty page is `EmptyState`.
  - Native fields take Astryx's input look from `style.css`; do not style a
    field's border, radius or focus ring in a component. A field framed with
    its icon or tools sits bare in a `field-frame`, which draws the one ring.
  - What is wrong with a field stands under it, by `FieldProblem.tsx` in every
    form: the words in the danger colour, named by the field's
    `aria-describedby`, and the red border. Both come once the person has typed
    and left the field or presses the primary button, which also moves the
    focus there, and go as soon as the value is right; a host's refusal goes
    once the field changes. What is no one field's stands beside the button
    that asked.
- **Overlays** (0.3.7).
  - Menus are `DropdownMenu` with `DropdownMenuItem` and their groups, radios
    and checkbox. A trigger is given through `renderTrigger`.
  - Right-click menus are `ContextMenu`, and popovers are `Popover`.
  - `Dialog.tsx` is Astryx's dialog. Do not draw a dialog's surface, backdrop
    or shadow in irori's CSS.
- **No Base UI** (0.3.8). Every overlay is Astryx's. ⌘K keeps irori's search,
  with Astryx's `Item` rows, buttons and keys.
- **Navigation** (0.3.9). Tree rows, tabs, the rail and the status bar follow
  Astryx's TreeList, Tab and SideNav: the overlay on hover, the muted accent
  or the accent line for what is on show. Style an open menu's trigger with
  `[aria-expanded='true']`.
- **Agent column, boards and start screen** (0.3.10).
  - A small labelled tag (a context chip, an attachment, a count) is drawn as
    Astryx's `Token`: the inner radius, the neutral fill, the medium weight.
  - The instruction box follows `ChatComposer`, the person's message the
    neutral compact bubble, a request or an error a `Banner`, and a card the
    bordered `ClickableCard`.
  - What is pointed at takes `--color-overlay-hover`; what is chosen or on
    show takes `--act-soft`. Space with Astryx's `--spacing-*`, not pixels.
- **Replies** (0.3.92, [ADR 099](decisions/099-replies-as-a-page.md)). A reply
  is set as a page: headings by level, formulas, figures of the vault, tables,
  and code with its language and a copy button (`src/app/reply/`). Sizes are in
  `em` of the log's text. Code is marked by weight and grey, a patch by the diff
  colours. The log and the composer keep to 820 px in a wide column.
- **Website** (0.3.11). The download site and its documentation import the
  neutral theme's fonts and `src/app/astryx-tokens.css`. Their roles map onto
  Astryx's values as the app's do; the documentation keeps the ember as its
  brand accent.

## 0.3.0 — Desktop IDE discipline and subtractive polish (2026-11-25)

Refines the ADR 053 colour-role system for readers coming from VS Code, Obsidian
and Notion while keeping every role boundary intact:

- **Palette.** Hearth pairs calibrated slate-graphite chrome (`#121417` /
  `#171a1e`) with crisp neutral paper (`#fbfbfa`) rather than warm cream, so the
  note stage stands out by luminance without tint cast. Light (`#ededeb` /
  `#ffffff`) and Dark (`#121417` / `#191c21`) share the same neutral ink scale,
  matched by `windowChrome` in `src/domain/window-frame.ts` and the download
  website.
- **Shell & grid.** A 52 px vector rail (`Icon` glyphs for `irori mode` and
  `Routines`, 34 px vault tiles) joins the vault explorer via a 1 px hairline.
  The stage bar, agent column header and session board header share a 42 px
  height.
- **Explorer & properties.** Nested `Tree` groups draw 1 px vertical indentation
  guides under parent chevrons; local vaults expose a direct settings button in
  `.brain-identity`. Notes without frontmatter properties keep `+ Add property`
  as a quiet ghost affordance until hovered or focused.
- **Settings (`⌘,` / `Ctrl+,`).** Opens from keyboard anywhere outside an active
  terminal, flattens sidebar navigation rows without nested group boxes, and
  filters sections live by name, summary and keywords.
- **Controls & copy.** Primary actions (`ArrowFillButton`) and the agent
  composer use rectilinear 6–10 px radii with restrained motion (`translateX`
  nudge, disabled under `prefers-reduced-motion: reduce`), and empty states
  name the next concrete action.

## One subject per screen, one meaning per colour (2026-11-01)

[ADR 053](decisions/053-priority-and-colour-roles.md) revises v5's visual
system; its levels and functions below still hold. Where this section and v5
disagree, this section stands.

- **Hierarchy.** The paper stage is the only lit surface; the rail, the vault
  panel, the agent columns and the status bar are one flat chrome surface
  joined by hairlines (the hairline is the resize handle). No island radius,
  gap or shadow, and no box around a home section.
- **Colour roles** (`src/app/tokens.css` lists them at the top): brand
  (`--brand`, the mark only), action (`--solid`/`--ink-solid`, one primary
  button per screen), focus (`--focus`, `--act*`), running (`--run*`,
  neutral and moving), attention (`--attn*`), danger (`--danger*`), identity
  (layers and vault colours), diff (`--add-*`, `--del-*`, inside diffs) and
  content (`--hue-*` with `-ink`, `--marker`: callouts and highlights inside a
  note, never irori's own controls).
  A normal outcome takes no colour. Do not add a colour that means two of these.
- **The agent** is marked by the `agent` icon and has no colour of its own; no
  sparkles, glows, shimmer or canned requests. Only a request waiting for the
  person breathes.
- **Real data.** Use `countLabel` for counts in badges, `shortWhen` for times
  (a broken one is `—`), `tabLabels` for tabs, a start-side ellipsis for
  paths and a `title` with the full text wherever text is cut.
- **Title bar** ([ADR 054](decisions/054-window-title-bar.md)). irori draws the
  window's top: one 36 px chrome bar with a hairline below, holding the menu
  button over the rail (Windows, Linux), the workspace tabs and empty space that
  moves the window. The system's controls are laid over its end in
  `windowChrome` colours; nothing else is placed in those 36 px.
- **Settings** ([ADR 055](decisions/055-settings-sheet.md),
  [ADR 057](decisions/057-settings-by-part.md)) are a modal sheet (`Dialog` with
  `closeOnBackdrop`) over a 10 px blur. The side lists framed groups (表示,
  エージェント with 共通 / irori agent / vault agent, 自動化, アカウントと更新),
  each entry with its current value; the entry chosen shows its part alone.
  Every row has a visible description; a choice is tiles with the chosen one in
  the focus colour and a check, on/off is a switch that says オン/オフ, and a
  setting kept elsewhere is **開く** with a chevron.
- **The window and its items** ([ADR 059](decisions/059-the-window-shows-the-work.md)).
  The window holds the work and the way to it: the note, the conversation, the
  vault's files. A control that sets how irori behaves, or a developer's tool,
  is a _window item_ (`src/domain/window-items.ts`): drawn only where
  `useWindowItems()` says so and listed under 表示 → 画面に出すもの with what it
  adds and what holds while it is off. Do not add a setting to the window. Add
  it to the settings, and make it an item if a person may want it at hand. What
  is in use (full access, an open terminal, a hidden page) keeps its control in
  view.
- **Folding the layers** (0.3.12, updated in 0.3.49). Each lane header groups
  Files, Page, Agents and Terminal. Narrow lanes keep their buttons as icons
  with accessible names and hints. The vault panel is
  `collapsible` to 0 px: dragged past its minimum, folded by choosing the vault
  on show again in the rail (the control that stays in view), or by
  Ctrl/⌘+Shift+E; a double-click on its edge brings back its default width. A
  fold from the rail or the keyboard is saved with the island layout as a drag
  is. The page folds only beside the agents (Ctrl/⌘+Shift+P opens them first);
  the agents open and close with Ctrl/⌘+Shift+A as with their toggle. A folded
  pane is `inert`. Ctrl+B stays the editor's bold.
  irori mode (0.3.45) folds its main part (the map, the files, the routines)
  and the irori agent's columns the same way, with Ctrl/⌘+Shift+P and A and
  the header's **メイン** and **エージェント**, as a lane's header does (ADR 089
  D2). The main part is `collapsible` only beside the agents, and the first
  column holds the button that brings it back.
  The session board (0.3.15) hides with its own header button and comes back
  with Ctrl/⌘+Shift+B, in a vault and in irori mode. Both set its window item
  (`sessions`), so the settings show the same choice and it holds over a
  restart; it is not a collapsible pane, whose saved 0 px would hide it again
  each time it returns.
- **The agent's column** (ADR 059 decision 9). The instruction box is the
  column's one lifted surface: `--composer` with `--composer-shadow`, a 20 px
  radius, and a ring in the focus colour while it is written in. What sits on it
  is round and quiet: chips (`--chip`) for what the request is about, 30 px
  round tools, the conversation's menu button and a 32 px round send button,
  solid when there is something to send and an outline when not. How the
  conversation runs (model, thinking level, access) is one menu, `RunSettings`;
  do not add a select to the box. An empty conversation names the agent in one
  sentence. Full access is the attention colour on the menu's button.
- **Menus.** `.menu` is translucent over a backdrop blur. A menu in parts names
  each part with `.menu-label`; a choice that needs a second line puts both in
  `.menu-text`, and a remark goes in `.menu-note`. Short, few choices (thinking
  levels) are a row of chips, the chosen one in the focus colour.
- **Checking.** `tsx scripts/ui-screens.ts hearth-ja dark-en light-ja`, as for v5.

## v5 — brains, your AI and each brain's AI (2026-09-25)

The owner approved the v5 design and switched irori to it entirely; see
[ADR 014](decisions/014-ui-v5.md) for the decisions. The owner's private design
canvas (English and 日本語 pages, 13 artboards each) is the visual reference.
Everything below this section is the history of the earlier layout.

- **Levels.** Overview (the workspace's brains) → Brain (one brain's Schema,
  Knowledge and Contents, its home, changes, graph and records) → Note.
- **Shell.** A 64 px rail on the graphite backdrop holds the irori mark (back to
  the workspace choice), the Overview entry, the dedicated Routines entry,
  the workspace's brains in their
  order as 40 px tiles, adding a brain, search and settings. A brain's context
  menu gathers it into a named group; the group's button opens and closes it
  (closed, one 40 px folder of small tiles that carries its brains' AI state;
  open, a band behind its brains). Groups and their state are kept per
  workspace on the device. Islands sit on the
  backdrop with 8 px gaps and a 14 px radius: the brain panel (280 px), the
  paper stage and the brain's AI panel (352 px), all resizable and remembered on
  the device. Search and Add a vault live on the rail, including in irori mode.
  A 28 px status bar shows workspace messages, activity while runs or approvals
  are pending, and optionally the app version. The current vault and optional
  branch appear only in the vault view.
- **Overview.** The rail's map button shows every brain of the workspace
  instead of one brain's islands, which stay mounted underneath. **マッピング**
  (called **地図** before 0.2.83) lays
  brains out in the workspace's order, four to a row (`src/domain/overview.ts`, replaceable; no category areas since 0.1.87;
  each SSH host's vaults in a box of their own below this computer's since 0.2.83) with
  reference lines between brains and a **Brain の AI** island (state, request,
  stop, resume, send); **並列** shows AI / Schema / Knowledge / Contents per
  brain. Each brain's AI runs independently of the one on show.
- **Tokens.** `src/app/tokens.css` holds the three themes (hearth, light, dark)
  with the canvas's exact values: chrome (`--bg --panel --raised --raised-2
--field --hair* --tx*`), stage (`--stage* --card --rule* --ink*`), the AI's
  ember (`--ember* --on-ember`), layer colours (`--schema --know --cont` and
  their `-ink` forms) and the eight brain colours (`--t-*`). The names used
  before v5 remain as aliases for components not yet restyled.
- **Type.** Geist and Geist Mono are bundled as variable woff2 files; Japanese
  uses Noto Sans JP when installed and the system Japanese font otherwise. The
  reader's Markdown font setting still applies to notes.
- **Colour roles.** Superseded by ADR 053 above. (v5: ember was only for the
  AI — sparkles, running and waiting states, send and allow.) Layers are told
  apart by icon colour only.
- **Motion.** Hover and press 140 ms, tabs and chips 200 ms, panels and sheets
  320 ms on `cubic-bezier(.2,.8,.2,1)`; ambient loops (the running ring, the
  waiting halo, glows) stop under reduced motion. Moving from the Overview into a
  brain is a zoom (`goToLevel` in `main.tsx`, `level-*` in `shell.css`): the
  Overview grows ×2.3 around the chosen brain and fades while the brain's
  islands rise from ×0.9, about 560 ms; going back reverses it. Under reduced
  motion the levels switch at once. Sheets rise 8 px over a fading backdrop; a
  permission request arrives with a small overshoot, then breathes.
- **Checking against the canvas.** `tsx scripts/ui-screens.ts [theme-lang …]`
  (for example `hearth-ja dark-en light-ja`) writes the main screens to
  `test-results/screens/` with placeholder brains, to compare with the canvas's
  artboards.

## Before v5

### UI direction — 2026-09-13

Palette update, 2026-09-15: the colours below are still the product's direction,
but they are no longer written into the stylesheet. Every colour now resolves
through a semantic token, and a second designed palette follows the operating
system theme — see [ADR 003](decisions/003-ui-foundation.md) for the roles and
[ADR 004](decisions/004-ui-library-adoption.md) for the editor chrome that follows
them. Read the token block in `src/app/style.css` for current values, and
[UI findings](UI-FINDINGS-2026-09-15.md) for what is still open.

The [0.1.4 daily-workflow follow-up](DAILY-WORKFLOW.md) supersedes the earlier
assistant and Git sheet layout. It retains the palette and typography while
moving session/CLI diagnostics into an optional menu, placing reference chips
and agent selection by the composer, and introducing a nonmodal source-control
sidebar. Final Electron screenshots were inspected for both the assistant and
source control beside a document. Completed request notices use compact text;
the editable document remains mounted while reviewing a Git diff.

Ontology follow-up: retain the existing Paper/Ink/Ember palette and typography, with a wide native dialog for optional graph exploration. Parent links use solid ember lines; general relations use dashed gray arrows. Group and descendant filters, visible totals, zoom/fit controls and a semantic entity/note table provide multiple ways to navigate. CSV editing stays in the existing source editor with a separate paginated table projection. The actual Electron screenshot (`test-results/irori-ontology.png`, ignored) was inspected: labels, filter controls, selected-node note action and entity table are legible; longer tables scroll. The dialog restores focus, and the UI test verifies graph/table/note and agent-request paths. No generated image or custom canvas engine is used.

Workspace follow-up: applied the local frontend-design skill to the independent Drive section. Retain Graphite `#25282c`, Raised graphite `#303439`, Paper `#fafaf8`, Ink `#22292e`, Ember `#c88435` and Noto Sans JP/system typography. Keep left alignment, existing tree controls and a quiet document column; add a bounded full-width Drive section beneath the layer explorer rather than another modal navigation system. Category selection moves into optional display settings. The real Electron screenshot was reviewed at desktop size: both attachment names/statuses and the active note remain visible. [WORKSPACE-DRIVE](WORKSPACE-DRIVE.md) records behavior and regression evidence. No image assets or original five-pane reference were modified.

### Skills researched and used

- Anthropic [frontend-design](https://github.com/anthropics/skills/tree/34040c9c568585f6929bedeaad110ad08f079624/skills/frontend-design): selected for deliberate product-specific visual direction, typography, content and screenshot critique. Installed locally at that revision.
- Vercel [web-design-guidelines](https://github.com/vercel-labs/agent-skills/tree/063bee94c3f4df8453406c830b0a7df0f2860278/skills/web-design-guidelines): selected for an implementation review of `src/app`, especially focus, naming, image dimensions, long content, scrolling and motion. Installed locally at that revision; current [review rules](https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md) were read before review.
- [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) was also considered. Its broader design-generation workflow was not needed for this focused pass on an existing desktop editor.

These are development aids installed in the agent's local skills directory, not runtime dependencies or instructions imposed on users' KBs.

### Plan and critique before implementation

irori is a writing workspace joining independent repositories and cloud materials. Preserve the user's three-row/five-pane map and the chosen folded-paper/flame icon. The memorable element is the paired personal/team navigation, with a quiet document surface beside it.

| Token           | Value     | Purpose                                             |
| --------------- | --------- | --------------------------------------------------- |
| Graphite        | `#25282c` | Navigation background, echoes the icon's black tile |
| Raised graphite | `#303439` | Selected workspace and navigation interaction       |
| Paper           | `#fafaf8` | Quiet writing surface                               |
| Ink             | `#22292e` | Text on light surfaces                              |
| Ember           | `#c88435` | Restrained flame-derived accents and active markers |
| Rule            | `#dfe3e5` | Light-surface structure                             |

Typography: use locally available Noto Sans JP with system fallbacks for Japanese UI and documents; a compact scale of 12/13/14/16/24/32 px. Use readable secondary text, tabular numbers only where useful, and comfortable document line-height. No downloaded font or decorative display face is required for writing work.

Layout: left-aligned compact navigation, a broad readable document column, and an optional right assistant sheet. Startup uses a narrow graphite introduction beside saved workspaces and repository selection.

```text
┌─────────────────────┬────────────────────────┬───────────────┐
│ irori / workspace   │ scope › selected note  │ assistant     │
│ Schema              ├────────────────────────┤ provider      │
├──────────┬──────────┤ document / source      │ conversation  │
│ Personal │ Teams    │                        │               │
│ notes    │ notes    │       document         │               │
├──────────┼──────────┤                        │               │
│ Personal │ Teams    │                        │ prompt        │
│ sources  │ sources  │ save state             │               │
└──────────┴──────────┴────────────────────────┴───────────────┘
```

Critique: a dark panel with an arbitrary neon accent would be generic. Use the supplied icon's restrained amber instead, preserve a light writing area, and spend visual contrast on repository ownership and the selected note. Remove redundant nested card borders and all-caps captions; keep borders where they separate the five functional panes. Use a small consistent set of decorative SVG interface icons, visible keyboard focus and reduced-motion handling. Preserve actual states and permission wording rather than inventing activity statistics or fake cloud connectivity.

### Implemented result and screenshot critique

The app now uses the graphite navigation and paper document tokens. Startup, workspace switching, five-pane headings, file selection, document/source controls, cloud forms and the assistant share the same typography and focus rules. The supplied PNG remains byte-identical. Decorative SVGs no longer pollute accessible button names. The welcome view provides a note-creation action; assistant suggestions fill and focus the composer and require the existing explicit run action to execute.

Screenshots of the real Electron renderer were inspected for startup, the five panes, document/assistant and cloud forms. This caught a squeezed provider selector and a form-selector specificity conflict; both were corrected. The assistant's provider name now gets a minimum usable width, with repository context on its own row. The reference's ownership geometry remains intact. Thin separators replace nested scope cards; amber marks only active ownership and key interactions.

### Guidelines review (`src/app`)

Resolved in this pass:

- `src/app/Icon.tsx`: decorative icons are hidden from assistive technology; existing icon-only actions retain explicit names.
- `src/app/Startup.tsx`, `src/app/main.tsx`: brand images have explicit dimensions; the main editor has a keyboard skip target.
- `src/app/style.css`: visible focus, readable secondary colors, long-name truncation, modal/pane scroll containment, explicit transition properties and reduced-motion handling.
- `src/app/style.css`: the provider selector retains readable width; radio controls keep their native size and whole-label hit area.

Existing follow-ups outside this visual pass (not a claim of complete accessibility conformance):

- `src/app/Startup.tsx:52`, `src/app/main.tsx:829`, `src/app/Connections.tsx:150`: dialogs still need unified focus trapping/return, Escape handling and consistent semantics across forms.
- `src/app/LayerExplorer.tsx:58`: directory reads are lazy/bounded, but large expanded trees still need measured virtualization and keyboard tree navigation.
- `src/app/style.css`: startup adapts to narrow viewports; the five-pane editor remains a desktop interface with horizontal overflow on very small screens.

### Verification

- `npm run build`: passed; existing dependency annotation and bundle-size warnings remain.
- `npm test`: 30 passed, 0 failed, four opt-in native probes skipped.
- `xvfb-run -a npm run test:ui`: all four scripts passed after the final style corrections; no renderer page errors reported. Includes editing/saving, cloud management fixtures, harness protocol fixtures, ownership/dirty-switch protection and suggestion fill/focus without a run.
- `git diff --check` and formatting checks: passed.
- Ignored screenshot evidence: `test-results/irori-startup.png`, `irori-layered-explorer.png`, `irori-cloud-connections.png` and `irori-modern-vm.png`.

The live VM viewer was rebuilt/restarted with existing sample notes retained. No model inference, Google authentication or actual cloud mounting was performed for this UI change. No deployment or release is implied.

## Show, don't tell UI refresh (0.3.14)

See [ADR 077](decisions/077-show-dont-tell-ui.md) and [BEHAVIOR-NOTES.md](BEHAVIOR-NOTES.md). Following the Astryx design integration (0.3.3–0.3.11), explanatory prose paragraphs, normal-state status labels, and inline hints were removed across Settings, dock columns, mapping/files overview, and secondary dialogs without changing shortcuts, pane structure, accessibility labels, error alerts, or confirmations. Visual controls (`ThemeThumb`, `SpacingGlyph`, `MarginGlyph`, interactive `WindowDiagram`, live vault layer chips, and `.ontology-metrics` pills) replace inline text descriptions, while detailed behavioral rules live in `docs/BEHAVIOR-NOTES.md`.
