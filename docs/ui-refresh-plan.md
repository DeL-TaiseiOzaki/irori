# UI refresh plan

Status: **built on the branch `feat/ui-refresh`, 2026-12-31; not pushed**. The owner
approved the direction on 2026-12-31 with the [decisions](#6-decisions) below. This file
is the working record of the refresh: sections 1 to 6 are the plan as it was approved,
[section 7](#7-what-was-built) says what was built and where it departs from the plan, and
the [progress table](#progress) says how far each step went. The rules that hold from here
on are [UI-DESIGN](UI-DESIGN.md), not this file.

Scope: the desktop renderer (`src/app`, `src/editor`). The API, data
structures, routing and business logic (`src/domain`, `src/host`, `src/agents`,
`src/cloud`, `src/git`, `src/remote*`) are not changed.

## 1. Where irori stands (Phase 1)

Measured on `origin/main` 26baaf23 (0.3.102) in a separate worktree, with a
disposable workspace of three sample vaults and stand-in CLI agents. No
production data, account or provider was used.

`main` moved to faa0decf (0.3.103) during the measurement, when pull request
#1077 merged. That merge changes no style sheet and seven lines of
`src/app/main.tsx`, so the screens and counts below hold for it. The checks
are taken again at the branch point when Phase 3 starts, and that run is the
one the result is compared with.

### Stack

- Electron 44, React 19.3, TypeScript 7, Vite 6.
- Styling: plain CSS, 44 hand-written style sheets (about 21,000 lines, 9,511
  declarations) plus the generated `src/app/astryx-tokens.css`.
- Design system: Astryx (`@astryxdesign/core` 0.7.17, MIT, about 100 components)
  under [ADR 076](decisions/076-astryx-design-system.md);
  `src/app/controls.tsx` adapts its Button, IconButton and Segmented.
  lucide-react icons. No Tailwind, no ESLint, no stylelint; the lint step is
  `prettier --check`.
- Existing design records: [UI-DESIGN](UI-DESIGN.md), ADR 053 (colour roles),
  ADR 076 (Astryx), ADR 077 (show, don't tell).

### Screens and main flows

48 screens were captured: start screen; vault home, note, explorer (long tree,
row menu); agent column (empty, reply, request, error, running, run menu);
session board; search (results, none); vault menu, vault settings, a field
problem; changes; ontology; records; connect a folder; terminal; an empty
vault; a team vault; irori mode (agent only, mapping, columns, files, the irori
agent's Schema); routines and the routine editor; settings (15 sections);
add a vault.

Main flows: choose a workspace and open a note; ask the vault agent and answer
its request; review changes and commit; search across vaults; add a vault and
change its settings; give the irori agent work across vaults; write a routine;
change settings.

### Checks before any change

| Check | Result |
| --- | --- |
| `tsc --noEmit` | pass |
| `prettier --check src prompts scripts tests` | pass |
| `vite build`, `scripts/build-host.mjs` | pass |
| `tsx --test tests/*.test.ts` | 1,494 tests: 1,489 pass, 0 fail, 5 skipped |
| UI smokes, all three CI groups | 58 run: 57 pass, 1 fail (`explorer`) |

The `explorer` smoke fails where it sends a folder to the system trash: the
compute node has no trash. The same smoke passes in CI. It is treated as an
environment failure, and the comparison after the change is against these
numbers.

### Widths

The window cannot be narrower than 980 × 680 (`src/host/main.ts`). 1280 and
980 are what a person can see; 768 and 375 were captured by lifting the limit
in the test run only, as a stress test. No page-level horizontal scroll
appeared at any of the four widths.

### Kinds of values in use

Counted by `count-values.mjs` over the 44 hand-written style sheets.

| Property | Distinct values | Written out, not a token | Notes |
| --- | --- | --- | --- |
| Colour literals | 24 | 40 uses | plus 19 ad hoc `color-mix()` forms; roles are well tokenised |
| Font size | 48 | 493 of 499 | 12, 12.5, 11.5, 13, 11, 14, 13.5, 15, 10.5 px …; on screen, eight sizes between 10.5 and 14 px |
| Font weight | 8 | — | 400, 450, 500, 550, 560, 600, 650, 700 |
| Line height | 19 | — | |
| Radius | 18 | 26 of 319 | already tokens almost everywhere |
| Shadow | 64 | 135 | mostly 1 px inset hairlines |
| Spacing (padding, margin, gap) | 70 | 1,119 against 401 by token | about 300 declarations are off the 2/4 px grid: 5, 7, 9, 11, 14, 18, 22 px |
| Control and bar heights | 11+ | — | bars at 30, 32, 34, 36, 38, 40, 42, 46 px |
| z-index | 14 | — | no scale |
| Duration | 24 | 52 | `ease` 43 times beside Astryx's curve |
| Breakpoints | 12 | — | 300 to 1180 px |

Markup: 170 raw `<button>` beside 231 `Button` and 89 `IconButton`; 30 native
`<select>` in 12 files; 17 `*-empty` class families; 7 chip families; about 10
error-box families.

### Problems

Severity: **High** blocks reading or operating, or breaks WCAG 2.2 AA;
**Medium** is inconsistency a person notices; **Low** is polish or cannot be
reached today.

| # | Screen · file | Problem | Effect on the person | Sev. |
| --- | --- | --- | --- | --- |
| H1 | Ontology · `views.css:471` | Chip text 1.63:1 (stage ink on a chrome fill) | The counts cannot be read | High |
| H2 | Agent reply · `agent-panel.css:1456` | Code block's language and "code" switch 2.68:1 | Hard to read; below 4.5:1 | High |
| H3 | Session board, search · `session-board.css:216,229`, `views.css:935` | Secondary text on a selected or hovered row 3.47:1 | The row being acted on is the least readable | High |
| H4 | Properties, ontology · `page-properties.css:208`, `views.css:438` | Warning chips 4.18:1 | "Required" and the drift count fall under 4.5:1 | High |
| H5 | Changes, reply (light, dark) · `git-panel.css:512,518`, reply patch | Diff marks and patch lines 3.54–4.36:1 | Added and removed lines are hard to read | High |
| H6 | Every screen · tab close 20×20, session close 18×18, tree row action 22×22, chip remove 16×16, properties remove 24×19, branch switch 34×19 | Pointer targets under 24×24 with neighbours inside the spacing circle (WCAG 2.2 SC 2.5.8) | Mis-clicks: closing a tab instead of choosing it | High |
| H7 | irori mode · `overview.css:16` | A folded main part keeps a Tab stop that shows nothing | Keyboard focus disappears for one stop | High |
| H8 | All style sheets | Font sizes and spacing are written out (table above) | The source of the visible unevenness; every new screen adds values | High |
| M1 | Explorer · `BrainPanel.tsx` | No tree role or arrow keys; every row and its "…" is a Tab stop (60+ to pass the tree; a skip link exists) | Slow by keyboard; a screen reader hears a flat list | Medium |
| M2 | Lane header, stage bar, Git · `shell.css:448`, `stage.css:51` | Buttons are 14 px semibold beside 11–13 px titles; at 980 px the title is cut ("prompt-cac…") while buttons keep their width | The action outweighs the name of what is open | Medium |
| M3 | Agent box, properties, routines, start, overview, you · seven `*-chip` families | Heights 24/26/36, text 11.5–13 px, three radii | The same thing looks like different things | Medium |
| M4 | Explorer, boards, records · 17 `*-empty` families | Four idioms: "まだありません", "—", an icon alone, a sentence | Empty reads differently from place to place | Medium |
| M5 | Tree, search, overview, routines, viewer · about 10 error families | Padding, radius and wash differ | Errors do not look like one kind of event | Medium |
| M6 | Routine editor, records, terminal, properties · 30 `<select>` | The system's arrow and height beside Astryx fields and menus | Two looks for "choose one" | Medium |
| M7 | All panes | Bars at eight heights between 30 and 46 px | Neighbouring panes do not line up | Medium |
| M8 | Add a vault, vault settings, routine editor | Three looks for a choice of views inside a dialog | Same control, different feedback | Medium |
| M9 | Explorer · `brain-panel.css:56` | The Schema section scrolls on its own beside Knowledge: two scrollbars, a row cut in half | Unclear which list is scrolling | Medium |
| M10 | Ontology at 980 px | Table columns break letter by letter | The table cannot be read at the smallest window | Medium |
| M11 | Vault settings, a field problem | The label scrolls under the dialog's header when the problem shows | The field loses its name when it most needs it | Medium |
| M12 | Routines, irori mode | A 20 px title with five unlabeled icon buttons; bar height unlike the others | The header reads as another application | Medium |
| M13 | irori mode | "irori agent / vault agent" spans the whole column | A view switch reads as two large buttons | Medium |
| M14 | irori mode, files, at 980 px | Tree names cut to four letters beside an empty page | Files cannot be told apart at the smallest window | Medium |
| M15 | Records · `run-changes.css:146` | Headings, native `details` and a grey form block unlike other stage views | A stage view that looks unfinished | Medium |
| L1 | All | Eight font weights, of which four are in-between (450, 550, 560, 650) | Slight unevenness | Low |
| L2 | All | 24 durations; `ease` beside Astryx's curve | Motion feels uneven | Low |
| L3 | All | 14 z-index values, 12 breakpoints | Maintenance risk | Low |
| L4 | Forced 768 and 375 px (not reachable) | "セッション" wraps, the settings title stands one letter per line, the terminal header wraps, vault preview cards are clipped | None today; shows which headers lack `nowrap` and a minimum | Low |
| L5 | Settings | The settings dialog is dark while other dialogs are paper in the Hearth theme | Possibly intended; to confirm against ADR 076 before touching | Low |

Checked and found in order: text that is cut always carries its full text as a
title (103 cut texts, none without); a running state uses Astryx's `Spinner`;
focus is visible on every stop except H7; reduced motion is honoured globally
in `tokens.css`. The React Flow credit (2.85:1) is third-party; Astryx's
disabled checkbox label is exempt as inactive.

Evidence, outside this repository: dev-irori
`.local/ui-review/2026-12-30-ui-refresh/` — `before.html` (all screens, four
widths, three themes), `before/audit/*.json` (contrast, sizes, targets),
`before/focus/*.json` (Tab walks), `audit/before-values.txt`, `logs/`.

## 2. The guideline

### Chosen: Fluent 2, read as rules over Astryx's numbers

One foundation: **Fluent 2**. No supplement.

irori already has one numeric system. ADR 076 made Astryx's tokens irori's
values, and Astryx's components are built on them. Replacing those numbers
would re-skin every Astryx component, and applying a second scale beside them
is exactly the mixing this refresh is meant to remove. So the question was
which guideline can govern *how the numbers are used* without bringing a
second set of numbers.

Read on the official pages on 2026-12-30:

| Fluent 2 (official) | Astryx (installed) | Outcome |
| --- | --- | --- |
| "The base unit is four pixels." Ramp 0, 2, 4, 6, 8, 10, 12, 16, 20, 24, 28, 32, 36, 40, 48, 52, 56 | 0, 2, 4, 6, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48 | Same grid; 13 of Astryx's 15 steps are Fluent's. Astryx's tokens are used |
| Web type ramp 10/14, 12/16, 14/20, 16/22, 20/26, 24/32, 28/36 … | 10, 12, 14, 17, 20, 24, 29 … | Same at 10, 12, 14, 20, 24. Astryx's sizes are used |
| Radius 0, 2, 4, 8, 12, circle | 6, 10, 12, 28, full | Differs. Astryx's stand (ADR 076) |
| Contrast 4.5:1 text, 3:1 large; "meet or surpass WCAG 2.1 AA" | — | Adopted, raised to WCAG 2.2 AA as the owner asked |
| Layout: proximity, hierarchy, alignment; reposition, resize, reflow, show/hide, re-architect | — | Adopted as the rules for panes |
| Breakpoints 320–479, 480–639, 640–1023, 1024–1365, 1366–1919, 1920+ | — | Adopted for pane and window thresholds |
| Touch targets 44×44 (iOS and web) | controls 28/32/36 | irori is pointer-driven and dense: WCAG 2.2's 24×24 is the floor, Astryx's sizes the norm. A stated departure |
| Motion: principles only; durations and curves could not be read on the page | 125/300/700 ms, `cubic-bezier(0.24,1,0.4,1)` | Astryx's values. Nothing is claimed as Fluent's |

What Fluent 2 adds that irori lacks: a rule that every length sits on the
4 px grid, a type ramp with one size and line height per role, the grouping
and hierarchy principles for dense panes, and named responsive techniques.

### Not chosen

| Guideline | Why not (from the official page) |
| --- | --- |
| Apple HIG | Layout guidance is per Apple platform and gives no general spacing scale; irori ships on Windows, macOS and Linux |
| Material Design 3 | Read on Android's developer guide: window size classes at 600/840/1200/1600 dp, written for Android apps and touch. The m3.material.io page was not read |
| IBM Carbon | Spacing 2, 4, 8, 12, 16, 24, 32, 40, 48 … lacks 6, 20, 28 and 36, which Astryx's components use: a second scale |
| Atlassian | 8 px base unit; 0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40 … lacks 28 and 36. Close, but further than Fluent |
| Ant Design | 8 px base on a 24-column grid for admin pages; its spacing arrays are in images that could only be read in part |

## 3. Tokens

Names are Astryx's where Astryx has the value; a token irori adds is marked
**own**. Every value below renders as today unless marked *changes*.

**Colour.** The roles of `tokens.css` stay. Added: an ink for secondary text on
a selected or hovered fill (H3), a warning ink that reaches 4.5:1 on its wash
(H4), diff inks for the three themes (H5). The 24 literals and 19 `color-mix()`
forms become named roles or a listed exception (vault tile colours, terminal
and diagram palettes).

**Type** (interface text; a note's own typography stays as the person set it).

| Token | Size / line | Source | Use |
| --- | --- | --- | --- |
| `--type-caption` (own) | 11 / 16 | — | counts, meta lines, section labels |
| `--type-label` | 12 / 16 | Astryx `sm`, Fluent Caption 1 | secondary text, chips, status bar |
| `--type-body` (own) | 13 / 20 | ADR 076 | rows, menus, fields, messages, chrome buttons |
| `--type-strong` | 14 / 20 | Astryx `base`, Fluent Body 1 | pane titles, section titles, sheet buttons |
| `--type-title` | 17 / 24 | Astryx `lg` | dialog and view titles |
| `--type-heading` | 20 / 28 | Astryx `xl` | page headings |
| `--type-display` | 24 / 32 | Astryx `2xl`, Fluent Title 3 | a vault's name, the start screen |

48 sizes become 7; 10.5, 11.5, 12.5, 13.5 and 15 px go (*changes*, by half a
pixel). Weights 400, 500, 600, and 700 for a note's headings only. The names
are `--type-*` because Astryx already uses `--text-*` for its own roles.

**Spacing.** Astryx `--spacing-*` only: 0, 2, 4, 6, 8, 12, 16, 20, 24, 28, 32,
36, 40, 44, 48, plus `--spacing-2-5` = 10 px (**own**; 177 declarations use
10 px today and it is a step of Fluent's ramp). 5, 7, 9, 11, 14, 18 and 22 px
move to the nearest step (*changes*, by 1–2 px, about 280 declarations): a tie
goes to the multiple of 4, the base unit, and between two of them to the
smaller. 1 px stays for hairline compensation.

**Radius.** Astryx as today: inner 6, element 10, container 12, chat 28, full,
plus `--radius-mark` = 2 px (**own**) for a mark too small for the inner
radius. The 26 literals become tokens.

**Shadow.** Astryx `--shadow-*` for elevation. Three **own** hairline rings
(`--ring-line`, `--ring-strong`, `--ring-focus`) replace the repeated inset
forms.

**Size.** Controls `--size-element-sm/md/lg` (28/32/36). Bars: 40 px for a
pane's header, 32 px for a bar inside it, 24 px for the status bar (**own**;
*changes*). No pointer target under 24×24.

**Motion.** `--duration-fast` 125 ms for hover, press and colour,
`--duration-medium` 300 ms for a pane or sheet, `--ease-standard`. `ease` and
the 24 written durations go. Motion only where state changes; the global
`prefers-reduced-motion` rule stays.

**Layers.** An **own** z-index scale of five steps replaces 14 values.

**Breakpoints.** CSS cannot read a custom property in a query, so these are
constants the check enforces: panes 320, 480, 640 px; the window 980 (its
minimum), 1024, 1366 px. Rules for a window under 980 px are removed where
nothing can reach them.

## 4. Libraries

**None adopted.** Every problem above is solved by tokens, by CSS, or by an
Astryx component already installed (`Token`, `Banner`, `EmptyState`,
`TabList`, `SegmentedControl`, `Tooltip`). ADR 076 also rules out a second
component library.

| Library | Problem it would solve | Size added | Licence | Why not |
| --- | --- | --- | --- | --- |
| Motion (`motion` 15.0.4) | none found | 1,095 kB unpacked | MIT | irori's motion is CSS transitions; the unevenness (L2) is a token matter |
| dnd kit (`@dnd-kit/core` 6.3.1) | none found | 1,041 kB unpacked | MIT | Dragging tabs, lanes, notes and columns works and is covered by smokes; replacing it changes behaviour |
| NumberFlow (`@number-flow/react` 0.6.2) | none found | 24 kB unpacked | MIT | irori has no animated number |
| Animate UI | none found | copied in | not stated by GitHub's API | Ships through Tailwind and Motion, which irori does not have |
| Magic UI | none found | copied in | MIT | Same; effects for landing pages |
| React Bits | none found | copied in | not stated by GitHub's API | Same; decoration, against ADR 077 |
| affectUI | none found | not measured | MIT | No problem calls for another component set |
| Liquid Glass React (1.1.1) | none found | 176 kB unpacked | MIT | No update since 2025-06; a glass surface answers no finding |
| bezier-easing (3.2.0) | none found | 17 kB unpacked | MIT | CSS `cubic-bezier()` and `--ease-*` cover it |

Licence and last update come from GitHub's API and the npm registry on
2026-12-30. The READMEs were not read, because nothing is proposed for
adoption; a later proposal to adopt one must read its README and LICENSE first.

## 5. Order of work and reach

Branch `feat/ui-refresh` from `origin/main`; commits per step; no push, no
deploy.

1. **Tokens.** Add the tokens of section 3 to `tokens.css`. Replace written
   values that already equal a token (no visual change), then the off-grid
   ones, sheet by sheet with screenshots. Reach: all 44 style sheets, no
   selector or markup change. The value check (section 6) runs in report mode
   from here and fails the build at the end.
2. **Shared parts** in `src/app`, replacing the duplicates:
   `Chip` over Astryx `Token` (M3), `EmptyLine` and `EmptyState` (M4),
   `Notice` over `Banner` (M5), one look for `<select>` in `style.css` (M6;
   the element stays native so its keyboard behaviour and the smokes hold),
   `PaneBar` (M7, M12), one `Segmented` for views in a dialog (M8, M13), a
   24 px floor in row actions (H6), arrow keys and the tree role in the
   explorer (M1).
3. **Representative screen:** the vault lane — explorer, note, agent column,
   session board (H2, H3, H6, M1, M2, M9). It is where time is spent and it
   holds every shared part.
4. **The rest:** dialogs (settings, vault settings, add a vault, connect,
   routine editor) → stage views (changes, ontology, records, search) → irori
   mode and routines → start screen, terminal, status bar.
5. **Verify** (Phase 4): the same captures into `after/`, compared screen by
   screen in three themes; the flows of section 1; all checks of section 1.
6. **Keep it** (Phase 5): `docs/UI-DESIGN.md` as the current rules, the ADR,
   the `frontend-design-rules` skill, the always-on rules, the value check.

## 6. Decisions

Settled with the owner on 2026-12-31.

1. **Numbers.** Fluent 2 gives the rules; the values stay Astryx's.
2. **Type.** The 13 px body of ADR 076 stays: 11, 12, 13, 14 and the headings
   17, 20, 24.
3. **10 px.** `--spacing-2-5` is added.
4. **375 and 768 px.** 980 px is irori's narrow case and must be clean. At a
   forced 768 and 375 px nothing overlaps, wraps per letter or scrolls
   sideways; no phone layout. The website and its remote-control page are not
   part of this work.
5. **Where the rules live.** `docs/UI-DESIGN.md` stays the one basis of design
   and is rewritten as the current rules, with its dated history moved to
   `docs/UI-DESIGN-HISTORY.md`; no `DESIGN.md` is added beside it. The
   decisions are an ADR. The always-on rules go into irori's `AGENTS.md`. The
   skill `frontend-design-rules` lives in dev-irori's `.claude/skills/`.
6. **Tree by keyboard.** Yes: Tab stops once at the tree, arrows move inside.
7. **Empty.** An empty list or value reads "None" in both languages. A pane
   that is empty as a whole keeps its icon.
8. **Version and release notes** are the branch's last commit; the push and
   the pull request are the owner's.

## 7. What was built

Against the problems of section 1:

| # | Result |
| --- | --- |
| H1, H2, H4, H5 | Fixed: each ink is read on a surface of its own side, and a status ink on its own wash |
| H3 | Fixed: secondary text on a chosen fill reads `--tx-on-fill` or `--ink-on-fill`; the fills are one list in `tokens.css` |
| H6 | Fixed for the tab's, the chip's and the session card's ×, a folded section's line, a code block's language (a 24 px reach from one list in `style.css`) and for the row's ⋯, a message's buttons and the status bar (24 px). On the owner's word of 2026-12-31 the rest was widened too: a branch's name, the graph's credit, a switch, a dialog's checkbox, the terminal's height handle, and the outline (closed, its rail is the one target). A relation's line in the graph is no target. Still under 24 px, because a neighbour's room would be taken: the column grip (56 by 11 px), the lines that resize panes and the one between Schema and Knowledge (10 px across) |
| H7 | Fixed: a folded main part of irori mode is hidden as well as `inert` |
| H8 | Fixed: 48 font sizes became 7 tokens, spacing and radii are tokens, and `npm run check:design` fails on a written-out value. A `small` with no size of its own, which the browser drew at 10.83 px, is the caption step |
| M1 | Done: one Tab stop for each tree and the arrow keys (`useRowKeys.ts`). The rows stay buttons in a list. No `tree` role is planned: the owner's view on 2026-12-31 was that reading aloud is probably not needed |
| M2 | Astryx's label and body roles take the window's 13 px. A title in a narrow column is still cut, with its `title` |
| M3 | Six chip families share one rule. `.start-chip` is a row that is chosen, not a chip, and stays |
| M4 | An empty list or value is `NONE`, the settings' lists of connections and devices and a routine's "no vault" among them. A lane with no page shows the file mark, not a sentence. A run whose outcome is unknown keeps its dash |
| M5 | Boxed errors share a padding and a radius; each keeps the wash of its side |
| M6 | Left: the selects already share a height by size, a radius and the field's ring; the element stays native |
| M7, M12 | Pane heads are `--bar-height` (42 px), the vault agents' list beside the irori agent's folder among them; irori mode's title takes the size of the others, and its switch stands in a band of that height, level with the head beside it |
| M8, M13 | The vault settings' switch is the shared `Segmented`; irori mode's switch is capped at 360 px |
| M9 | Left: the sections are sized by the person and scroll one by one, by design |
| M10, M11 | Fixed |
| M14 | Left: at 980 px with the agent column and the session board open, about 450 px remain for the tree and the page |
| M15 | The runs fold on the shared chevron. Its headings and its side form follow the rules as they are |
| L1, L2 | Done: weights 400, 500, 600 (700 for a heading in a stage view or a note), durations and the curve are tokens |
| L3 | Not done: 14 z-index values and 12 thresholds |
| L4 | Forced narrow, the session board's head, the terminal's bar and a settings page's title stay on one line: the session board's name and the terminal's vault give way first, the settings' side keeps only its icons under 520 px, the routines' head narrows its buttons, and a vault's previews are cut inside their own cards. Still cut by the window's edge at 375 px: the right pane of the irori agent's folder and the last column of the columns view |
| L5 | Left as it is: whether the settings sheet is graphite or paper in Hearth was not decided (ADR 116) |

Where the build departs from section 3: pane heads stayed at 42 px under one token
(`--bar-height`) instead of moving to 40, 32 and 24 px; the three ring tokens, the z-index
scale and the threshold constants were not added; motion kept the existing names `--quick`,
`--medium`, `--slow` and `--ease`. Section 5's `Chip`, `EmptyLine`, `Notice` and `PaneBar`
became shared rules and one constant rather than components: the markup was already the
same, and only the styles differed.

One rule came out of the checks and is in UI-DESIGN: `:has()` ahead of a descendant made
Tab leave the visual order of the window's columns.

The last pass was four readers who had not seen the work, each given a share of the 294
before and after pairs. What they found and was changed: irori mode's switch out of level
with its head, a label above its icon in the settings' side, icons off the middle of the
routines' buttons, the 54 px head, two kinds of empty state on one settings page, a dash
left in the columns view, and the letter-by-letter wraps at 375 px. What they found and
was left is in UI-DESIGN's "Known departures". A fifth reader went through the fixed
screens again and found one more, a run's line in the records view broken inside a word.

Five places had only their word changed to "None" and had not been on a screen: the skills'
reach, a reference with no body, a declaration with no type and no relation, a workspace
edited on a device with no vault, and the setup guide's list of repositories under a filter
that matches none. Each was brought up in the real app with sample data and stand-ins. The
last stood against its frame's edge and was given the rows' padding.

## Progress

| Step | State | Notes |
| --- | --- | --- |
| Phase 1: current state | done 2026-12-30 | section 1 |
| Phase 2: direction | approved 2026-12-31 | sections 2–6 |
| Phase 3.1: tokens | done | branch `feat/ui-refresh` from faa0decf (0.3.103); `main` merged in twice on 2026-12-31, at 0.3.104 and at 0.3.105 |
| Phase 3.2: shared parts | done | section 7 |
| Phase 3.3: vault lane | done | explorer keys, chips, heads, chosen fills |
| Phase 3.4: remaining screens | done | dialogs, stage views, irori mode, routines, start, terminal, status bar |
| Phase 4: verification | done | 48 screens in three themes before and after; results in `docs/releases/0.3.106-preview.1.md` |
| Phase 5: rules and check | done | UI-DESIGN, UI-DESIGN-HISTORY, ADR 116, the contract's three lines, `npm run check:design`; the skill `frontend-design-rules` is on dev-irori's branch `feat/frontend-design-rules` |
| Push, pull request, publication | the owner's | nothing was pushed |

## Sources

Read on 2026-12-30: Fluent 2
[layout](https://fluent2.microsoft.design/layout),
[typography](https://fluent2.microsoft.design/typography),
[shapes](https://fluent2.microsoft.design/shapes),
[elevation](https://fluent2.microsoft.design/elevation),
[motion](https://fluent2.microsoft.design/motion),
[accessibility](https://fluent2.microsoft.design/accessibility),
[color](https://fluent2.microsoft.design/color);
[WCAG 2.2](https://www.w3.org/TR/WCAG22/) (W3C Recommendation, 12 December
2024) for SC 1.4.3, 1.4.10, 1.4.11, 2.1.1, 2.4.3, 2.4.7, 2.4.11 and 2.5.8;
Apple HIG layout, Android's guide to Material 3 window size classes, Carbon
spacing, Atlassian spacing and Ant Design layout for the comparison.
