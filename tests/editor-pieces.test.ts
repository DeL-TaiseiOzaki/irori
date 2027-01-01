import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import remarkGfm from 'remark-gfm';
import { customInputRules } from '@milkdown/kit/prose';
import { deleteSelection, setBlockType } from '@milkdown/kit/prose/commands';
import { history, redo, undo } from '@milkdown/kit/prose/history';
import { inputRules, textblockTypeInputRule, undoInputRule } from '@milkdown/kit/prose/inputrules';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import {
  EditorState,
  Plugin,
  TextSelection,
  type Command,
  type Transaction,
} from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { undoOf } from '../src/editor/own-undo';
import { embedTyped, linesCoded, piecesCoded } from '../src/editor/piece-editing';
import { preserveTree, readPiece, typedPieces, type Mdast } from '../src/editor/pieces';

/** The editor's reading of a note: its top-level block types and its pieces. */
function read(source: string) {
  const processor = unified().use(remarkParse).use(remarkGfm);
  const tree = processor.runSync(processor.parse(source)) as unknown as { children: Mdast[] };
  preserveTree(tree, source);
  const pieces: string[] = [];
  const texts: string[] = [];
  const walk = (node: Mdast) => {
    if (node.type === 'iroriInline') pieces.push(node.value!);
    if (node.type === 'text') texts.push(node.value!);
    node.children?.forEach(walk);
  };
  tree.children.forEach(walk);
  return { tree, blocks: tree.children.map((node) => node.type), pieces, texts };
}

/** What the editor writes back: pieces and literal blocks as the HTML they are saved as. */
function write(tree: { children: Mdast[] }) {
  const asHtml = (node: Mdast): Mdast =>
    node.type === 'iroriInline' || node.type === 'iroriLiteral'
      ? { type: 'html', value: node.value }
      : { ...node, children: node.children?.map(asHtml) };
  return unified()
    .use(remarkStringify, { bullet: '-' })
    .use(remarkGfm)
    .stringify({ type: 'root', children: tree.children.map(asHtml) } as never);
}

test('A list, a table and a paragraph with footnote marks and wiki links stay editable blocks', () => {
  const source = [
    '- 09-28 内部定例。[^internal-0928]',
    '- 10-01 キックオフ。[^kickoff-minutes]',
    '',
    '| 案 | 出典 |',
    '| --- | --- |',
    '| 1A | [^internal-0928] |',
    '| 1B | [[議事録/1001\\|議事録]] |',
    '',
    '詳細は [[議事録/1001|キックオフ議事録]] と ![[図表]] を参照。[^missing]',
    '',
    '[^internal-0928]: 2026-09-28 のメモ。[[メモ]]',
    '',
    '[^kickoff-minutes]: 議事録。',
    '',
  ].join('\n');
  const { tree, blocks, pieces } = read(source);
  assert.deepEqual(blocks, [
    'list',
    'table',
    'paragraph',
    'footnoteDefinition',
    'footnoteDefinition',
  ]);
  assert.deepEqual(pieces, [
    '[^internal-0928]',
    '[^kickoff-minutes]',
    '[^internal-0928]',
    '[[議事録/1001\\|議事録]]',
    '[[議事録/1001|キックオフ議事録]]',
    '![[図表]]',
    '[^missing]',
    '[[メモ]]',
  ]);
  // Written back, the note is the same text, a cell's `\|` included. (A table's column
  // padding is the serializer's, as for any table.)
  const unpadded = (text: string) => text.replace(/ +\|/g, ' |').replace(/-+/g, '-');
  assert.equal(unpadded(write(tree)), unpadded(source));
});

test('A callout is a quote whose marker is a piece; its title and text stay its own', () => {
  for (const [marker, source] of [
    ['[!note]', '> [!note] 前提\n> 先方との合意事項として扱わない。\n'],
    ['[!NOTE]', '> [!NOTE]\n> A marker alone on its line.\n'],
    ['[!TIP]', '> [!TIP]\n>\n> A marker alone in its paragraph.\n'],
  ]) {
    const { tree, blocks, pieces, texts } = read(source);
    assert.deepEqual(blocks, ['blockquote'], source);
    assert.deepEqual(pieces, [marker]);
    assert.equal(write(tree), source);
    // Milkdown drops an empty text and the node before it, which would be the marker.
    assert.ok(texts.every(Boolean), source);
  }
  // A marker past the quote's first line is not a callout's; that quote stays literal.
  assert.deepEqual(read('> 前提\n> [!note] 途中\n').blocks, ['iroriLiteral']);
});

test('What the editor cannot write back stays literal text', () => {
  for (const source of [
    '<div>raw</div>\n',
    ':::note\ntext\n:::\n',
    '{{ template }} [^a]\n',
    // An escape inside a link's target would not survive as a piece.
    '[[a\\_b]]\n',
  ])
    assert.deepEqual(read(source).blocks, ['iroriLiteral'], source);
  // Code shows its text as written: a footnote mark there is code, not a piece.
  const code = read('`[^x]` と [^y]\n');
  assert.deepEqual(code.blocks, ['paragraph']);
  assert.deepEqual(code.pieces, ['[^y]']);
  assert.equal(write(code.tree), '`[^x]` と [^y]\n');
});

test('A piece shows its label; typed text is a piece once it closes', () => {
  assert.deepEqual(readPiece('[^kickoff]'), { kind: 'footnote', label: 'kickoff' });
  assert.deepEqual(readPiece('[[a/b|ラベル]]'), { kind: 'wiki', label: 'ラベル' });
  assert.deepEqual(readPiece('[[a/b#節]]'), { kind: 'wiki', label: 'a/b › 節' });
  assert.deepEqual(readPiece('![[図表]]'), { kind: 'embed', label: '図表' });
  assert.deepEqual(readPiece('[!warning]-'), { kind: 'callout', label: 'warning' });
  assert.deepEqual(readPiece('$x_1$'), { kind: 'math', label: '$x_1$' });
  // An escape and an entity show their character, a `<br>` only breaks the line.
  assert.deepEqual(readPiece('\\$'), { kind: 'character', label: '$' });
  assert.deepEqual(readPiece('&#x20;'), { kind: 'character', label: ' ' });
  assert.equal(readPiece('<br>').kind, 'break');
  const typed = (text: string) => [...text.matchAll(typedPieces)].map((match) => match[0]);
  assert.deepEqual(typed('本文[[ページ]]と[^note]'), ['[[ページ]]', '[^note]']);
  assert.deepEqual(typed('本文![[ページ]]'), ['![[ページ]]']);
  assert.deepEqual(typed('[!tip] 本文[[ページ]'), ['[!tip]']);
  assert.deepEqual(typed('cost $5 and $10, then $a*b$ and $x$.'), ['$a*b$', '$x$']);
});

/** Lines with pieces, images and breaks, and what holds only text. */
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*' },
    code_block: { group: 'block', content: 'text*', marks: '', code: true },
    table_cell: { group: 'block', content: 'paragraph', tableRole: 'cell' },
    text: { group: 'inline' },
    hardbreak: { group: 'inline', inline: true },
    image: {
      group: 'inline',
      inline: true,
      attrs: { src: {}, alt: { default: '' }, title: { default: '' } },
    },
    irori_inline: { group: 'inline', inline: true, attrs: { value: {} } },
  },
  marks: { strong: {}, link: { attrs: { href: {} } }, inlineCode: { code: true } },
});
const piece = (value: string) => schema.node('irori_inline', { value });
const text = (value: string) => schema.text(value);
const line = (...content: Node[]) => schema.node('paragraph', null, content);

test('Inline code holds the text of the pieces and images it takes in', () => {
  const coded = (...lines: Node[]) => {
    const state = EditorState.create({ doc: schema.node('doc', null, lines) });
    // From the second character, as a passage chosen in a line or over several.
    const tr = state.tr.addMark(2, state.doc.content.size - 1, schema.mark('inlineCode'));
    const after = state.apply(tr);
    const answer = piecesCoded(after, [tr]);
    return (answer ? after.apply(answer) : after).doc.toString();
  };
  assert.equal(
    coded(line(text('a '), piece('[[Page|its name]]'), text(' b '), piece('$x$'), piece('[^1]'))),
    'doc(paragraph("a", inlineCode(" [[Page|its name]] b $x$[^1]")))',
  );
  // Over two paragraphs, an image, an escaped character and a link of a table cell.
  const image = schema.node('image', { src: 'cat.png', alt: 'a cat', title: 'Cat' });
  assert.equal(
    coded(line(text('a'), image), line(piece('\\*'), text('b'), piece('[[P\\|n]]'))),
    'doc(paragraph("a", inlineCode("![a cat](cat.png \\"Cat\\")")), paragraph(inlineCode("*b[[P|n]]")))',
  );
  // A formula's `\|` is only its `|` in a table cell: written back as it is, it would end the cell.
  const formula = line(text('a'), piece('$x\\|y$'), text('b'));
  assert.equal(
    coded(formula, schema.node('table_cell', null, formula), line(text('c'))),
    'doc(paragraph("a", inlineCode("$x\\\\|y$b")), table_cell(paragraph(inlineCode("a$x|y$b"))), paragraph(inlineCode("c")))',
  );
  // A line break is none of a code's text: it parts two.
  assert.equal(
    coded(line(text('ab'), schema.node('hardbreak'), text('c'), piece('<br>'), text('d'))),
    'doc(paragraph("a", inlineCode("b"), hardbreak, inlineCode("c"), irori_inline, inlineCode("d")))',
  );
  // Nothing to answer where the passage holds text alone, or is only made bold.
  const state = EditorState.create({ doc: schema.node('doc', null, [line(piece('$x$'))]) });
  const bold = state.tr.addMark(1, 2, schema.mark('strong'));
  assert.equal(piecesCoded(state.apply(bold), [bold]), null);
});

test('A line that becomes a code block keeps what its pieces, images and breaks say', () => {
  const { code_block, hardbreak, heading } = schema.nodes;
  const strong = [schema.mark('strong')];
  const answering = new Plugin({
    appendTransaction: (transactions, before, state) =>
      transactions.some(undoOf) ? null : linesCoded(state, transactions, before.selection),
  });
  const rules = inputRules({ rules: [textblockTypeInputRule(/^```\s$/, code_block)] });
  /** The page after `change`, with the cursor as a bar; one undo returns the page as it was. */
  const changed = (blocks: Node[], from: number, to: number, change: Command) => {
    const doc = schema.node('doc', null, blocks);
    let state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, from, to),
      plugins: [history(), rules, answering],
    });
    const dispatch = (tr: Transaction) => {
      state = state.apply(tr);
    };
    assert.ok(change(state, dispatch));
    state.doc.check();
    const said = state.doc;
    const { anchor, head } = state.selection;
    const cursor =
      said.textBetween(0, anchor, '\n\n') + '|' + said.textBetween(anchor, head, '\n\n');
    assert.ok(undo(state, dispatch));
    assert.ok(state.doc.eq(doc));
    assert.ok(redo(state, dispatch));
    assert.ok(state.doc.eq(said));
    return { blocks: said.children.map((block) => [block.type.name, block.textContent]), cursor };
  };
  const written = [
    text('see '),
    piece('[[Page|its name]]'),
    piece('[^1]'),
    text(' and '),
    schema.node('irori_inline', { value: '$x$' }, undefined, strong),
    schema.node('image', { src: 'cat.png', alt: 'a cat', title: 'Cat' }),
    hardbreak.create(),
    piece('\\*'),
    piece('<br>'),
    text('end'),
  ];
  const said = 'see [[Page|its name]][^1] and $x$![a cat](cat.png "Cat")\n*\nend';
  const toCode = setBlockType(code_block);

  // The shortcut, with the cursor between the link and the footnote; a heading the same.
  assert.deepEqual(changed([line(...written)], 6, 6, toCode), {
    blocks: [['code_block', said]],
    cursor: 'see [[Page|its name]]|',
  });
  assert.deepEqual(changed([heading.create(null, written)], 1, 1, toCode), {
    blocks: [['code_block', said]],
    cursor: '|',
  });
  // Several lines: each is a code block of its own, and the same passage stays selected.
  const lines = [line(piece('[[A]]'), text('b')), line(...written), line(text('c'), piece('$y$'))];
  assert.deepEqual(changed(lines, 1, 28, toCode), {
    blocks: [
      ['code_block', '[[A]]b'],
      ['code_block', said],
      ['code_block', 'c$y$'],
    ],
    cursor: `|[[A]]b\n\n${said}\n\nc$y$`,
  });
  // The fence typed before the line: the cursor stays before what the line says.
  const typed: Command = (state, dispatch) => {
    const view = { state, dispatch, composing: false } as unknown as EditorView;
    const { from, to } = state.selection;
    return !!rules.props.handleTextInput!.call(rules, view, from, to, ' ', () => state.tr);
  };
  assert.deepEqual(changed([line(text('```'), piece('[[A]]'), text(' b'))], 4, 4, typed), {
    blocks: [['code_block', '[[A]] b']],
    cursor: '|',
  });
  // A line joined to the code above it.
  const joined = changed(
    [schema.node('code_block', null, text('code')), line(piece('[[A]]'), text(' b'))],
    7,
    7,
    (state, dispatch) => (dispatch?.(state.tr.join(6)), true),
  );
  assert.deepEqual(joined, { blocks: [['code_block', 'code[[A]] b']], cursor: 'code|' });
  // Taking a piece out of a line is still that.
  const taken = changed([line(text('a'), piece('$x$'))], 2, 3, deleteSelection);
  assert.deepEqual(taken.blocks, [['paragraph', 'a']]);
});

/** A line with the cursor in it, or a passage of it chosen, typed into with the rule for `!`. */
function typing(content: Node[], from: number, to = from) {
  const rules = customInputRules({ rules: [embedTyped] });
  const doc = schema.node('doc', null, [line(...content)]);
  const selection = TextSelection.create(doc, from + 1, to + 1);
  let state = EditorState.create({ doc, selection, plugins: [history(), rules] });
  const dispatch = (tr: Transaction) => {
    state = state.apply(tr);
    state.doc.check();
  };
  return {
    type: (typed: string) => {
      const { from, to } = state.selection;
      const write = () => state.tr.insertText(typed, from, to);
      const view = { state, dispatch, composing: false } as unknown as EditorView;
      if (!rules.props.handleTextInput!.call(rules, view, from, to, typed, write))
        dispatch(write());
    },
    /** What an input method puts in the line, which the rules see once it is done. */
    compose: async (typed: string) => {
      dispatch(state.tr.insertText(typed));
      const view = {
        get state() {
          return state;
        },
        dispatch,
        composing: false,
      } as unknown as EditorView;
      rules.props.handleDOMEvents!.compositionend!.call(rules, view, {} as CompositionEvent);
      await new Promise((resolve) => setTimeout(resolve));
    },
    press: (command: Command) => assert.ok(command(state, dispatch)),
    /** The line, with the cursor as a bar. */
    shown: () => {
      const { parent, parentOffset } = state.selection.$from;
      const part = (from: number, to: number) =>
        parent.textBetween(from, to, '', ({ attrs }) => attrs.value ?? attrs.src);
      return `${part(0, parentOffset)}|${part(parentOffset, parent.content.size)}`;
    },
    line: () => state.doc.firstChild!,
  };
}

test('A ! typed right before a wiki link makes the link an embed, which the note is read as', () => {
  const strong = [schema.mark('strong')];
  const bold = schema.node('irori_inline', { value: '[[Page]]' }, undefined, strong);
  for (const [content, from, to, shown] of [
    [[text('Look '), piece('[[Page]]'), text(' here')], 5, 5, 'Look |![[Page]] here'],
    [[piece('[[Page#Heading|Label]]')], 0, 0, '|![[Page#Heading|Label]]'],
    [[text('Look'), piece('[[pic.png|80]]')], 4, 4, 'Look|![[pic.png|80]]'],
    // As a table's cell writes it.
    [[piece('[[Page\\|Label]]')], 0, 0, '|![[Page\\|Label]]'],
    [[piece('[[A]]'), piece('[[B]]')], 1, 1, '[[A]]|![[B]]'],
    [[bold, text(' here')], 0, 0, '|![[Page]] here'],
    // In place of the words before the link.
    [[text('Look at '), piece('[[Page]]')], 4, 8, 'Look|![[Page]]'],
  ] as [Node[], number, number, string][]) {
    const note = typing(content, from, to);
    note.type('!');
    assert.equal(note.shown(), shown);
    const link = content.find(({ attrs }) => shown.includes(`|!${attrs.value}`))!;
    const embed = note.line().children.find(({ attrs }) => attrs.value === `!${link.attrs.value}`)!;
    assert.deepEqual(embed.marks, link.marks, shown);
    const children = note
      .line()
      .children.map((node): Mdast =>
        node.isText
          ? { type: 'text', value: node.text }
          : { type: 'iroriInline', value: node.attrs.value },
      );
    const saved = write({ children: [{ type: 'paragraph', children }] });
    assert.equal(saved, `${shown.replace('|!', '!')}\n`);
    const again = read(saved).tree.children[0].children!;
    assert.deepEqual(
      again.map(({ type, value }) => ({ type, value })),
      children,
      shown,
    );
  }
});

test('A ! typed anywhere but right before a wiki link stays a character', () => {
  const address = schema.text('Page', [schema.mark('link', { href: 'page.md' })]);
  const picture = schema.node('image', { src: 'cat.png' });
  for (const [content, at, shown] of [
    [[address], 0, '!|Page'],
    [[picture], 0, '!|cat.png'],
    [[text('words')], 0, '!|words'],
    [[text('words')], 5, 'words!|'],
    [[text(' '), piece('[[Page]]')], 0, '!| [[Page]]'],
    [[piece('[[Page]]')], 1, '[[Page]]!|'],
    [[piece('![[Page]]')], 0, '!|![[Page]]'],
    [[piece('[^1]')], 0, '!|[^1]'],
    // Escaped, as the other marks typed here are.
    [[text('\\'), piece('[[Page]]')], 1, '\\!|[[Page]]'],
  ] as [Node[], number, string][]) {
    const note = typing(content, at);
    note.type('!');
    assert.equal(note.shown(), shown);
  }
});

test('A ! an input method writes before a wiki link makes the embed, and a full-width one does not', async () => {
  for (const [typed, shown] of [
    ['すごい!', 'すごい|![[Page]]'],
    ['すごい！', 'すごい！|[[Page]]'],
  ]) {
    const note = typing([piece('[[Page]]')], 0);
    await note.compose(typed);
    assert.equal(note.shown(), shown);
  }
});

test('One undo takes a link made an embed back, with no ! and the words typed before it', () => {
  const note = typing([piece('[[Page]]')], 0);
  for (const letter of 'Look!') note.type(letter);
  assert.equal(note.shown(), 'Look|![[Page]]');
  note.press(undo);
  assert.equal(note.shown(), 'Look|[[Page]]');
  note.press(redo);
  assert.equal(note.shown(), 'Look|![[Page]]');
  // In place of chosen words, those are back too.
  const chosen = typing([text('Look at '), piece('[[Page]]')], 4, 8);
  chosen.type('!');
  chosen.press(undo);
  assert.equal(chosen.shown(), 'Look| at [[Page]]');
});

test('Backspace right after a ! that made an embed leaves the ! beside the link', () => {
  const note = typing([text('Look'), piece('[[Page]]')], 4);
  note.type('!');
  note.press(undoInputRule);
  assert.equal(note.shown(), 'Look!|[[Page]]');
});
