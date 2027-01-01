# 116 — One set of interface rules

Date: 2026-12-31. Status: decided by the owner in three rounds of questions on
2026-12-31, and built in 0.3.109; decisions 9 and 10 were added by the owner on
2027-01-01. It amends
[ADR 076](076-astryx-design-system.md) (Astryx is the design system) in decisions 2, 3
and 5 below, and adds to [ADR 053](053-priority-and-colour-roles.md) (one meaning per
colour) in decision 4. [ADR 077](077-show-dont-tell-ui.md) (show, don't tell) stands and
decision 7 applies it. The rules as they now read are in [UI-DESIGN](../UI-DESIGN.md).

## Context

The owner asked for the interface to be made consistent and easier to operate without
changing what it does, and for rules and shared parts that keep it so. An audit of
0.3.102 (48 screens in three themes, at 1280 and 980 px and forced to 768 and 375 px)
found the unevenness in the values rather than in the design:

- 48 font sizes, among them 10.5, 11.5, 12.5 and 13.5 px; 1,080 spacing lengths written
  in pixels beside Astryx's tokens; radii and colours written out here and there.
- Text under 4.5:1 where one side's ink met another surface, where secondary text lay on
  the chosen fill, and where a status ink lay on its wash.
- 436 pointer targets under 24 px across the screens, many with a neighbour in reach.
- Seven kinds of chip, four ways of saying a list is empty, about ten of drawing an
  error, and a radio group of its own inside one dialog.
- The explorer's tree was a list of buttons: more than sixty Tab stops to pass it.

ADR 076 had already made Astryx's tokens irori's values. What was missing was a rule for
how to use them, and a check.

## Decisions

1. **Fluent 2 gives the rules; the values stay Astryx's.** One guideline governs how the
   numbers are used: every length on a 4 px grid, one size per role of text, grouping and
   hierarchy for dense panes, and the named ways a pane gives up room. No second scale
   comes with it. Fluent 2's own numbers (its radii, its 44 px touch target) are not
   adopted: irori is a dense desktop window worked with a pointer.
2. **Seven sizes of interface text, and the body stays 13 px.** 11, 12, 13, 14, 17, 20,
   24 px, as `--type-caption`, `-label`, `-body`, `-strong`, `-title`, `-heading`,
   `-display`. 11 and 13 px are irori's own; the others are Astryx's. Astryx's label and
   body roles are set to 13 px so its components read like the text beside them. A
   note's typography remains the person's setting.
3. **One step is added to Astryx's spacing: 10 px** (`--spacing-2-5`). 177 declarations
   used it and Fluent 2's ramp has it. No other length is written out, save 1 px for a
   hairline's compensation. `--radius-mark` (2 px) is added for a mark too small for
   Astryx's inner radius.
4. **Readable and reachable is a floor, measured.** WCAG 2.2 AA: 4.5:1 for text (3:1
   large), 3:1 for what a control is told by, and 24 by 24 px for what takes the pointer.
   - A status ink is read on its own wash. Astryx's light warning and success text are
     4.2 and 4.4:1 there, so `--attn-ink` and `--add-ink` are those colours mixed 12% and
     18% towards the ink. The values are otherwise Astryx's.
   - Secondary text on a chosen fill or a segmented track reads `--tx-on-fill` or
     `--ink-on-fill`: 3.5:1 became 4.8:1 in Dark.
   - A control may be drawn smaller than 24 px when its hit area reaches 24 px, the way
     a context chip's × already did (#994).
   - Controls first kept small on purpose are widened as well (owner, 2026-12-31). The
     lines that resize panes go only as far as takes no room from a control beside them
     (owner, the same day), which measured is the 10 px they have. The column grip stays
     56 by 11 px for the same reason, by whoever built it. UI-DESIGN's "Known
     departures" has the measures.
5. **980 px is the smallest window, and there is no phone layout.** A screen is made
   right from 980 px up. Forced narrower, it only has to keep from overlapping, from
   breaking a word letter by letter and from scrolling the window sideways. The website
   is outside this decision.
6. **The explorer's tree is one Tab stop.** Arrow keys move inside it. Its rows stay
   buttons, so the pointer and every existing action work as before. No `tree` role is
   planned: the owner's view on 2026-12-31 was that reading aloud is probably not needed.
7. **An empty list or value says "None", in both languages.** A pane that is empty as a
   whole shows its icon and says nothing. No sentence explains an empty place. Nor does one
   explain a setting (owner, 2027-01-01): where a control did not say enough without it, a
   label or a state of a few words does.
8. **The rules live in the product's repository, and one check holds them.**
   `docs/UI-DESIGN.md` is the rules as they stand, with the earlier record moved to
   `docs/UI-DESIGN-HISTORY.md`. `npm run check:design` fails on a colour, a spacing, a
   font size or a radius written out, and on an exception that no longer applies;
   `npm test` runs it. The contributor contract carries three lines that send a UI change
   to the rules, to the tokens and to a look at the result.
9. **The settings sheet is paper, like the other dialogs** (owner, 2027-01-01). It was
   graphite in Hearth, as ADR 055 had it, and this decision first left that open. The
   sheet now draws no surface of its own: it lies on the dialog's, in each theme, and
   what is on it takes the stage's roles. In Light and Dark it had the chrome's surface
   where other dialogs have the stage's, so it follows them there too. The Schema dialog's
   two side lists, graphite beside a paper form, follow the same rule (owner, the same
   day). The miniature of
   the window in it keeps the window's own colours.
10. **What outlines a control is not what divides** (owner, 2027-01-01). Fields and
    unchosen tiles shared the hairlines' colours, which are 1.2 to 2.2:1, under decision
    4's floor. They take `--control-line`: Astryx's emphasized border mixed 71% (light)
    and 41% (dark) towards its secondary icon colour, which is as little as reaches 3:1
    on the body and the surface (3.1 to 3.5:1). Hairlines keep their colours. The marks
    of a choice take it too (owner, 2027-01-01): the box of an unchecked checkbox, in a
    form, a menu or a chip of the start screen, and the circle of an unchosen choice, in a
    menu or on a question's card. Where Astryx draws them, irori replaces its border
    colour, which is 1.3 to 2.2:1. Still under 3:1 are a session's card at rest, an SSH
    host's button and the chosen half of a routine step's choice of command or file.

## What was not decided here

- **Libraries.** None was added. Astryx already supplies what the audit's problems
  needed; a utility-class or a second component library would have been the mixing this
  decision removes.
- **Layer and threshold scales.** 14 z-index values and 12 container and media thresholds
  remain as they were.

## Consequences

- About 280 spacing declarations moved by one or two pixels, and the half-pixel font
  sizes by half a pixel, when the values became tokens.
- A new chosen fill has to join the list in `tokens.css`, and a new small control the
  hit-area list in `style.css`. The check does not catch either; UI-DESIGN says so.
- A component's sheet is imported before `style.css`, so a shared rule there that a
  component may override is written with `:where(…)`.
