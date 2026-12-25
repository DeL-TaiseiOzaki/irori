import { createRoot } from 'react-dom/client';
import type { DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';
import { Plugin, PluginKey, Selection, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { calloutKinds, type CalloutKind } from '../domain/callouts';
import { t } from '../domain/i18n';
import { Icon } from '../app/Icon';
import { calloutAt, type Callout } from './callout-node';
import { flushSelection } from './flush-selection';
import { openMenu } from './block-popup';
import { holdBlock } from './held-range';
import { calloutName, setCalloutKind, unwrapCallout } from './callout-commands';
import { foldChanged, isFolded, toggleFold } from './folding';

/*
 * A callout shows as its kind's ground with the kind's icon beside the text; the
 * word of the kind is the icon's name. The icon opens the kinds, and a callout
 * marked `-` or `+` folds. Its marker is no text the cursor stands before.
 */

export const calloutIcon = (kind: CalloutKind) =>
  kind === 'note' ? 'info' : kind === 'tip' ? 'lightbulb' : kind;

/** The kinds a callout can be, and the quote it can go back to. */
function kindMenu(
  view: EditorView,
  { act }: ReturnType<typeof holdBlock>,
  current: CalloutKind,
): DropdownMenuOption[] {
  return [
    ...calloutKinds.map((kind) => ({
      id: kind,
      icon: (
        <span data-callout={kind} className="callout-ink">
          <Icon name={calloutIcon(kind)} size={16} />
        </span>
      ),
      label: calloutName(kind),
      endContent: kind === current ? <Icon name="check" size={14} /> : undefined,
      onClick: () => act((pos) => setCalloutKind(view, pos, kind)),
    })),
    { type: 'divider' },
    {
      id: 'quote',
      icon: <Icon name="quote" size={16} />,
      label: t('引用に戻す', 'Turn into quote'),
      onClick: () => act((pos) => unwrapCallout(view, pos, true)),
    },
  ];
}

function CalloutTools({
  view,
  getPos,
  callout,
  folded,
}: {
  view: EditorView;
  getPos: () => number | undefined;
  callout: Callout;
  folded: boolean;
}) {
  const name = calloutName(callout.kind);
  // The widget stands inside its quote.
  const at = () => (getPos() ?? 0) - 1;
  return (
    <>
      <button
        type="button"
        className="callout-icon"
        title={name}
        aria-label={t(`コールアウト: ${name}`, `Callout: ${name}`)}
        aria-haspopup="menu"
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          if (!view.editable) return;
          const held = holdBlock(view, at());
          openMenu(
            view,
            event.currentTarget.getBoundingClientRect(),
            name,
            kindMenu(view, held, callout.kind),
            !event.detail,
            held.release,
            held.rect,
          );
        }}
      >
        <Icon name={calloutIcon(callout.kind)} size={20} />
      </button>
      {callout.fold && (
        <button
          type="button"
          className="fold-toggle"
          aria-expanded={!folded}
          aria-label={folded ? t('開く', 'Expand') : t('折りたたむ', 'Collapse')}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => toggleFold(view, at())}
        >
          <Icon name="chevron" size={16} />
        </button>
      )}
    </>
  );
}

function tools(callout: Callout, folded: boolean) {
  return (view: EditorView, getPos: () => number | undefined) => {
    const dom = document.createElement('div');
    dom.className = 'callout-tools';
    dom.contentEditable = 'false';
    const root = createRoot(dom);
    root.render(<CalloutTools view={view} getPos={getPos} callout={callout} folded={folded} />);
    // React may be rendering; unmount after it.
    (dom as HTMLElement & { unmount?: () => void }).unmount = () =>
      queueMicrotask(() => root.unmount());
    return dom;
  };
}

function decorate(view: Parameters<typeof isFolded>[0]) {
  const found: Decoration[] = [];
  view.doc.descendants((node, pos) => {
    const callout = calloutAt(node, pos);
    if (!callout) return !node.isTextblock;
    const folded = !!callout.fold && isFolded(view, pos);
    found.push(
      Decoration.node(pos, pos + node.nodeSize, {
        class: callout.titled ? 'callout callout-titled' : 'callout',
        'data-callout': callout.kind,
        ...(callout.fold ? { 'data-fold': '' } : {}),
      }),
      Decoration.widget(pos + 1, tools(callout, folded), {
        key: `callout-${callout.kind}-${callout.fold}-${folded}`,
        side: -1,
        ignoreSelection: true,
        stopEvent: () => true,
        destroy: (dom) => (dom as HTMLElement & { unmount?: () => void }).unmount?.(),
      }),
    );
    if (callout.titled)
      found.push(
        Decoration.inline(pos + 3 + callout.space, callout.titleEnd, { class: 'callout-title' }),
      );
    if (callout.space)
      found.push(Decoration.inline(pos + 3, pos + 3 + callout.space, { class: 'callout-space' }));
    if (callout.broken)
      found.push(
        Decoration.node(callout.titleEnd, callout.titleEnd + 1, {
          class: callout.titled ? 'callout-break' : 'callout-break callout-bare',
        }),
      );
    return true;
  });
  return DecorationSet.create(view.doc, found);
}

/** The callout whose first paragraph holds an empty cursor. */
function calloutOfCursor(state: Parameters<typeof isFolded>[0]) {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return undefined;
  const { $head } = selection;
  if ($head.depth < 2 || $head.index($head.depth - 1) !== 0) return undefined;
  const pos = $head.before($head.depth - 1);
  const callout = calloutAt($head.node($head.depth - 1), pos);
  return callout && { ...callout, pos, head: $head.pos };
}

/** Keys at a callout's start and in its title, ahead of the editor's own. */
function calloutKey(view: EditorView, event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
    return false;
  if (!['Backspace', 'ArrowLeft', 'Enter'].includes(event.key) || !view.editable) return false;
  flushSelection(view);
  const at = calloutOfCursor(view.state);
  if (!at) return false;
  const { doc, schema, tr } = view.state;
  if (event.key === 'Backspace' && at.head === at.start) unwrapCallout(view, at.pos, false);
  else if (event.key === 'ArrowLeft' && at.head === at.start) {
    const before = Selection.findFrom(doc.resolve(at.pos), -1);
    if (before) view.dispatch(tr.setSelection(before).scrollIntoView());
  } else if (event.key === 'Enter' && at.titled && at.head <= at.titleEnd) {
    // The title is one line: Enter goes on in the text below it.
    if (!at.broken) tr.insert(at.titleEnd, schema.nodes.hardbreak.create({ isInline: true }));
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at.titleEnd + 1)).scrollIntoView());
  } else return false;
  event.preventDefault();
  return true;
}

const key = new PluginKey<DecorationSet>('irori-callouts');
export const callouts = $prose(
  () =>
    new Plugin<DecorationSet>({
      key,
      state: {
        init: (_, state) => decorate(state),
        // What folds is chosen by a transaction that changes no text.
        apply: (tr, decorations, _before, state) =>
          tr.docChanged || foldChanged(tr) ? decorate(state) : decorations,
      },
      appendTransaction: (_transactions, _before, state) => {
        const at = calloutOfCursor(state);
        return at && at.head < at.start
          ? state.tr.setSelection(Selection.near(state.doc.resolve(at.start)))
          : null;
      },
      props: {
        decorations: (state) => key.getState(state),
        handleDOMEvents: { keydown: calloutKey },
        // Typing where a callout has only its marker begins on the line below it.
        handleTextInput: (view, from, to, text) => {
          const at = calloutOfCursor(view.state);
          if (!at || at.titled || at.broken || from !== at.pos + 3 || from !== to) return false;
          const node = view.state.schema.nodes.hardbreak.create({ isInline: true });
          const tr = view.state.tr.insert(from, node).insertText(text, from + 1);
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1 + text.length)));
          return true;
        },
      },
    }),
);
