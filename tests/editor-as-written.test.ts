import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import remarkGfm from 'remark-gfm';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { readAsWritten, type WrittenNode } from '../src/editor/as-written';
import { preserveTree, readPiece, remarkFrontmatter, writingStyle } from '../src/editor/pieces';
import { Unchanged, openedBlocks } from '../src/editor/unchanged';
import {
  joinEmptyLine,
  keepEnding,
  noteStyle,
  writeBareUrl,
  writeBreak,
  writePiece,
  writeHighlight,
  writeRoot,
  writeText,
  type Unsafe,
  type WriterInfo,
  type WriterNode,
  type WriterState,
} from '../src/editor/writing';

// The rich editor's reading and writing of Markdown below its document: what
// readAsWritten keeps of how a note is written, and what the writer configured as
// the editor configures it (fidelity.ts) writes back. Each block here is written
// again, as an edit inside it writes it; blocks an edit does not touch keep their
// text (Unchanged, below).

const parser = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .use(remarkFrontmatter);
const decode = (reference: string) =>
  (parser.parse(reference) as unknown as WrittenNode).children?.[0]?.children?.[0]?.value ??
  reference;

function read(source: string) {
  const tree = parser.runSync(parser.parse(source)) as unknown as WrittenNode;
  readAsWritten(tree, source, decode);
  preserveTree(tree as { children: unknown[] }, source);
  return tree;
}

function pieces(tree: WrittenNode) {
  const found: string[] = [];
  const walk = (node: WrittenNode) => {
    if (node.type === 'iroriInline') found.push(node.value!);
    node.children?.forEach(walk);
  };
  walk(tree);
  return found;
}

/** The note written again, every block as an edit inside it writes it. */
const rewrite = (source: string, patterns?: (known: Unsafe[]) => Unsafe[]) =>
  write(read(source).children!, source, patterns);

/** Marks around the same text have no order in the editor, which writes them in one of its own. */
const markOrder = ['delete', 'emphasis', 'highlight', 'strong'];

/**
 * Blocks as the editor hands them to the writer, in the style of the note they stand in.
 * `patterns` stands in for what the library knows as syntax.
 */
function write(
  blocks: WrittenNode[],
  source: string,
  patterns = (known: Unsafe[]): Unsafe[] => known,
) {
  const asEdited = (node: WrittenNode): WrittenNode => {
    if (node.type === 'iroriLiteral') return { type: 'html', value: node.value };
    if (node.data?.iroriBare)
      return { type: 'bareUrl', value: node.children![0].value, url: node.url };
    if (node.type === 'paragraph' && !node.children!.length)
      return { ...node, children: [{ type: 'html', value: '<br />' }] };
    const [inner, ...more] = node.children ?? [];
    if (inner && !more.length && markOrder.includes(inner.type))
      if (markOrder.indexOf(inner.type) < markOrder.indexOf(node.type))
        return { ...inner, children: [{ ...node, children: inner.children!.map(asEdited) }] };
    return { ...node, children: node.children?.map(asEdited) };
  };
  const { breaks, definitions, ...style } = noteStyle(source);
  const parse = (markdown: string) => parser.parse(markdown) as unknown as WrittenNode;
  const root = writeRoot(parse);
  const written = unified()
    .use(remarkStringify, {
      ...writingStyle(source),
      ...style,
      join: [joinEmptyLine],
      handlers: {
        root: (node: WriterNode, parent: unknown, state: WriterState, info: WriterInfo) => {
          state.unsafe = patterns(state.unsafe);
          return root(node, parent, state, info);
        },
        text: writeText(definitions),
        break: writeBreak(breaks),
        bareUrl: writeBareUrl(parse),
        iroriInline: writePiece,
        highlight: writeHighlight,
      },
    } as never)
    .use(remarkGfm, { singleTilde: false })
    .stringify({ type: 'root', children: blocks.map(asEdited) } as never);
  return keepEnding(String(written), source);
}

test('A note is written whichever notes were written before it', () => {
  // The library keeps what it makes of a pattern in the pattern, as long as the app runs;
  // here they are as they were when it started, and the same for each of these notes.
  const started = new Map<Unsafe, Unsafe>();
  const patterns = (known: Unsafe[]) =>
    known.map((pattern) => {
      const { _compiled, ...unused } = pattern;
      if (!started.has(pattern)) started.set(pattern, unused);
      return started.get(pattern)!;
    });
  for (const source of [
    // Inline code has the library use every pattern it has, before a word is written.
    '`npm` fills cache_total, ==x==, a<b and 1~2.\n',
    '`npm` fills #cache_total, a<b and 1~2.\n\n[site]: https://example.invalid/\n',
    '## `npm` in C#\n\n#tag, [draft] and cache_total\n',
  ])
    assert.equal(rewrite(source, patterns), source);
});

test('HTML and fences in frontmatter cannot swallow the Markdown below it (#498)', () => {
  for (const head of [
    '---\nsummary: |\n  <p>Hello</p>\n---\n',
    '---\ncode: |\n  ```\n  x\n---\n',
    '+++\nsummary = """\n~~~\n案📖\n"""\n+++\n',
  ]) {
    const body = '## Title ##\n\nBody text with [[link]] and &amp;.\n';
    const source = head + body;
    const nodes = read(source).children!;
    assert.deepEqual(
      nodes.map((node) => node.type),
      ['iroriLiteral', 'heading', 'paragraph'],
    );
    assert.equal(nodes[0].value, head.trimEnd());
    assert.equal(nodes[1].position?.start.offset, head.length);
    assert.deepEqual(nodes[1].data?.iroriWritten, { setext: false, closeAtx: true });
    assert.deepEqual(pieces(nodes[2]), ['[[link]]', '&amp;']);
    assert.equal(rewrite(source), head + '\n' + body);
  }
  // An opening divider followed by a blank line is still Markdown.
  assert.deepEqual(
    read('---\n\nFirst\n\n---\n\nSecond').children!.map((node) => node.type),
    ['thematicBreak', 'paragraph', 'thematicBreak', 'paragraph'],
  );
});

test('A note is written back as written when every block is written again', () => {
  const source = [
    'Notes on the plan',
    '=================',
    '',
    // #948: no escapes where Markdown reads no syntax.
    '#hashtag and #1 rank, ==highlight==, C# and F#, a<b and x <y.',
    '',
    // #897, #894: underscores inside words, one tilde between numbers.
    'snake_case, my_var_name and ファイル_名 stay; 会議は1~2日、10:00~12:00。',
    '',
    // #895: inline math as written, and escaped dollars keep their backslash.
    'Set $S = \\{1, 2\\}$, spacing $a\\,b$, $50\\%$ and $a*b*c$; price \\$5 and \\$10.',
    '',
    // Words right against a piece, which need no escape there.
    '#[[Plan]] for Q&[[A]], 注意![^1].',
    '',
    // #949: character references and escapes the author wrote.
    'Entities &copy; &amp; &nbsp;space, &lt;tag&gt; and \\<not html\\>, snake\\_case.',
    '',
    '[ ] not a task, [draft] and a [link](https://example.com).',
    '',
    // #953, #880: two-space breaks and a `<br>` inside a line.
    'line one  ',
    'line two<br>three',
    '',
    // #950: closed and setext headings.
    '## Closed heading ##',
    '',
    'Sub heading',
    '-----------',
    '',
    // #952: `1)`, `1. 1. 1.`, `*` bullets and `[X]`.
    '1) first',
    '2) second',
    '',
    '1. one',
    '1. one again',
    '1. one more',
    '',
    '1) alike',
    '1) again',
    '',
    '* star bullet',
    '* another',
    '',
    '+ plus bullet',
    '',
    '- [X] done',
    '- [ ] todo',
    '',
    // #951, #901: `~~~`, a longer fence with attributes, indented code.
    '~~~python',
    'print("x")',
    '~~~',
    '',
    '`````md title="nested.md"',
    '```',
    'inner',
    '```',
    '`````',
    '',
    '~~~~js meta',
    '~~~',
    '~~~~',
    '',
    '    indented code',
    '',
    // #955: nested emphasis in the order written, whichever that is.
    '***bold italic***, ~~*struck*~~ and *~~struck~~*, ==**marked**== and **==marked==**.',
    '',
  ].join('\n');
  assert.equal(rewrite(source), source);
  // Math, a `<br>` and a character written otherwise are pieces of their line, not words.
  assert.deepEqual(pieces(read(source)), [
    ...['$S = \\{1, 2\\}$', '$a\\,b$', '$50\\%$', '$a*b*c$', '\\$', '\\$'],
    ...['[[Plan]]', '[[A]]', '[^1]'],
    ...['&copy;', '&amp;', '&nbsp;', '&lt;', '&gt;', '\\<', '\\>', '\\_', '<br>'],
  ]);
});

test('Text that would read as syntax is still escaped', () => {
  // Typed as text in the editor, each of these would otherwise become Markdown.
  const text = (value: string) => {
    const tree = {
      type: 'root',
      children: [{ type: 'paragraph', children: [{ type: 'text', value }] }],
    };
    return String(
      unified()
        .use(remarkStringify, { handlers: { text: writeText(false) } } as never)
        .use(remarkGfm, { singleTilde: false })
        .stringify(tree as never),
    ).trimEnd();
  };
  assert.equal(text('# not a heading'), '\\# not a heading');
  assert.equal(text('_emphasis_'), '\\_emphasis\\_');
  assert.equal(text('~~struck~~'), '\\~~struck\\~\\~');
  assert.equal(text('a <b> tag'), 'a \\<b> tag');
  assert.equal(text('[a](b) link'), '\\[a]\\(b) link');
  assert.equal(text('[label]: definition'), '\\[label]: definition');
  assert.equal(text('* item'), '\\* item');
  assert.equal(text('leading  and trailing  '), 'leading  and trailing');
  // A backslash right before a link would take the link’s first bracket.
  const link = { type: 'iroriInline', value: '[[Page]]' };
  const beside = { type: 'paragraph', children: [{ type: 'text', value: 'C:\\' }, link] };
  assert.equal(write([beside], ''), 'C:\\\\[[Page]]\n');
  // In a note with definitions, `[label]` can be a link: brackets stay escaped.
  const tree = {
    type: 'root',
    children: [{ type: 'paragraph', children: [{ type: 'text', value: '[docs] here' }] }],
  };
  const withDefinitions = unified()
    .use(remarkStringify, { handlers: { text: writeText(true) } } as never)
    .stringify(tree as never);
  assert.equal(String(withDefinitions).trimEnd(), '\\[docs] here');
});

test('A link stays the link it is with a [ or a ! right before it', () => {
  for (const [before, link, after, note = ''] of [
    ['Look[', '[[Page]]', ' here'],
    ['Look[', '[[Page]]', '] here'],
    ['Look[[', '[[Page|its name]]', ']] here'],
    ['Look\\[', '[[Page]]', ''],
    ['[', '[[Page]]', ''],
    // Where the note defines links, every `[` is escaped.
    ['Look[', '[[Page]]', ' here', '[x]: y\n'],
    // A `!` typed there makes an embed (editor-pieces.test.ts); one that came to stand there
    // otherwise, as when the space between them is taken out, is a character.
    ['Look!', '[[Page#Part|its name]]', ' here'],
    ['!', '[[Page]]', ''],
    ['Look!!', '[[Page]]', '!'],
    ['Look\\!', '[[Page]]', ''],
    ['Look![', '[[Page]]', ''],
    ['Look！', '[[Page]]', ''],
  ]) {
    const text = (value: string) => (value ? [{ type: 'text', value }] : []);
    const children = [...text(before), { type: 'iroriInline', value: link }, ...text(after)];
    const written = write([{ type: 'paragraph', children }], note);
    const [paragraph] = read(written).children!;
    const shown = (paragraph.children ?? []).map(({ type, value }) =>
      type === 'iroriInline' && value !== link ? readPiece(value!).label : value,
    );
    assert.equal(paragraph.type, 'paragraph', written);
    assert.ok(pieces(paragraph).includes(link), written);
    assert.equal(shown.join(''), before + link + after, written);
    assert.equal(rewrite(written), written);
  }
  // A space between them, or one elsewhere, needs no escape, and an embed is one.
  for (const apart of [
    'Look [ [[Page]] and [draft [[Page]].\n',
    'Look! [[Page]] ! and ![[Page]], !![[Page]].\n',
  ])
    assert.equal(rewrite(apart), apart);
});

test('A reference reads as what its definition says, and one without a definition as text', () => {
  const definitions = '[docs]: https://example.com/docs "Docs"\n[img]: logo.png';
  const line = 'A [link][docs], [docs], ![logo][img] and [missing][none].';
  const [paragraph, below, ...more] = read(`${line}\n\n${definitions}`).children!;
  const [, link, , shortcut, , image, missing] = paragraph.children!;
  for (const reference of [link, shortcut])
    assert.deepEqual(
      [reference.type, reference.url, reference.title],
      ['link', 'https://example.com/docs', 'Docs'],
    );
  assert.deepEqual([image.type, image.url, image.alt], ['image', 'logo.png', 'logo']);
  assert.deepEqual([missing.type, missing.value], ['text', ' and [missing][none].']);
  // The definitions stay in the note as one literal block, as written.
  assert.deepEqual([below.type, below.value, more.length], ['iroriLiteral', definitions, 0]);
});

test('A line break stays one right before a piece, and at a line’s end leaves nothing', () => {
  const inLine = '[[Page]] [[Page|p]] ![[a.png]] $x$ [^1] &nbsp;x \\*x'.split(' ');
  for (const piece of inLine)
    for (const broken of ['\\\n', '  \n', '\n'])
      for (const [first, next] of [
        ['', ''],
        ['- ', '  '],
        ['> ', '> '],
        ['[^1]: ', '    '],
        ['**', ''],
      ]) {
        const source = `${first}aaa${broken}${next}${piece} z${first === '**' ? '**' : ''}\n`;
        assert.equal(rewrite(source), source);
      }
  assert.equal(rewrite('> aaa\\\n> <u>b</u> c\n'), '> aaa\\\n> <u>b</u> c\n');
  // One that would open an HTML block there, and end the paragraph, stays in its line.
  const children = [
    { type: 'text', value: 'aaa' },
    { type: 'break' },
    { type: 'html', value: '<div>' },
  ];
  assert.equal(write([{ type: 'paragraph', children }], ''), 'aaa\\ <div>\n');
  // Markdown has none at the end of a line, which would show its backslash.
  const line = (type: string) => ({
    ...{ type, depth: 2 },
    children: [{ type: 'text', value: 'a' }, { type: 'break' }, { type: 'break' }],
  });
  assert.equal(write([line('paragraph')], ''), 'a\n');
  assert.equal(write([line('heading')], ''), '## a\n');
});

test('An empty line in a list, a quote or a footnote is one again, with what is under it', () => {
  const isEmpty = (node: WrittenNode) => node.type === 'paragraph' && !node.children!.length;
  for (const [source, ...at] of [
    ['- [ ] first\n\n  <br />\n- [ ] second\n', 0, 0, 1],
    ['1. one\n2. two\n\n   <br />\n', 0, 1, 1],
    ['- parent\n- <br />\n\n  - child a\n  - child b\n- next\n', 0, 1, 0],
    ['- parent\n\n  <br />\n\n  - child a\n  - child b\n', 0, 0, 1],
    ['> quoted\n>\n> <br />\n', 0, 1],
    ['A mark[^1].\n\n[^1]: The note.\n\n    <br />\n', 1, 1],
  ] as [string, ...number[]][]) {
    const line = at.reduce((node, index) => node.children![index], read(source));
    assert.ok(isEmpty(line), source);
    assert.equal(rewrite(source), source);
  }
  // One written `<br>` is an empty line too, between the note's blocks.
  assert.ok(isEmpty(read('above\n\n<br>\n\nbelow\n').children![1]));
  // An empty task and an empty cell hold no `<br>` piece; one a person wrote does.
  assert.deepEqual(pieces(read('- [ ] <br />\n\n| a |\n| - |\n| <br /> |\n')), []);
  assert.deepEqual(pieces(read('- [ ] x<br />y\n\n| a |\n| - |\n| <br> |\n')), ['<br />', '<br>']);
  // HTML of the note's own still keeps its list as it is written.
  for (const html of ['<br>', '<div>x</div>', '<br />\n  - child'])
    assert.equal(read(`- one\n\n  ${html}\n- two\n`).children![0].type, 'iroriLiteral');
});

test('A row of a table with fewer cells than the others lacks its last ones', () => {
  const source = '| a | b | c |\n| - | - | - |\n| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 | 7 |\n';
  const rows = read(source).children![0].children!;
  assert.deepEqual(
    rows.map((row) => row.children!.map((cell) => cell.children?.[0]?.value ?? '')),
    [
      ['a', 'b', 'c'],
      ['1', '2', ''],
      ['3', '4', ''],
      ['5', '6', '7'],
    ],
  );
});

test('A URL that stood bare stays so where it still reads as the same link', () => {
  const source = [
    'See https://example.com/a, (https://example.com/b) and **https://example.com/c**!',
    '',
    '一行目',
    'https://example.com/d',
    'www.example.com と me@example.com、「https://example.com/e 」',
    // One in `<…>` keeps them.
    '<https://example.org> と',
    '',
    '| 名 | 先 |',
    '| - | - |',
    '| 甲 | https://example.com/f |',
  ].join('\n');
  assert.equal(rewrite(source).replace(/ +\|/g, ' |').replace(/-+ \|/g, '- |'), source);
  for (const [before, url, after, written] of [
    ['', 'https://example.com', ' を見る', 'https://example.com を見る'],
    ['', 'https://example.com', 'を見る', '<https://example.com>を見る'],
    ['これは', 'https://example.com', '', 'これはhttps://example.com'],
    ['a', 'https://example.com', '', 'a<https://example.com>'],
    ['', 'https://example.com', '. 次', 'https://example.com. 次'],
    ['', 'https://example.com', '.次', '<https://example.com>.次'],
    ['', 'www.example.com', 'を見る', '[www.example.com](http://www.example.com)を見る'],
    ['連絡は', 'me@example.com', 'まで', '連絡はme@example.comまで'],
  ]) {
    const [paragraph] = read(url).children!;
    const text = (value: string) => (value ? [{ type: 'text', value }] : []);
    const children = [...text(before), ...paragraph.children!, ...text(after)];
    assert.equal(write([{ type: 'paragraph', children }], ''), `${written}\n`);
    // Read again, the words beside it are not in it, and it is still a link.
    const [again] = read(written).children!;
    const link = again.children!.find((node) => node.type === 'link');
    assert.equal(link?.children![0].value, url);
  }
  // Bold right after it stays bold: its markers are not read as part of the URL.
  const [paragraph] = read('https://example.com').children!;
  const strong = { type: 'strong', children: [{ type: 'text', value: '太字' }] };
  assert.equal(
    write([{ ...paragraph, children: [...paragraph.children!, strong] }], ''),
    '<https://example.com>**太字**\n',
  );
});

test('New blocks are written in the style the note already has', () => {
  const text = (value: string) => [{ type: 'text', value }];
  const list = (ordered: boolean, words: string[]) => ({
    type: 'list',
    ordered,
    spread: false,
    children: words.map((word) => ({
      type: 'listItem',
      spread: false,
      children: [{ type: 'paragraph', children: text(word) }],
    })),
  });
  const added: WrittenNode[] = [
    { type: 'heading', depth: 2, children: text('New') } as WrittenNode,
    { type: 'code', value: 'x' },
    list(false, ['a', 'b']),
    list(true, ['c', 'd']),
    { type: 'thematicBreak' },
    { type: 'paragraph', children: [...text('one'), { type: 'break' }, ...text('[x] two')] },
  ];
  const usual = ['## New', '```\nx\n```', '- a\n- b', '1. c\n2. d', '---', 'one\\\n[x] two\n'];
  /** The blocks as the usual style writes them, but for those written otherwise. */
  const but = (written: Record<number, string>) => Object.assign([...usual], written);
  for (const [name, note, written] of [
    ['a note with no style yet', 'Text.\n', usual],
    ['open headings', '# One\n\n## Two\n\nText\n', usual],
    ['code, which is not the note’s own writing', '```\n* x\n***\n1) y\n```\n\nText.\n', usual],
    [
      'stars, below frontmatter, whose lines are no divider',
      '---\ntitle: x\n---\n\n* one\n\n***\n',
      but({ 2: '* a\n* b', 4: '***' }),
    ],
    [
      'closed headings and indented code',
      '# One #\n\nText.\n\n    x = 1\n',
      but({ 0: '## New ##', 1: '    x' }),
    ],
    [
      'underlined headings, tildes, one number for all, breaks of two spaces, and definitions',
      'One\n===\n\nTwo\n---\n\n~~~\nx\n~~~\n\n1) a\n1) b\n\nfirst  \nsecond\n\n[x]: y\n',
      but({
        0: 'New\n---',
        1: '~~~\nx\n~~~',
        3: '1) c\n1) d',
        // `[x]` would be a link there, so a bracket typed as text is escaped.
        5: 'one  \n\\[x] two\n',
      }),
    ],
  ] as [string, string, string[]][])
    assert.equal(write(added, note), written.join('\n\n'), name);
});

test('The end of a note stays as it was opened (#960)', () => {
  assert.equal(keepEnding('Text\n', 'Text'), 'Text');
  assert.equal(keepEnding('Text\n', 'Text\n\n'), 'Text\n\n');
  assert.equal(keepEnding('Edited\n', 'Text\n'), 'Edited\n');
  assert.equal(keepEnding('New\n', ''), 'New\n');
  assert.equal(keepEnding('', 'Text'), '');
});

// A document of top-level blocks, written as a block per paragraph.
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    irori_literal: { group: 'block', content: 'text*' },
    paragraph: { group: 'block', content: 'text*' },
    heading: { group: 'block', content: 'text*' },
    bullet_list: { group: 'block', content: 'text*' },
    ordered_list: { group: 'block', content: 'text*' },
    text: {},
  },
});
const block = (type: string, text: string) => schema.node(type, null, [schema.text(text)]);
const serialize = (nodes: Node[]) =>
  `${nodes
    .map((node) =>
      node.type.name === 'heading'
        ? `# ${node.textContent}`
        : node.type.name === 'bullet_list'
          ? `- ${node.textContent}`
          : node.type.name === 'ordered_list'
            ? `1. ${node.textContent}`
            : node.textContent,
    )
    .join('\n\n')}\n`;

/** The text of `source` after its blocks, each of a type or as given, were changed on the page. */
function edited(source: string, types: (string | Node)[], change: (blocks: Node[]) => Node[]) {
  const tree = read(source);
  const opened = schema.node(
    'doc',
    null,
    types.map((type, index) => {
      if (typeof type !== 'string') return type;
      const { start, end } = tree.children![index].position!;
      const words = source.slice(start.offset, end.offset).match(/\p{L}+/gu)!;
      return block(type, words.join(' '));
    }),
  );
  const blocks: Node[] = [];
  opened.forEach((node) => blocks.push(node));
  const places = openedBlocks(tree as never, opened, source)!;
  const unchanged = new Unchanged(opened, source, places, serialize);
  return keepEnding(unchanged.write(schema.node('doc', null, change(blocks))), source);
}
type EditCase = [
  name: string,
  source: string,
  types: (string | Node)[],
  change: (blocks: Node[]) => Node[],
  written: string,
];
const replaced = (at: number, type: string, text: string) => (blocks: Node[]) =>
  blocks.map((node, index) => (index === at ? block(type, text) : node));

test('Blocks an edit did not touch keep their text; edited ones are written again', () => {
  const note = 'Title\n=====\n\nFirst  para\n\n* item\n\n\n\nLast &amp; one';
  const noted = ['heading', 'paragraph', 'bullet_list', block('paragraph', 'Last & one')];
  const head = '---\ncode: |\n  ```\n  sample\n---\n# Title\n\nBody text\n';
  const lists = 'Intro.\n\n  - one\n  - two\n\n   1. three\n   2. four\n';
  const lines = 'Intro.\n\n  Second\n  line.\n\nLast.\n';
  const paragraphs = ['paragraph', 'paragraph', 'paragraph'];
  const beside = '-  one\n\n*  two\n*  three\n\n1. four\n';
  const listed = ['bullet_list', 'bullet_list', 'ordered_list'];
  for (const [name, source, types, change, written] of [
    ['nothing edited', note, noted, (blocks) => blocks, note],
    [
      'typing in one paragraph',
      note,
      noted,
      replaced(1, 'paragraph', 'First para edited'),
      note.replace('First  para', 'First para edited'),
    ],
    [
      'a block moved, and a list above a new one with another marker',
      note,
      noted,
      ([title, , list, last]) => [last, title, list, block('bullet_list', 'new')],
      'Last &amp; one\n\nTitle\n=====\n\n* item\n\n- new',
    ],
    [
      'a title right below frontmatter that holds a fence',
      head,
      ['irori_literal', 'heading', 'paragraph'],
      replaced(2, 'paragraph', 'Body edited'),
      head.replace('Body text', 'Body edited'),
    ],
    [
      // Without it on the first line, the items after the first would be in the first.
      'the indentation a list’s lines go by',
      lists,
      ['paragraph', 'bullet_list', 'ordered_list'],
      replaced(0, 'paragraph', 'Intro. X'),
      lists.replace('Intro.', 'Intro. X'),
    ],
    [
      'the indentation of a paragraph that moved',
      lines,
      paragraphs,
      ([, second, last]) => [last, second],
      'Last.\n\n  Second\n  line.\n',
    ],
    [
      'the same below a line that became a list, which it would put the block in',
      lines,
      paragraphs,
      replaced(0, 'bullet_list', 'Intro.'),
      '- Intro.\n\nSecond\n  line.\n\nLast.\n',
    ],
    [
      'a list beside an edited one',
      beside,
      listed,
      replaced(0, 'bullet_list', 'one X'),
      beside.replace('-  one', '- one X'),
    ],
    [
      'both lists written again where the same marker would make them one',
      beside,
      listed,
      replaced(1, 'bullet_list', 'two X'),
      '- one\n\n- two X\n\n1. four\n',
    ],
    [
      // Were only its first line moved to the margin, its second item would be in the first.
      'a list further in than the one of another kind it comes to stand below',
      '1. one\n\nBetween.\n\n  - two\n  - three\n',
      ['ordered_list', 'paragraph', block('bullet_list', 'two\n- three')],
      ([above, , below]) => [above, below],
      '1. one\n\n- two\n- three\n',
    ],
    // The parser says that a heading right below definitions begins with them.
    ...[
      '[ref]: https://example.com',
      '[a]: https://example.com/a\n[b]: https://example.com/b',
    ].flatMap((definitions) =>
      ['Title\n=====', '  Title\n  ---', 'Two\nlines\n==='].map((title): EditCase => {
        const source = `${definitions}\n${title}\n\nWords.\n`;
        return [
          `a heading below definitions: ${JSON.stringify(source)}`,
          source,
          ['irori_literal', 'heading', 'paragraph'],
          replaced(2, 'paragraph', 'Words X.'),
          source.replace('Words.', 'Words X.'),
        ];
      }),
    ),
  ] as EditCase[])
    assert.equal(edited(source, types, change), written, name);
  // Such a heading is no piece of raw Markdown for what the definition above it holds.
  assert.deepEqual(
    read('[ref]: https://example.com/$$a\nTitle\n=====\n').children!.map(({ type }) => type),
    ['iroriLiteral', 'heading'],
  );
});

test('A block whose place in the note is not certain is not given another’s text', () => {
  // A block that does not say what stands there has no place, in any script.
  const doc = schema.node('doc', null, [
    block('paragraph', '次の段落。'),
    block('paragraph', '最後の段落。'),
  ]);
  const shifted = '考察を書く。\n\n最後の段落。\n';
  const { children } = parser.parse(shifted) as unknown as { children: WrittenNode[] };
  assert.deepEqual(openedBlocks({ children } as never, doc, shifted), [
    undefined,
    { start: 8, end: 14 },
  ]);
  // A tree that does not line up with the document is not used.
  assert.equal(openedBlocks({ children: children.slice(1) } as never, doc, shifted), undefined);
});

test('Inline code in several pieces is written as one', () => {
  const inlineCode = (value: string) => ({ type: 'inlineCode', value });
  const children = [inlineCode('see '), inlineCode('[[Page]]'), inlineCode(' there')];
  const paragraph = { type: 'paragraph', children } as WrittenNode;
  assert.equal(write([paragraph], ''), '`see [[Page]] there`\n');
});

test('Indented code that comes to stand below a list is fenced, not a part of the list', () => {
  const [, code] = read('Text.\n\n    x = 1\n').children!;
  const [list] = read('- item\n').children!;
  assert.equal(write([list, code], ''), '- item\n\n```\nx = 1\n```\n');
});

test('The empty line a page ends in is not a line of spaces from further up', () => {
  const empty = (text = '') => (text ? block('paragraph', text) : schema.node('paragraph'));
  // The editor writes an empty line as `<br />`, a line of spaces as nothing, and
  // nothing for the empty line it keeps after the last block.
  const writer = (nodes: Node[]) => serialize(nodes).replace(/^ +$/m, '');
  const source = 'First.\n\n<br />\n\n- a\n';
  const page = (first: string, line: Node, item: string, last = empty()) =>
    schema.node('doc', null, [block('paragraph', first), line, block('bullet_list', item), last]);
  // The person typed spaces in the empty line the file still has.
  const opened = page('First.', empty('  '), 'a');
  const ranges = [{ start: 0, end: 6 }, { start: 8, end: 14 }, { start: 16, end: 19 }, undefined];
  const unchanged = new Unchanged(opened, source, ranges, writer);
  assert.equal(unchanged.write(opened), source);
  assert.equal(
    unchanged.write(page('First.', opened.child(1), 'ab')),
    source.replace('- a', '- ab'),
  );
  // One more space in that line, and the block before it edited: the line stays, once.
  assert.equal(
    unchanged.write(page('First one.', empty('   '), 'a')),
    source.replace('First.', 'First one.'),
  );
  // Taken out, it does not come back at the end.
  assert.equal(
    unchanged.write(schema.node('doc', null, [block('bullet_list', 'ab'), empty()])),
    '- ab\n',
  );
  // A file that ends in an empty line keeps it when a letter typed there is taken back.
  const ended = 'First.\n\n<br />\n';
  const end = schema.node('doc', null, [block('paragraph', 'First.'), empty()]);
  const kept = new Unchanged(end, ended, ranges.slice(0, 2), writer);
  const edited = schema.node('doc', null, [block('paragraph', 'First one.'), empty()]);
  assert.equal(kept.write(edited), ended.replace('First.', 'First one.'));
});

test('A block the writer fails on is written as its words, and the note around it as ever', () => {
  const source = 'Title\n=====\n\nFirst para\n\n* item\n';
  const opened = schema.node('doc', null, [
    block('heading', 'Title'),
    block('paragraph', 'First para'),
    block('bullet_list', 'item'),
  ]);
  const failing = (nodes: Node[]) => {
    if (nodes.some((node) => node.textContent.includes('para'))) throw Error('no form for it');
    return serialize(nodes);
  };
  const failures: unknown[] = [];
  const ranges = openedBlocks(parser.parse(source) as never, opened, source)!;
  const unchanged = new Unchanged(opened, source, ranges, failing, (why) => failures.push(why));
  // A block nobody touched is not written by it.
  const added = schema.node('doc', null, [...opened.children, block('paragraph', 'More')]);
  assert.equal(unchanged.write(added), `${source}\nMore\n`);
  assert.equal(failures.length, 0);
  const edited = schema.node('doc', null, [
    opened.child(0),
    block('paragraph', 'First para, edited'),
    block('heading', 'New'),
    opened.child(2),
  ]);
  assert.equal(unchanged.write(edited), 'Title\n=====\n\nFirst para, edited\n\n# New\n\n* item\n');
  assert.equal(failures.length, 1);
});

test('`==marked==` words are a highlight, across other formatting, but not a comparison', () => {
  const marked = (source: string) => {
    const processor = unified().use(remarkParse).use(remarkGfm);
    const tree = processor.runSync(processor.parse(source)) as unknown as WrittenNode;
    readAsWritten(tree, source);
    const found: string[] = [];
    const text = (node: WrittenNode): string =>
      node.value ?? (node.children ?? []).map(text).join('');
    const walk = (node: WrittenNode) => {
      if (node.type === 'highlight') found.push(text(node));
      node.children?.forEach(walk);
    };
    walk(tree);
    return found;
  };
  assert.deepEqual(marked('a ==b c== d ==**e** f== **==g==** ==h [[i]]=='), [
    'b c',
    'e f',
    'g',
    'h [[i]]',
  ]);
  assert.deepEqual(
    marked('a == b == c, ===x===, `==y==`, [[==z==]], <https://a.b/?q==1==>, \\=\\=n==\n'),
    [],
  );
});
