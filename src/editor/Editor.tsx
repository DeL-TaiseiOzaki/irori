import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useImperativeHandle,
  type Ref,
} from 'react';
import { CrepeBuilder } from '@milkdown/crepe/builder';
import { codeMirror } from '@milkdown/crepe/feature/code-mirror';
import { codeBlockConfig } from '@milkdown/kit/component/code-block';
import { block } from '@milkdown/kit/plugin/block';
import { cursor } from '@milkdown/crepe/feature/cursor';
import { imageBlock } from '@milkdown/crepe/feature/image-block';
import { linkTooltip } from '@milkdown/crepe/feature/link-tooltip';
import { listItem } from '@milkdown/crepe/feature/list-item';
import { placeholder } from '@milkdown/crepe/feature/placeholder';
import { table } from '@milkdown/crepe/feature/table';
import { toolbar as toolbarFeature } from '@milkdown/crepe/feature/toolbar';
import { languages } from '@codemirror/language-data';
import {
  serializerCtx,
  editorViewCtx,
  parserCtx,
  remarkCtx,
  commandsCtx,
} from '@milkdown/kit/core';
import { Plugin, PluginKey, Selection, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView as RichView } from '@milkdown/kit/prose/view';
import {
  leafText,
  nearest,
  positionsOf,
  quoteHead,
  renderedRanges,
  richMatch,
  shownAs,
  sourceLineOf,
  sourceMatch,
  type SearchShown,
  type SearchTarget,
} from './search-navigation';
import { $prose } from '@milkdown/kit/utils';
import { inlinePiece, literalBlock, preserveBlocks, documentEncoding } from './preservation';
import { embedTyping, pieceTyping } from './piece-editing';
import { foldAgain, folding, foldsOf, unfoldAt } from './folding';
import { callouts } from './callouts';
import { toggle } from './toggle';
import { math } from './math';
import { highlight, highlightSchema, toggleHighlight } from './highlight';
import { slashMenu } from './slash-menu';
import { htmlPicker, noteVault, pageBlock, pageView, type NoteVault } from './page-block';
import { pageExtension } from '../domain/page-embed';
import { uploadConfig } from '@milkdown/kit/plugin/upload';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { taskTyping } from './block-commands';
import { blockKeys, configureHandle } from './block-handle';
import { noteWriting } from './fidelity';
import { bringsBack, noHistory, takeSource } from './take-source';
import { asVersion, takeVersion } from './take-version';
import { mentionsChanged, pageMentions, type Mentions } from './page-mentions';
import { ownUndo, type VersionTaken } from './own-undo';
import { mermaidPreview } from './mermaid';
import { embedView, imageAlt, imageOnEmptyLine } from './images';
import { clipboardOptions } from './clipboard';
import { lineBreak } from './line-break';
import { linkTyping } from './link-typing';
import { tabFocus } from './tab-focus';
import { markdownWriter } from './markdown-writing';
import { literalEditing, literalView } from './literal-view';
import { emojiSuggestions } from './emoji-suggest';

type MermaidApply = Parameters<typeof mermaidPreview>[1];

/** Lucide's highlighter. */
const highlightIcon =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>';
/** Lucide's message-square, as the note bar's comment button shows it. */
const commentIcon =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/></svg>';
import type { NoteAuthorship } from '../domain/knowledge';
import { EditorView, GutterMarker, gutter, ViewPlugin } from '@codemirror/view';
import { EditorState, Compartment, Transaction } from '@codemirror/state';
import { HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import { assistanceExtensions, editingCore, languageForFilename } from './assistance';
import { t } from '../domain/i18n';
import { Dialog } from '../app/Dialog';
import { reveal, useFinder, type Finder } from '../app/FindBar';
import { findAll } from '../domain/find';
import { findMarks, setFind } from './find';
import { positionOffset, readingPositions } from './positions';
import { keepLineEndings, mixedLineEndings } from '../domain/line-diff';
// Crepe's own entry point and its combined stylesheet are flattened bundles that
// import KaTeX and its fonts unconditionally, so `features: { Latex: false }` —
// a runtime flag read after bundling — never removed them. Composing the builder
// from the features this editor uses, and importing each feature's stylesheet,
// keeps the behaviour and leaves the maths engine out. What the removed default
// configuration added is a CodeMirror theme this file already overrides.
import '@milkdown/crepe/theme/common/prosemirror.css';
import '@milkdown/crepe/theme/common/reset.css';
import '@milkdown/crepe/theme/common/block-edit.css';
import '@milkdown/crepe/theme/common/code-mirror.css';
import '@milkdown/crepe/theme/common/cursor.css';
import '@milkdown/crepe/theme/common/image-block.css';
import '@milkdown/crepe/theme/common/link-tooltip.css';
import '@milkdown/crepe/theme/common/list-item.css';
import '@milkdown/crepe/theme/common/placeholder.css';
import '@milkdown/crepe/theme/common/toolbar.css';
import '@milkdown/crepe/theme/common/table.css';
import '@milkdown/crepe/theme/frame.css';
import './suggest.css';
import './blocks.css';
import './page-links.css';
import { shortcut } from '../app/shortcuts';
import { dropLineIn } from './drop-line';
import { heldRanges } from './held-range';
import { tablePress, tableTab } from './table-press';
import { linkBox, missingPages, pagePicker } from './page-links';
// CodeMirror ships a light-only default theme. Expressing the source editor in
// design tokens instead lets one definition follow the document theme, so the
// rendered and the source view never disagree about the palette.
const sourceTheme = EditorView.theme({
  '&': { color: 'var(--ink)', backgroundColor: 'var(--paper)' },
  '.cm-content': { caretColor: 'var(--ink)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ink)' },
  // A selection is the focus role, as on the rendered page. The focused editor's rule is
  // as specific as CodeMirror's default, which would win otherwise.
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'color-mix(in srgb, var(--act-ink) 45%, transparent)' },
  // Every selected word is ink: a grey of the syntax would sink into that colour.
  '.cm-content ::selection': { color: 'var(--ink)' },
  '.cm-activeLine': { backgroundColor: 'var(--surface-sunken)' },
  '.cm-gutters': {
    color: 'var(--ink-faint)',
    backgroundColor: 'var(--surface-sunken)',
    border: 'none',
  },
  '.cm-activeLineGutter': { backgroundColor: 'var(--surface-selected)', color: 'var(--ink)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--act-wash)' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--surface-selected)',
    color: 'var(--muted)',
    border: 'none',
  },
  '.cm-panels, .cm-tooltip': {
    backgroundColor: 'var(--surface)',
    color: 'var(--ink)',
    border: '1px solid var(--rule)',
  },
});

// The source view marks syntax by weight and grey, as the rendered page does:
// a hue in the editor would compete with the colours that mean a state.
const sourceHighlight = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--ink)', fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--ink-2)', textDecoration: 'underline' },
  { tag: tags.monospace, color: 'var(--ink-2)' },
  { tag: tags.quote, color: 'var(--muted)' },
  { tag: [tags.processingInstruction, tags.punctuation, tags.meta], color: 'var(--ink-faint)' },
  { tag: tags.list, color: 'var(--ink-faint)' },
  { tag: tags.comment, color: 'var(--muted)', fontStyle: 'italic' },
  { tag: tags.keyword, color: 'var(--ink)', fontWeight: '600' },
  { tag: tags.string, color: 'var(--ink-2)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--ink)' },
  { tag: tags.typeName, color: 'var(--ink)', fontStyle: 'italic' },
  { tag: tags.function(tags.variableName), color: 'var(--ink)', fontWeight: '600' },
  { tag: tags.attributeName, color: 'var(--ink-2)' },
  { tag: tags.invalid, textDecoration: 'underline wavy var(--danger)' },
]);

// Crepe's editor chrome ships English copy by default; the interface language
// supplies these strings instead. A function, not a module-level constant, so
// each editor instance reads the language current when it is created.
function editorChrome() {
  return {
    placeholder: { text: t('/ でブロックを追加', 'Type / for blocks') },
    toolbar: {
      boldLabel: t('太字', 'Bold'),
      italicLabel: t('斜体', 'Italic'),
      strikethroughLabel: t('取り消し線', 'Strikethrough'),
      codeLabel: t('コード', 'Inline code'),
      linkLabel: t('リンク', 'Link'),
    },
    linkTooltip: {
      inputPlaceholder: t('リンク先を貼り付け…', 'Paste a link…'),
      editButton: t('編集', 'Edit'),
      removeButton: t('削除', 'Remove'),
      confirmButton: t('確定', 'Confirm'),
    },
    codeMirror: {
      languages,
      // Code blocks inside the note are CodeMirror as well; share the token theme.
      theme: sourceTheme,
      searchPlaceholder: t('言語を検索…', 'Search languages…'),
      noResultText: t('該当する言語がありません', 'No matching language'),
      copyText: t('コピー', 'Copy'),
      previewLabel: t('プレビュー', 'Preview'),
      // A Mermaid block shows its diagram, as Notion does; its source is one click away.
      renderPreview: (language: string, content: string, apply: MermaidApply) =>
        language.toLowerCase() === 'mermaid' ? mermaidPreview(content, apply) : null,
      previewOnlyByDefault: true,
      previewToggleText: (previewOnly: boolean) =>
        previewOnly ? t('編集', 'Edit') : t('図だけ表示', 'Diagram only'),
    },
  };
}

/**
 * A line the person wrote or revised carries a mark in the source gutter. Other
 * lines carry none: the absence of a mark is not a claim that an agent wrote
 * them, and marking every line would say nothing.
 */
class PersonLine extends GutterMarker {
  elementClass = 'cm-authored-person';
  toDOM() {
    return document.createTextNode('');
  }
}
const personLine = new PersonLine();

/** Selected text, and the line of the source it starts on when that is known. */
export interface EditorSelection {
  quote: string;
  line?: number;
}
export interface EditorHandle {
  /** Mirror a save-time metadata change without making it an undo step. */
  replaceSourceHead(before: string, after: string): void;
  /**
   * Puts another version of the note in this editor, outside the undo history: the
   * cursor, the focus and the page stay where they are. `beside` changes what shows
   * above the text with it. One chosen `instead` of what was written ends the undo
   * history. False when the editor is to be made again instead.
   */
  take(text: string, how?: VersionTaken, beside?: () => void): boolean;
  /**
   * Gives the focus to the text unless it has it: at its cursor, which is where it was left
   * or at the start, or at the end. False when it cannot take it, as before it is drawn.
   */
  focus(atEnd?: boolean): boolean;
  /** Focuses an exact source line while preserving the undo history. */
  focusSourceLine(line: number): boolean;
  getText(): string;
  /** What is selected, or undefined when nothing is. */
  selection(): EditorSelection | undefined;
  /** Selects a quoted passage, nearest the line when it occurs more than once; false when absent. */
  reveal(quote: string, line?: number): boolean;
}

/** The line break a file uses; undefined for one that mixes them, whose lines keep their own. */
const lineBreakOf = (text: string) =>
  mixedLineEndings(text)
    ? undefined
    : (['\r\n', '\n', '\r'].find((lineBreak) => text.includes(lineBreak)) ?? '\n');
const lineBreaks = (text: string) => {
  const lineBreak = lineBreakOf(text);
  return lineBreak ? EditorState.lineSeparator.of(lineBreak) : [];
};
const writableSource = (writable: boolean) => [
  EditorState.readOnly.of(!writable),
  EditorView.editable.of(writable),
];

/** The find bar's occurrences in the rich view, and which is current (-1 for none). */
interface RichFind {
  query: string;
  ranges: { from: number; to: number }[];
  current: number;
  decorations: DecorationSet;
}
const richFindKey = new PluginKey<RichFind>('irori-find');
const noRichFind: RichFind = {
  query: '',
  ranges: [],
  current: -1,
  decorations: DecorationSet.empty,
};
/** Marks the find bar's occurrences in the rich view; an edit finds them again. */
const richFind = $prose(
  () =>
    new Plugin<RichFind>({
      key: richFindKey,
      state: {
        init: () => noRichFind,
        apply(transaction, value, _old, state) {
          const meta = transaction.getMeta(richFindKey) as
            { query?: string; current?: number } | undefined;
          if (!meta && !transaction.docChanged) return value;
          const query = meta?.query ?? value.query;
          if (!query) return noRichFind;
          const ranges =
            meta?.query !== undefined || transaction.docChanged
              ? renderedRanges(state.doc, query, findAll)
              : value.ranges;
          const current = Math.min(
            meta?.current ?? (meta?.query !== undefined ? -1 : value.current),
            ranges.length - 1,
          );
          return {
            query,
            ranges,
            current,
            decorations: DecorationSet.create(
              state.doc,
              ranges.map((range, index) =>
                Decoration.inline(range.from, range.to, {
                  class: index === current ? 'find-hit current' : 'find-hit',
                }),
              ),
            ),
          };
        },
      },
      props: { decorations: (state) => richFindKey.getState(state)?.decorations },
    }),
);

/**
 * Which selection irori made to show a passage (a jump, a comment's passage, the
 * find bar's occurrence), by its number, until the person selects or edits; 0 for none.
 * `left` hears when such a selection gives way to another.
 */
const jumpKey = new PluginKey<number>('irori-jump');
let jumps = 0;
const jumpSelection = (left: () => void) =>
  $prose(
    () =>
      new Plugin<number>({
        key: jumpKey,
        state: {
          init: () => 0,
          apply: (transaction, jump) =>
            (transaction.getMeta(jumpKey) as number | undefined) ??
            (transaction.selectionSet || transaction.docChanged ? 0 : jump),
        },
        props: {
          attributes: (state): Record<string, string> =>
            jumpKey.getState(state) ? { 'data-jumped': '' } : {},
        },
        view: () => ({
          update: (view, previous) => {
            const was = jumpKey.getState(previous);
            if (was && jumpKey.getState(view.state) !== was) left();
          },
        }),
      }),
  );

const noFinder: Finder = {
  find: () => ({ count: 0, start: 0 }),
  show: () => {},
  clear: () => false,
};
export function Editor({
  text,
  mode,
  onChange,
  onUpload,
  resolveImage,
  vault,
  onError,
  ref,
  readOnly = false,
  assistance = true,
  filename,
  positionKey,
  restorePosition,
  searchTarget,
  onSearchResult,
  onJumpLeft,
  authorship,
  onFollowLink,
  onCreateLinked,
  onComment,
  mentions,
}: {
  text: string;
  mode: 'rich' | 'source';
  onChange: (text: string) => void;
  onUpload?: (file: File) => Promise<string>;
  resolveImage?: (url: string) => Promise<string>;
  /** The vault the note is in: its page files are drawn in it, and `/` picks one. */
  vault?: Omit<NoteVault, 'note'>;
  onError?: (error: unknown) => void;
  ref?: Ref<EditorHandle>;
  readOnly?: boolean;
  assistance?: boolean;
  filename?: string;
  /** Stable scope + relative path identity; omitted for disposable previews. */
  positionKey?: string;
  /** Explicit navigation (including a properties hit) takes precedence. */
  restorePosition: boolean;
  searchTarget?: SearchTarget;
  onSearchResult?: (shown: SearchShown | undefined) => void;
  /** A selection a jump made (the search target's, a comment's passage) gave way to another. */
  onJumpLeft?: () => void;
  authorship?: NoteAuthorship;
  onFollowLink?: (href: string) => void;
  /** Makes the note a link names where nothing is, at its path in the vault. */
  onCreateLinked?: (path: string) => void;
  /** Starts a comment on the selection, which lies at `rect` in the window. */
  onComment?: (rect: DOMRect) => void;
  /** The pages its links name, by which they read as mentions; a new one redraws them. */
  mentions?: Mentions;
}) {
  const [imageErrors, setImageErrors] = useState<string[]>([]);
  const [zoomed, setZoomed] = useState<{ src: string; alt: string }>();
  const navigation = useRef({ searchTarget, onSearchResult, onJumpLeft });
  navigation.current = { searchTarget, onSearchResult, onJumpLeft };
  const authored = useRef(authorship);
  authored.current = authorship;
  const source = useRef<EditorView | null>(null);
  const assistanceConfig = useRef(new Compartment());
  const languageConfig = useRef(new Compartment());
  const writableConfig = useRef(new Compartment());
  const locked = useRef(readOnly);
  locked.current = readOnly;
  const locking = useRef<(readOnly: boolean) => void>(() => {});
  const assistanceEnabled = useRef(assistance);
  assistanceEnabled.current = assistance;
  const codeBlocks = useRef(new Set<EditorView>());
  const root = useRef<HTMLDivElement>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const follow = useRef(onFollowLink);
  follow.current = onFollowLink;
  const createLinked = useRef(onCreateLinked);
  createLinked.current = onCreateLinked;
  const mentioned = useRef(mentions);
  mentioned.current = mentions;
  const remention = useRef(() => {});
  useEffect(() => remention.current(), [mentions]);
  const commenting = useRef(onComment);
  commenting.current = onComment;
  const resolveImageRef = useRef(resolveImage);
  resolveImageRef.current = resolveImage;
  const uploading = useRef(onUpload);
  uploading.current = onUpload;
  const [pageVault] = useState(noteVault);
  const vaultOpen = useRef(vault?.open);
  vaultOpen.current = vault?.open;
  // Before the editor's own effect, so a page drawn at once already knows its note.
  useLayoutEffect(() => {
    pageVault.set(
      vault && {
        scopeId: vault.scopeId,
        note: filename ?? '',
        version: vault.version,
        open: vault.open && ((path) => vaultOpen.current?.(path)),
      },
    );
  });
  // A note keeps its editor when it is renamed, and its place goes with the new name.
  const position = useRef(positionKey);
  position.current = positionKey;
  const initial = useRef(text);
  const snapshot = useRef(() => initial.current);
  const taking = useRef<EditorHandle['take']>(() => false);
  const focusing = useRef<EditorHandle['focus']>(() => false);
  const selecting = useRef<() => EditorSelection | undefined>(() => undefined);
  const revealing = useRef<(quote: string, line?: number) => boolean>(() => false);
  const reaching = useRef<(line: number) => boolean>(() => false);
  // The find bar reaches the view on show through a stable finder.
  const finding = useRef<Finder>(noFinder);
  const finder = useMemo<Finder>(
    () => ({
      find: (query) => finding.current.find(query),
      show: (index, scroll) => finding.current.show(index, scroll),
      clear: (select) => finding.current.clear(select),
    }),
    [],
  );
  const findChanged = useFinder(finder);
  const foundChanged = useRef(findChanged);
  foundChanged.current = findChanged;
  const paintCodeBlocks = useRef<(scroll: boolean) => void>(() => {});
  useImperativeHandle(
    ref,
    () => ({
      getText: () => snapshot.current(),
      take: (...version) => taking.current(...version),
      focus: (atEnd) => focusing.current(atEnd),
      replaceSourceHead: (before, after) => {
        const view = source.current;
        if (!view) return;
        // CodeMirror counts a line break as one position, including in CRLF files.
        const oldHead = before.replace(/\r\n/g, '\n');
        const newHead = after.replace(/\r\n/g, '\n');
        let from = 0,
          end = 0;
        while (from < oldHead.length && oldHead[from] === newHead[from]) from++;
        while (
          end < Math.min(oldHead.length, newHead.length) - from &&
          oldHead.at(-1 - end) === newHead.at(-1 - end)
        )
          end++;
        const insert = newHead
          .slice(from, newHead.length - end)
          .replace(/\n/g, view.state.lineBreak);
        view.dispatch({
          changes: { from, to: oldHead.length - end, insert },
          annotations: Transaction.addToHistory.of(false),
        });
      },
      focusSourceLine: (line) => reaching.current(line),
      selection: () => selecting.current(),
      reveal: (quote, line) => revealing.current(quote, line),
    }),
    [],
  );
  // The gutter reads the record through a ref, so a new one only needs a repaint.
  useEffect(() => {
    source.current?.dispatch({});
  }, [authorship]);
  useEffect(() => {
    if (!root.current) return;
    let dead = false;
    let ready = false;
    const scroller = root.current.closest<HTMLElement>('.document-scroll');
    const kept = readingPositions.get(position.current, mode);
    const folds = kept?.folds;
    const remembered = restorePosition ? kept : undefined;
    let top = remembered?.top ?? 0;
    let left = remembered?.left ?? 0;
    let frame = 0;
    let settle = 0;
    let cancelled = false;
    // Until the saved place is applied (or a navigation or input takes over), the
    // viewport is not the reader's: an empty editor clamps it near the top.
    let applied = !positionKey;
    // The line that stays where it is in the view while another version of the note takes
    // this one's place, and while what that version brought is drawn.
    let held: { line: () => number | undefined; top: number } | undefined;
    const cancelRestore = () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      held = undefined;
      away = false;
    };
    const editing = root.current;
    // The view as `keepPlace` last saw it, without a height behind the vault's home, and
    // whether the page is still to come back from there to where it was left.
    let seen = scroller?.getBoundingClientRect();
    let away = false;
    const onScroll = () => {
      // Once this editor has left the page, its scroller clamps to what remains, and
      // React may clean the effect up only after that scroll is reported. A view that has
      // just grown clamps to the page's end too, and `keep` counts from where it was.
      if (!scroller || !editing.isConnected || !(applied || cancelled)) return;
      const { height } = scroller.getBoundingClientRect();
      if (!height || height !== seen!.height) return;
      top = scroller.scrollTop;
      left = scroller.scrollLeft;
    };
    scroller?.addEventListener('scroll', onScroll);
    for (const event of ['pointerdown', 'wheel', 'keydown'])
      scroller?.addEventListener(event, cancelRestore, { capture: true, passive: true });
    // Let the mounted editor measure itself before applying its saved viewport.
    // A navigation or input in the meantime owns the viewport from then on.
    const restoreScroll = (inner?: HTMLElement) => {
      if (!positionKey) return;
      frame = requestAnimationFrame(() => {
        if (dead || cancelled) return;
        applied = true;
        if (scroller) {
          scroller.scrollTop = remembered?.top ?? 0;
          scroller.scrollLeft = remembered?.left ?? 0;
          onScroll();
        }
        if (inner) {
          inner.scrollTop = remembered?.innerTop ?? 0;
          inner.scrollLeft = remembered?.innerLeft ?? 0;
        }
      });
    };
    /** Not a number while the note is not on show, so nothing is held. */
    const topInView = (line: () => number | undefined) => {
      const view = dead ? undefined : scroller?.getBoundingClientRect();
      const top = view?.height ? line() : undefined;
      return top === undefined ? NaN : top - view!.top;
    };
    const hold = () => {
      const moved = held && topInView(held.line) - held.top;
      if (!moved) return;
      scroller!.scrollTop += moved;
      top = scroller!.scrollTop;
    };
    // While the person writes, what comes or goes above the page (a conflict, an error)
    // leaves the page where it is on screen, so the line being written stays in sight; if
    // the new room covers that line, it comes down to the top of the view.
    const keep = () => {
      if (!scroller) return;
      const view = scroller.getBoundingClientRect();
      const moved = view.height && seen!.height ? view.top - seen!.top : 0;
      seen = view;
      if (!view.height) {
        away = true;
        return;
      }
      if (away) {
        away = false;
        scroller.scrollTop = top;
        scroller.scrollLeft = left;
      }
      if (!moved || !editing.contains(document.activeElement)) {
        onScroll();
        return hold();
      }
      // A view that has grown past the end of the page was scrolled back to it.
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
      scroller.scrollTop = Math.max(scroller.scrollTop, atEnd ? top : 0) + moved;
      if (held) held.top -= moved;
      hold();
      const selection = getSelection();
      const caret = selection?.rangeCount ? selection.getRangeAt(0).getClientRects()[0] : undefined;
      const covered = caret && caret.top < view.top && caret.top >= view.top - moved;
      if (covered) scroller.scrollTop -= view.top - caret.top;
      if (held) held.top = topInView(held.line);
    };
    const keepPlace = new ResizeObserver(keep);
    if (scroller) for (const element of [scroller, editing]) keepPlace.observe(element);
    // What the editor holds changes without the person having written.
    let quiet = false;
    /**
     * Puts another version in, with `line` where it was in the view: the cursor's line or,
     * with the cursor out of sight, the one at the top.
     */
    const holdPlace = (line: () => number | undefined, change: () => void) => {
      const place = { line, top: topInView(line) };
      quiet = true;
      try {
        change();
      } finally {
        quiet = false;
      }
      held = place;
      hold();
      // A code block brings its cursor into view a frame after its text changed. An image
      // takes its room when it has loaded, and `keepPlace` sees it.
      requestAnimationFrame(keep);
    };
    const inSight = (top: number | undefined) => {
      if (!scroller || top === undefined) return false;
      const view = scroller.getBoundingClientRect();
      return top >= view.top && top <= view.bottom;
    };
    /** Just inside the top of what is on show, where the text's lines begin. */
    const topOfSight = (text: HTMLElement) => {
      const { left } = text.getBoundingClientRect();
      return { left: left + 1, top: (scroller?.getBoundingClientRect().top ?? 0) + 1 };
    };
    const cleanPosition = () => {
      keepPlace.disconnect();
      cancelRestore();
      scroller?.removeEventListener('scroll', onScroll);
      for (const event of ['pointerdown', 'wheel', 'keydown'])
        scroller?.removeEventListener(event, cancelRestore, true);
    };
    if (mode === 'source') {
      // A file that mixes CRLF and LF shows each of its line breaks as one, and
      // every line keeps its own ending when it is written back.
      let mixed = mixedLineEndings(initial.current);
      const written = (value: string) => (mixed ? keepLineEndings(initial.current, value) : value);
      const endings = new Compartment();
      const past = new Compartment();
      let jumped = false;
      const view = new EditorView({
        parent: root.current,
        state: EditorState.create({
          doc: initial.current,
          extensions: [
            writableConfig.current.of(writableSource(!locked.current)),
            endings.of(lineBreaks(initial.current)),
            sourceTheme,
            gutter({
              class: 'cm-authorship',
              lineMarker: (view, line) =>
                authored.current?.lines[view.state.doc.lineAt(line.from).number - 1]
                  ? personLine
                  : null,
            }),
            editingCore,
            past.of([]),
            assistanceConfig.current.of(
              assistanceExtensions(assistanceEnabled.current, sourceHighlight),
            ),
            languageConfig.current.of([]),
            EditorView.lineWrapping,
            findMarks,
            EditorView.updateListener.of((update) => {
              // A selection a jump made gives way to the next selection or edit.
              if (jumped && (update.selectionSet || update.docChanged)) {
                jumped = false;
                navigation.current.onJumpLeft?.();
              }
              if (!update.docChanged) return;
              if (!quiet) change.current(written(update.state.sliceDoc()));
              if (update.state.field(findMarks).query) foundChanged.current();
            }),
          ],
        }),
      });
      source.current = view;
      if (remembered)
        view.dispatch({
          selection: {
            anchor: positionOffset(remembered.anchor, view.state.doc.length),
            head: positionOffset(remembered.head, view.state.doc.length),
          },
        });
      const restored = remembered && view.state.selection;
      restoreScroll(view.scrollDOM);
      snapshot.current = () => written(view.state.sliceDoc());
      focusing.current = (atEnd) => {
        const focused = () => view.dom.contains(document.activeElement);
        if (focused()) return true;
        const { doc, selection } = view.state;
        // Words selected when the note was left are not to be typed over.
        if (atEnd || selection === restored)
          view.dispatch({ selection: { anchor: atEnd ? doc.length : selection.main.head } });
        view.focus();
        return focused();
      };
      taking.current = (text, how, beside) => {
        const next = text.split(lineBreakOf(text) ?? /\r\n?|\n/).join('\n');
        const { changes, selection, moved } = takeSource(view.state, next);
        const ends = how === 'instead' || bringsBack(view.state, next);
        let at = view.state.selection.main.head;
        const line = () => view.coordsAtPos(Math.min(at, view.state.doc.length))?.top;
        if (!inSight(line())) {
          const { left, top } = topOfSight(view.contentDOM);
          at = view.posAtCoords({ x: left, y: top }, false);
        }
        holdPlace(line, () => {
          beside?.();
          at = moved(at);
          initial.current = text;
          mixed = mixedLineEndings(text);
          view.dispatch({
            changes,
            selection,
            effects: endings.reconfigure(lineBreaks(text)),
            annotations: Transaction.addToHistory.of(false),
          });
          if (ends) view.dispatch({ effects: past.reconfigure(noHistory()) });
        });
        return true;
      };
      selecting.current = () => {
        const { from, to } = view.state.selection.main;
        if (from === to) return undefined;
        const quote = view.state.doc.sliceString(from, to);
        return quote.trim() ? { quote, line: view.state.doc.lineAt(from).number } : undefined;
      };
      revealing.current = (quote, line) => {
        const text = view.state.doc.toString();
        const whole = quote.replace(/\r\n/g, '\n');
        const head = quoteHead(whole);
        const exact = nearest(text, positionsOf(text, whole), line);
        const from = exact ?? nearest(text, positionsOf(text, head), line);
        if (from === undefined) return false;
        select(from, from + (exact === undefined ? head : whole).length);
        return true;
      };
      reaching.current = (line) => {
        if (line < 1 || line > view.state.doc.lines) return false;
        const { from } = view.state.doc.line(line);
        select(from, from);
        return true;
      };
      /** Selects a passage and brings it to the middle, as the find bar does an occurrence. */
      const select = (from: number, to: number) => {
        cancelRestore();
        view.dispatch({
          selection: { anchor: from, head: to },
          effects: EditorView.scrollIntoView(from, { y: 'center' }),
        });
        // Asking for a place scrolls now: a view just made is set up further, and that
        // would take the place of a scroll that waits.
        view.coordsAtPos(from);
        view.focus();
        jumped = true;
        // The lines not drawn before have an estimated height, short by far when they wrap.
        const line = () =>
          view.documentTop + view.lineBlockAt(Math.min(from, view.state.doc.length)).top;
        held = { line, top: topInView(line) };
      };
      let found: number[] = [];
      finding.current = {
        find(query) {
          // From the occurrence last shown, or else from the cursor.
          const from = view.state.field(findMarks).current ?? view.state.selection.main.from;
          found = findAll(view.state.doc.toString(), query);
          view.dispatch({ effects: setFind.of({ query }) });
          return {
            count: found.length,
            start: Math.max(
              0,
              found.findIndex((at) => at >= from),
            ),
          };
        },
        show(index, scroll) {
          const at = found[index];
          if (at === undefined) return;
          if (scroll) cancelRestore();
          view.dispatch({
            effects: [
              setFind.of({ query: view.state.field(findMarks).query, current: at }),
              ...(scroll ? [EditorView.scrollIntoView(at, { y: 'center' })] : []),
            ],
          });
        },
        clear(select) {
          const { query, current } = view.state.field(findMarks);
          const selected = select && current !== undefined;
          view.dispatch({
            effects: setFind.of({ query: '' }),
            selection: selected
              ? {
                  anchor: current,
                  head: Math.min(current + query.length, view.state.doc.length),
                }
              : undefined,
          });
          found = [];
          if (selected) view.focus();
          return selected;
        },
      };
      foundChanged.current();
      locking.current = (readOnly) =>
        view.dispatch({
          effects: writableConfig.current.reconfigure(writableSource(!readOnly)),
        });
      if (navigation.current.searchTarget) {
        cancelRestore();
        if (scroller) scroller.scrollTop = 0;
        // CodeMirror positions count a line separator as one character, even
        // when sliceDoc preserves the original CRLF encoding on disk.
        const match = sourceMatch(view.state.doc.toString(), navigation.current.searchTarget);
        if (match) select(match.from, match.to);
        navigation.current.onSearchResult?.(match ? shownAs(match) : undefined);
      }
      return () => {
        readingPositions.set(position.current, mode, {
          anchor: view.state.selection.main.anchor,
          head: view.state.selection.main.head,
          top,
          left,
          innerTop: view.scrollDOM.scrollTop,
          innerLeft: view.scrollDOM.scrollLeft,
        });
        cleanPosition();
        dead = true;
        source.current = null;
        taking.current = () => false;
        focusing.current = () => false;
        selecting.current = () => undefined;
        revealing.current = () => false;
        reaching.current = () => false;
        finding.current = noFinder;
        locking.current = () => {};
        view.destroy();
      };
    }
    // Give each asynchronous Crepe lifecycle its own root (including React cleanup).
    const element = document.createElement('div');
    root.current.append(element);
    type Doc = import('@milkdown/kit/prose/model').Node;
    let encoding = documentEncoding(initial.current);
    let writer = markdownWriter<Doc>(initial.current, encoding.restore);
    let told = false;
    const writing = noteWriting(encoding.body, (cause) => {
      // Once for a note, not with each letter.
      if (told) return;
      told = true;
      onError?.(
        Error(
          t(
            '書式の一部を保存できません。その部分は文字だけを保存します。',
            'Some of the formatting cannot be saved. That part is saved as plain text.',
          ),
          { cause },
        ),
      );
    });
    // The document as the note was opened, or as another version of it was taken in.
    let opened: Doc | undefined;
    // The selection a version was taken in with, for the frame after.
    let placed: import('@milkdown/kit/prose/state').Selection | undefined;
    const written = (ctx: import('@milkdown/kit/ctx').Ctx) =>
      writer.text(ctx.get(editorViewCtx).state.doc, ctx.get(serializerCtx));
    // A plain click in an editor puts the cursor in the link's text, so following it
    // takes the modifier a code editor uses for the same gesture. The knowledge base's
    // pages link to each other by relative path, and the host resolves what is there.
    const missing = missingPages({
      mentions: () => mentioned.current,
      follow: (href) => follow.current?.(href),
      create: (path) => createLinked.current?.(path),
    });
    const followLink = (event: MouseEvent) => {
      if (event.button !== 0 || !follow.current) return;
      const anchor = (event.target as Element | null)?.closest?.(
        'a[href], .wiki-link[data-irori-inline]',
      );
      if (!anchor) return;
      const modified = event.metaKey || event.ctrlKey;
      if (modified) {
        event.preventDefault();
        event.stopPropagation();
      }
      const href = anchor.getAttribute('href') ?? undefined;
      const wiki = (anchor as HTMLElement).dataset.iroriInline;
      // Where nothing is, a press offers to make it.
      crepe.editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        if (view.dom.contains(anchor))
          missing.press(view, view.posAtDOM(anchor, 0), { href, wiki }, modified);
        else if (modified && href !== undefined) follow.current?.(href);
      });
    };
    // A click on a note's image shows it whole over the page; the click still
    // selects the image, so it can be deleted once the view is closed.
    const zoom = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const image = (event.target as Element | null)?.closest?.(
        '.milkdown-image-block img, .wiki-embed-image img',
      );
      if (!(image instanceof HTMLImageElement) || !image.naturalWidth) return;
      // Crepe gives an image block's picture its caption; the note's alt text is on the node.
      const block = image.closest('.milkdown-image-block');
      const alt = !block
        ? image.alt
        : crepe.editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const at = view.posAtDOM(block, 0);
            const node = [at - 1, at]
              .map((pos) => view.state.doc.nodeAt(pos))
              .find((found) => found?.type.name === 'image-block');
            return String(node?.attrs.alt || node?.attrs.caption || '');
          });
      setZoomed({ src: image.currentSrc || image.src, alt });
    };
    element.addEventListener('click', followLink, true);
    element.addEventListener('click', zoom);
    const chrome = editorChrome();
    const emoji = emojiSuggestions();
    const pages = htmlPicker(pageVault);
    const slash = slashMenu(pageVault.get() ? pages.open : undefined);
    const keepFile = async (file: File) => {
      try {
        if (locked.current)
          throw Error(t('このノートは読み取り専用です。', 'This note is read-only.'));
        const upload = uploading.current;
        if (!upload)
          throw Error(
            t(
              'このノートには画像を貼り付けられません。',
              'Images cannot be pasted into this note.',
            ),
          );
        return await upload(file);
      } catch (error) {
        onError?.(error);
        return '';
      }
    };
    const crepe = new CrepeBuilder({ root: element, defaultValue: encoding.body })
      .addFeature(cursor)
      .addFeature(listItem)
      .addFeature(toolbarFeature, {
        ...chrome.toolbar,
        // A comment starts where the passage is selected, beside bold and links.
        buildToolbar: (builder) => {
          builder.getGroup('formatting').addItem('highlight', {
            icon: highlightIcon,
            label: t('ハイライト', 'Highlight'),
            shortcut: shortcut('Shift+H'),
            ariaKeyshortcuts: navigator.platform.startsWith('Mac')
              ? 'Meta+Shift+H'
              : 'Control+Shift+H',
            active: (ctx) => {
              const { state } = ctx.get(editorViewCtx);
              const { from, to, $from, empty } = state.selection;
              const mark = highlightSchema.type(ctx);
              return empty
                ? !!mark.isInSet(state.storedMarks ?? $from.marks())
                : state.doc.rangeHasMark(from, to, mark);
            },
            onRun: (ctx) => ctx.get(commandsCtx).call(toggleHighlight.key),
          });
          if (!commenting.current) return;
          builder.addGroup('irori', t('コメント', 'Comment')).addItem('comment', {
            icon: commentIcon,
            label: t('選択箇所にコメント', 'Comment on the selection'),
            active: () => false,
            onRun: (ctx) => {
              const view = ctx.get(editorViewCtx);
              const { from, to } = view.state.selection;
              const start = view.coordsAtPos(from);
              const end = view.coordsAtPos(to);
              const left = Math.min(start.left, end.left);
              commenting.current?.(
                new DOMRect(
                  left,
                  start.top,
                  Math.max(1, Math.max(start.right, end.right) - left),
                  end.bottom - start.top,
                ),
              );
            },
          });
        },
      })
      .addFeature(table)
      .addFeature(placeholder, chrome.placeholder)
      .addFeature(linkTooltip, chrome.linkTooltip)
      .addFeature(codeMirror, chrome.codeMirror)
      .addFeature(imageBlock, {
        onUpload: keepFile,
        proxyDomURL: async (url) => {
          if (!url) return '';
          try {
            return (await resolveImageRef.current?.(url)) ?? '';
          } catch {
            if (!dead)
              setImageErrors((errors) =>
                errors.includes(url) ? errors : [...errors, url].slice(0, 10),
              );
            return '';
          }
        },
        blockUploadButton: t('画像を選択', 'Choose image'),
        inlineUploadButton: t('画像を選択', 'Choose image'),
        blockUploadPlaceholderText: t('画像の相対パス', 'Relative path to the image'),
        inlineUploadPlaceholderText: t('画像の相対パス', 'Relative path to the image'),
        blockCaptionPlaceholderText: t('キャプション', 'Caption'),
        blockConfirmButton: t('追加', 'Add'),
      });
    dropLineIn(crepe.editor);
    crepe.editor
      .config(linkBox(() => mentioned.current))
      .config((ctx) => {
        // An edit writes the note as the note already does: lists, dividers,
        // headings, fences and escapes only where Markdown needs them.
        writing.configure(ctx);
        configureHandle(ctx, slash.open);
        // A pasted or dropped web page is kept and drawn as a picture is.
        ctx.update(uploadConfig.key, (config) => ({
          ...config,
          uploader: async (files, schema, uploadCtx, insertPos) => {
            const pictures = await config.uploader(files, schema, uploadCtx, insertPos);
            const kept = await Promise.all(
              [...files]
                .filter((file) => pageExtension(file.name))
                .map(async (file) => {
                  const src = await keepFile(file);
                  return src ? schema.nodes.page_block.create({ src, alt: file.name }) : [];
                }),
            );
            return [pictures, ...kept].flat() as ProseNode[];
          },
        }));
        ctx.update(codeBlockConfig.key, (config) => ({
          ...config,
          // Crepe installs basicSetup unconditionally. Move that bundle into a
          // compartment while retaining its own block keymap and theme.
          extensions: [
            ...config.extensions.filter((extension) => extension !== basicSetup),
            editingCore,
            assistanceConfig.current.of(
              assistanceExtensions(assistanceEnabled.current, sourceHighlight),
            ),
            findMarks,
            ViewPlugin.define((view) => {
              if (!dead) codeBlocks.current.add(view);
              // Milkdown creates fenced editors lazily. The preference may have
              // changed after this configuration was created but before the block
              // entered the viewport. Dispatch only after its construction ends.
              queueMicrotask(() => {
                if (!dead && codeBlocks.current.has(view)) {
                  view.dispatch({
                    effects: assistanceConfig.current.reconfigure(
                      assistanceExtensions(assistanceEnabled.current, sourceHighlight),
                    ),
                  });
                  // A block drawn after a search shows its occurrences too.
                  paintCodeBlocks.current(false);
                }
              });
              return { destroy: () => codeBlocks.current.delete(view) };
            }),
          ],
        }));
      })
      .use(literalBlock)
      .use(inlinePiece)
      .use(imageAlt)
      .use(pageBlock)
      .use(pageView(pageVault))
      .use(pages.plugin)
      .use(writing.plugins)
      .use(imageOnEmptyLine)
      .use(embedView(() => resolveImageRef.current))
      .use(literalView)
      .use(literalEditing)
      // Before `callouts`, which draws by what is folded.
      .use(folding)
      // Its keys are asked before the editor's own.
      .use(callouts)
      .use(toggle)
      .use(math)
      .use(highlight)
      .use(block)
      // Its keys are asked before the lists' and the text's.
      .use(blockKeys)
      .use(heldRanges)
      .use(tablePress)
      .use(taskTyping)
      .use(pieceTyping)
      .use(embedTyping)
      .use($prose(ownUndo))
      .use(lineBreak)
      .use(linkTyping)
      // Before `tabFocus`: the Esc that closes a list is not the one Tab leaves by.
      .use($prose(() => emoji.plugin))
      .use(slash.plugin)
      .use($prose(() => pagePicker(() => mentioned.current).plugin))
      .use($prose(() => missing.plugin))
      .use(tabFocus)
      .use(tableTab)
      .config(clipboardOptions)
      .use(preserveBlocks)
      .use(richFind)
      .use($prose(() => pageMentions(() => mentioned.current)))
      .use(jumpSelection(() => navigation.current.onJumpLeft?.()))
      .use(
        // The debounced Markdown listener can skip a quick save/undo back to its
        // previous value, leaving the saved document and React draft out of sync.
        // A note whose Markdown is quick to write passes it on with every change; a
        // long one once typing pauses (or every two seconds of typing), so a keystroke
        // costs the same in any note. getText writes it on demand meanwhile.
        $prose((ctx) => {
          let pending = 0;
          let waiting = 0;
          const publish = () => {
            clearTimeout(pending);
            waiting = 0;
            if (ready && !dead) change.current(written(ctx));
          };
          return new Plugin({
            // Crepe's list item, a frame after it is drawn, puts back the selection of that
            // moment. One drawn for a version taken in leaves the cursor of who writes on.
            filterTransaction: (tr, state) =>
              !placed ||
              tr.docChanged ||
              !tr.selectionSet ||
              !tr.selection.eq(placed) ||
              state.selection.eq(placed),
            view: () => ({
              update: (view, previous) => {
                // Check the document itself. Keymaps, checkboxes and block controls
                // can all change it without a corresponding text input event.
                if (!ready || dead || quiet || view.state.doc.eq(previous.doc)) return;
                if (!writer.slow) publish();
                else {
                  clearTimeout(pending);
                  waiting ||= performance.now();
                  pending = window.setTimeout(
                    publish,
                    performance.now() - waiting > 2000 ? 0 : 300,
                  );
                }
                if (richFindKey.getState(view.state)?.query) foundChanged.current();
              },
              destroy: () => clearTimeout(pending),
            }),
          });
        }),
      );
    snapshot.current = () => (ready ? crepe.editor.action(written) : initial.current);
    void crepe
      .create()
      .then(() => {
        if (dead) void crepe.destroy();
        else {
          crepe.editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            // Let Crepe append its trailing paragraph before recording the opened
            // document. A later selection or copy must not turn it into an edit.
            view.dispatch(view.state.tr.setMeta('addToHistory', false));
            if (folds) foldAgain(view, folds);
            writer.open(view.state.doc);
            opened = view.state.doc;
            // What closes over the page gives the focus back with a plain `focus()`, for which
            // the browser scrolls to the text's start: the page stays where it is read.
            const { dom } = view;
            dom.focus = (options) =>
              HTMLElement.prototype.focus.call(dom, { preventScroll: true, ...options });
          });
          ready = true;
          crepe.setReadonly(locked.current);
          remention.current = () => {
            if (dead) return;
            crepe.editor.action((ctx) => {
              const view = ctx.get(editorViewCtx);
              // Drawing again around the text an IME holds open would break it off.
              if (view.composing) return void setTimeout(() => remention.current(), 300);
              view.dispatch(
                view.state.tr.setMeta(mentionsChanged, true).setMeta('addToHistory', false),
              );
            });
          };
          remention.current();
          locking.current = (readOnly) => {
            if (readOnly === crepe.readonly) return;
            crepe.setReadonly(readOnly);
            if (readOnly) return;
            // Code and image blocks drawn while the note could not be written stay locked
            // until they are drawn again, as views with new constructors are.
            crepe.editor.action((ctx) => {
              const view = ctx.get(editorViewCtx);
              const focused = element.contains(document.activeElement);
              const draw = Object.entries(view.props.nodeViews ?? {}).map(
                ([name, make]) =>
                  [name, (...block: Parameters<typeof make>) => make(...block)] as const,
              );
              view.setProps({ nodeViews: Object.fromEntries(draw) });
              if (focused && !element.contains(document.activeElement)) view.focus();
            });
          };
          // A passage the person goes to: the editor takes the focus first, so the page
          // shows the selection, and the passage comes to the middle of the page as the
          // find bar brings an occurrence.
          const select = (view: RichView, from: number, to: number): SearchShown => {
            const { doc } = view.state;
            const put = (selection: Selection) =>
              view.dispatch(view.state.tr.setSelection(selection).setMeta(jumpKey, ++jumps));
            view.focus();
            unfoldAt(view, from);
            put(TextSelection.between(doc.resolve(from), doc.resolve(to)));
            const $from = doc.resolve(from);
            const drawn = $from.parent.type.spec.code && view.nodeDOM($from.before());
            const code =
              drawn && [...codeBlocks.current].find((block) => drawn.contains(block.dom));
            if (code && code.dom.checkVisibility()) {
              const at = from - $from.start();
              code.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'center' }) });
              code.coordsAtPos(at);
              return shownAs({ from, to });
            }
            if (code) {
              // A diagram stands in for its code: the words are not on show, but it is, and
              // what is typed goes beside it.
              from = to = $from.before();
              put(Selection.findFrom(doc.resolve(from), -1, true) ?? Selection.atEnd(doc));
            }
            if (!scroller) view.dispatch(view.state.tr.scrollIntoView());
            else {
              const at = view.coordsAtPos(from);
              const box = scroller.getBoundingClientRect();
              scroller.scrollTop += (at.top + at.bottom) / 2 - (box.top + box.height / 2);
            }
            return shownAs({ from, to });
          };
          const target = navigation.current.searchTarget;
          if (target) {
            cancelRestore();
            if (scroller) scroller.scrollTop = 0;
          }
          // A frame after Crepe draws a list item, the item puts back the selection the
          // editor had then, its start; a selection made on opening waits for that frame.
          settle = requestAnimationFrame(() => {
            if (dead) return;
            crepe.editor.action((ctx) => {
              const view = ctx.get(editorViewCtx);
              let restored: Selection | undefined;
              if (target) {
                const remark = ctx.get(remarkCtx);
                const { body } = encoding;
                const match = richMatch(
                  view.state.doc,
                  body,
                  target,
                  remark.parse(body),
                  remark.runSync(remark.parse(body), body),
                );
                navigation.current.onSearchResult?.(
                  match ? select(view, match.from, match.to) : undefined,
                );
              } else if (remembered && !element.contains(document.activeElement)) {
                const max = view.state.doc.content.size;
                view.dispatch(
                  view.state.tr.setSelection(
                    TextSelection.between(
                      view.state.doc.resolve(positionOffset(remembered.anchor, max)),
                      view.state.doc.resolve(positionOffset(remembered.head, max)),
                    ),
                  ),
                );
                restored = view.state.selection;
                // A press ends it, also one that selects the same words again: they are a new
                // selection then, which the toolbar shows itself for.
                view.dom.addEventListener(
                  'mousedown',
                  () => {
                    const { selection, tr } = view.state;
                    if (selection === restored && !view.hasFocus())
                      view.dispatch(tr.setSelection(Selection.near(selection.$head)));
                  },
                  { capture: true, once: true },
                );
              }
              focusing.current = (atEnd) => {
                const focused = () => element.contains(document.activeElement);
                if (focused()) return true;
                const { doc, selection, tr } = view.state;
                // Words selected when the note was left, or an image it begins with, are not
                // to be typed over.
                const place = atEnd
                  ? Selection.findFrom(doc.resolve(doc.content.size), -1, true)
                  : (selection === restored || !(selection instanceof TextSelection)) &&
                    Selection.findFrom(selection.$head, 1, true);
                if (place) view.dispatch(tr.setSelection(place));
                view.focus();
                return focused();
              };
            });
          });
          restoreScroll();
          taking.current = (text, how, beside) => {
            try {
              crepe.editor.action((ctx) => {
                const view = ctx.get(editorViewCtx);
                // The line to hold: the cursor's, which a code block being written in draws
                // itself, or with the cursor out of sight the one at the top.
                const code = [...codeBlocks.current].find((block) => block.hasFocus);
                let at: number | undefined = view.state.selection.head;
                const topAt = () =>
                  at === undefined
                    ? undefined
                    : view.coordsAtPos(Math.min(at, view.state.doc.content.size)).top;
                const topInCode = () => {
                  const { parentOffset } = view.state.selection.$head;
                  return code!.dom.isConnected
                    ? code!.coordsAtPos(Math.min(parentOffset, code!.state.doc.length))?.top
                    : undefined;
                };
                const cursor = inSight(code ? topInCode() : topAt());
                if (!cursor) at = view.posAtCoords(topOfSight(view.dom))?.pos;
                const line = code && cursor ? topInCode : topAt;
                const now = written(ctx);
                if (text === now) {
                  initial.current = text;
                  return holdPlace(line, () => beside?.());
                }
                const parse = ctx.get(parserCtx);
                const version = documentEncoding(text);
                const next = parse(version.body);
                const file =
                  view.state.doc === opened ? undefined : parse(documentEncoding(now).body);
                const focused = element.contains(document.activeElement);
                const transaction = takeVersion(view.state, next, file, focused, how);
                holdPlace(line, () => {
                  beside?.();
                  view.dispatch(transaction);
                  const { selection } = view.state;
                  placed = selection;
                  requestAnimationFrame(() => (placed = undefined));
                  if (cursor) at = selection.head;
                  else if (at !== undefined) at = transaction.mapping.map(at);
                  if (code?.hasFocus && selection instanceof TextSelection) {
                    // With the line written in now in another block, that one takes the focus.
                    if (view.nodeDOM(selection.$head.before())?.contains(code.dom))
                      code.dispatch({
                        selection: {
                          anchor: selection.$anchor.parentOffset,
                          head: selection.$head.parentOffset,
                        },
                      });
                    else view.focus();
                  }
                  // What was being written in is gone: the text around it takes the focus.
                  else if (focused && !element.contains(document.activeElement)) view.focus();
                });
                initial.current = text;
                encoding = version;
                writer = markdownWriter<Doc>(text, version.restore);
                opened = view.state.doc;
                writer.open(opened);
                writing.reopen(version.body, asVersion(transaction, opened, next));
                if (richFindKey.getState(view.state)?.query) foundChanged.current();
              });
              return true;
            } catch {
              return false;
            }
          };
          const markdown = () => snapshot.current().replace(/\r\n/g, '\n');
          selecting.current = () =>
            crepe.editor.action((ctx) => {
              const { state } = ctx.get(editorViewCtx);
              const { from, to, empty } = state.selection;
              if (empty) return undefined;
              const quote = state.doc
                .textBetween(from, to, '\n', leafText)
                .replaceAll('\ufffc', '');
              if (!quote.trim()) return undefined;
              // The source line is found by where the first line shows: the same
              // text shown earlier in the document counts the same in the source.
              const before = renderedRanges(state.doc, quoteHead(quote)).filter(
                (range) => range.from < from,
              ).length;
              return { quote, line: sourceLineOf(markdown(), quote, before) };
            });
          revealing.current = (quote, line) =>
            crepe.editor.action((ctx) => {
              const view = ctx.get(editorViewCtx);
              const head = quoteHead(quote);
              const shown = renderedRanges(view.state.doc, head);
              if (!shown.length) return false;
              cancelRestore();
              const source = markdown();
              const written = positionsOf(source, head);
              // Rendered and source occurrences pair up only when both count the same.
              const index =
                written.length === shown.length
                  ? written.indexOf(nearest(source, written, line)!)
                  : 0;
              const { from, to } = shown[index];
              select(view, from, to);
              return true;
            });
          // A code block draws itself with CodeMirror, which takes its marks from here:
          // every block the query, and the block holding the current occurrence its place.
          const markCodeBlocks = (view: RichView, scroll: boolean) => {
            const find = richFindKey.getState(view.state) ?? noRichFind;
            const current = find.ranges[find.current];
            let holder: Node | null = null;
            let offset: number | undefined;
            if (current) {
              const $from = view.state.doc.resolve(current.from);
              if ($from.parent.type.name === 'code_block') {
                holder = view.nodeDOM($from.before());
                offset = current.from - $from.start();
              }
            }
            let shown = false;
            for (const block of codeBlocks.current) {
              const marked = block.state.field(findMarks, false);
              if (!marked) continue;
              const mine = !!holder?.contains(block.dom);
              const next = { query: find.query, current: mine ? offset : undefined };
              const move = scroll && mine && offset !== undefined;
              if (marked.query !== next.query || marked.current !== next.current || move)
                block.dispatch({
                  effects: [
                    setFind.of(next),
                    ...(move ? [EditorView.scrollIntoView(offset!, { y: 'center' })] : []),
                  ],
                });
              shown ||= move;
            }
            if (scroll) cancelRestore();
            if (!scroll || !current || shown) return;
            // A block not drawn yet is brought into view, and draws its marks then.
            const at = view.domAtPos(current.from).node;
            reveal(
              holder instanceof Element
                ? holder
                : (view.dom.querySelector('.find-hit.current') ??
                    (at instanceof Element ? at : at.parentElement)),
            );
          };
          paintCodeBlocks.current = (scroll) =>
            crepe.editor.action((ctx) => markCodeBlocks(ctx.get(editorViewCtx), scroll));
          finding.current = {
            find: (query) =>
              crepe.editor.action((ctx) => {
                const view = ctx.get(editorViewCtx);
                const last = richFindKey.getState(view.state) ?? noRichFind;
                // From the occurrence last shown, or else from the cursor.
                const from = last.ranges[last.current]?.from ?? view.state.selection.from;
                view.dispatch(view.state.tr.setMeta(richFindKey, { query }));
                markCodeBlocks(view, false);
                const { ranges } = richFindKey.getState(view.state) ?? noRichFind;
                return {
                  count: ranges.length,
                  start: Math.max(
                    0,
                    ranges.findIndex((range) => range.from >= from),
                  ),
                };
              }),
            show: (index, scroll) =>
              crepe.editor.action((ctx) => {
                const view = ctx.get(editorViewCtx);
                view.dispatch(view.state.tr.setMeta(richFindKey, { current: index }));
                const found = richFindKey.getState(view.state)?.ranges[index];
                if (scroll && found) unfoldAt(view, found.from);
                markCodeBlocks(view, scroll);
              }),
            clear: (select) =>
              crepe.editor.action((ctx) => {
                const view = ctx.get(editorViewCtx);
                const last = richFindKey.getState(view.state) ?? noRichFind;
                const range = select ? last.ranges[last.current] : undefined;
                const transaction = view.state.tr.setMeta(richFindKey, { query: '' });
                if (range)
                  transaction
                    .setSelection(TextSelection.create(transaction.doc, range.from, range.to))
                    .setMeta(jumpKey, ++jumps);
                view.dispatch(transaction);
                markCodeBlocks(view, false);
                if (range) view.focus();
                return !!range;
              }),
          };
          foundChanged.current();
        }
      })
      .catch((error) => {
        if (!dead) onError?.(error);
      });
    return () => {
      if (ready)
        crepe.editor.action((ctx) => {
          const { state } = ctx.get(editorViewCtx);
          const { anchor, head } = state.selection;
          readingPositions.set(position.current, mode, {
            anchor,
            head,
            top,
            left,
            innerTop: 0,
            innerLeft: 0,
            folds: foldsOf(state),
          });
        });
      cleanPosition();
      cancelAnimationFrame(settle);
      dead = true;
      taking.current = () => false;
      focusing.current = () => false;
      selecting.current = () => undefined;
      revealing.current = () => false;
      finding.current = noFinder;
      locking.current = () => {};
      paintCodeBlocks.current = () => {};
      codeBlocks.current.clear();
      const wasReady = ready;
      ready = false;
      element.remove();
      element.removeEventListener('click', zoom);
      setZoomed(undefined);
      if (wasReady) void crepe.destroy();
    };
  }, [mode]);
  // A note that may be written now, or no longer, keeps its editor and the place in it.
  useEffect(() => locking.current(readOnly), [readOnly]);
  useEffect(() => {
    const views = source.current ? [source.current] : [...codeBlocks.current];
    for (const view of views)
      view.dispatch({
        effects: [
          assistanceConfig.current.reconfigure(assistanceExtensions(assistance, sourceHighlight)),
          view.scrollSnapshot(),
        ],
      });
  }, [assistance]);
  useEffect(() => {
    const view = source.current;
    if (!view) return;
    let current = true;
    void languageForFilename(filename)
      .then((language) => {
        if (current && source.current === view)
          view.dispatch({
            effects: [languageConfig.current.reconfigure(language), view.scrollSnapshot()],
          });
      })
      .catch((error) => {
        if (current) onError?.(error);
      });
    return () => {
      current = false;
    };
  }, [filename, mode]);
  return (
    <>
      {imageErrors.length > 0 && (
        <div className="hint image-errors" role="alert">
          <strong>{t('表示できない画像があります。', 'Some images cannot be shown.')}</strong>
          <ul>
            {imageErrors.map((url) => (
              <li key={url}>{url}</li>
            ))}
          </ul>
        </div>
      )}
      <div
        className={`document-editor ${mode}`}
        ref={root}
        data-testid="document-editor"
        data-editor-assistance={assistance ? 'on' : 'off'}
        // What a jump selected is on show while the focus is here: another field takes it away.
        // The window losing the focus leaves it on the page.
        onBlur={({ currentTarget, relatedTarget }) =>
          !currentTarget.contains(relatedTarget ?? document.activeElement) && onJumpLeft?.()
        }
      />
      {zoomed && (
        <Dialog
          className="modal-dialog image-zoom"
          label={zoomed.alt || t('画像', 'Image')}
          onClose={() => setZoomed(undefined)}
        >
          <button
            type="button"
            className="image-zoom-close"
            aria-label={t('閉じる', 'Close')}
            onClick={() => setZoomed(undefined)}
          >
            <img src={zoomed.src} alt={zoomed.alt} />
          </button>
        </Dialog>
      )}
    </>
  );
}
