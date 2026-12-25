import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import remarkGfm from 'remark-gfm';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { readAsWritten, type WrittenNode } from '../src/editor/as-written';
import {
  preserveTree,
  readPiece,
  remarkFrontmatter,
  typedPieces,
  writingStyle,
} from '../src/editor/pieces';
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
const rewrite = (source: string) => write(read(source).children!, source);

/** Blocks as the editor hands them to the writer, in the style of the note they stand in. */
function write(blocks: WrittenNode[], source: string) {
  const asEdited = (node: WrittenNode): WrittenNode =>
    node.type === 'iroriLiteral'
      ? { type: 'html', value: node.value }
      : node.data?.iroriBare
        ? { type: 'bareUrl', value: node.children![0].value, url: node.url }
        : node.type === 'paragraph' && !node.children!.length
          ? { ...node, children: [{ type: 'html', value: '<br />' }] }
          : { ...node, children: node.children?.map(asEdited) };
  const { breaks, definitions, ...style } = noteStyle(source);
  const parse = (markdown: string) => parser.parse(markdown) as unknown as WrittenNode;
  const written = unified()
    .use(remarkStringify, {
      ...writingStyle(source),
      ...style,
      join: [joinEmptyLine],
      handlers: {
        root: writeRoot(parse),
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

// First in the file: what the library makes of its patterns lasts as long as the app does.
test('A note is written whichever notes were written before it', () => {
  for (const source of [
    // Inline code has the library use every pattern it has, before a word is written.
    '`npm` fills cache_total, ==x==, a<b and 1~2.\n',
    '`npm` fills #cache_total, a<b and 1~2.\n\n[site]: https://example.invalid/\n',
    '## `npm` in C#\n\n#tag, [draft] and cache_total\n',
  ])
    assert.equal(rewrite(source), source);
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
    '* star bullet',
    '* another',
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
    '    indented code',
    '',
    // #955: nested emphasis in the order written.
    '***bold italic*** and ~~*struck*~~ text.',
    '',
  ].join('\n');
  assert.equal(rewrite(source), source);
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

test('References, definitions, `<br>`, math and escapes are read as written', () => {
  const source = [
    'A [link][docs], [docs], ![logo][img] and [missing][none].',
    '',
    'one<br>two and $x_1$ and \\$5 &amp; more',
    '',
    '<br>',
    '',
    'Visit https://example.com, www.example.com and <https://example.org>.',
    '',
    '[docs]: https://example.com/docs "Docs"',
    '[img]: logo.png',
  ].join('\n');
  const tree = read(source);
  assert.deepEqual(
    tree.children!.map((node) => node.type),
    // A `<br>` alone is the editor's empty line (preserveTree).
    ['paragraph', 'paragraph', 'paragraph', 'paragraph', 'iroriLiteral'],
  );
  // The definitions stay as one literal block, as written.
  assert.equal(tree.children![4].value, '[docs]: https://example.com/docs "Docs"\n[img]: logo.png');
  const [, link, , shortcut, , image, missing] = tree.children![0].children!;
  assert.equal(link.type, 'link');
  assert.deepEqual(link.data?.iroriReference, {
    identifier: 'docs',
    label: 'docs',
    referenceType: 'full',
    url: 'https://example.com/docs',
    title: 'Docs',
  });
  assert.equal(
    (shortcut.data?.iroriReference as { referenceType: string }).referenceType,
    'shortcut',
  );
  assert.equal(image.type, 'image');
  assert.equal(image.url, 'logo.png');
  // A reference without a definition is text, as Markdown reads it.
  assert.deepEqual([missing.type, missing.value], ['text', ' and [missing][none].']);
  assert.deepEqual(pieces(tree.children![1]), ['<br>', '$x_1$', '\\$', '&amp;']);
  const links = tree.children![3].children!.filter((node) => node.type === 'link');
  assert.deepEqual(
    links.map((node) => !!node.data?.iroriBare),
    [true, true, false],
  );
  assert.equal(readPiece('<br>').kind, 'break');
  assert.deepEqual(readPiece('$x_1$'), { kind: 'math', label: '$x_1$' });
  assert.deepEqual(readPiece('\\$'), { kind: 'character', label: '$' });
  assert.deepEqual(readPiece('&#x20;'), { kind: 'character', label: ' ' });
  // Math typed into a paragraph closes into a piece; a price does not.
  assert.deepEqual(
    [...'cost $5 and $10, then $a*b$ and $x$.'.matchAll(typedPieces)].map((match) => match[0]),
    ['$a*b$', '$x$'],
  );
});

test('A line break right before a piece stays one, however it is written', () => {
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
});

test('Line breaks at the end of a line, which Markdown has not, show no backslash', () => {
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

test('A heading, list, task and code block note how they were written', () => {
  const tree = read(
    [
      'Title',
      '=====',
      '',
      '## Closed ##',
      '',
      '1) a',
      '1) b',
      '',
      '+ [X] done',
      '',
      '~~~~js meta',
      'x',
      '~~~~',
      '',
      '**_x_** and _**y**_',
    ].join('\n'),
  );
  const [setext, closed, ordered, bullets, code, emphasis] = tree.children!;
  assert.deepEqual(setext.data?.iroriWritten, { setext: true });
  assert.deepEqual(closed.data?.iroriWritten, { setext: false, closeAtx: true });
  assert.deepEqual(ordered.data?.iroriWritten, {
    bulletOrdered: ')',
    incrementListMarker: false,
  });
  assert.deepEqual(bullets.data?.iroriWritten, { bullet: '+' });
  assert.deepEqual(bullets.children![0].data?.iroriWritten, { checked: 'X' });
  assert.deepEqual(code.data?.iroriWritten, { fences: true, fence: '~', fenceLength: 4 });
  const [strong, , outer] = emphasis.children!;
  assert.equal(strong.children![0].data?.iroriWithin, 'strong');
  assert.equal(outer.children![0].data?.iroriWithin, 'emphasis');
});

test("A note's own style is the one new blocks are written in", () => {
  assert.deepEqual(noteStyle('# One\n\n## Two\n\nText\n'), {
    setext: false,
    closeAtx: false,
    fence: '`',
    fences: true,
    bulletOrdered: '.',
    incrementListMarker: true,
    breaks: 'backslash',
    definitions: false,
  });
  const style = noteStyle(
    'One\n===\n\nTwo\n---\n\n~~~\nx\n~~~\n\n1) a\n1) b\n\nfirst  \nsecond\n\n[x]: y\n',
  );
  assert.deepEqual(
    [style.setext, style.fence, style.bulletOrdered, style.incrementListMarker, style.breaks],
    [true, '~', ')', false, 'spaces'],
  );
  assert.equal(style.definitions, true);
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

test('An edit preserves the exact header and adjacent title when the header contains a fence', () => {
  const head = '---\ncode: |\n  ```\n  sample\n---';
  const source = head + '\n# Title\n\nBody text\n';
  const opened = schema.node('doc', null, [
    block('irori_literal', head),
    block('heading', 'Title'),
    block('paragraph', 'Body text'),
  ]);
  const ranges = openedBlocks(read(source) as never, opened, source)!;
  const unchanged = new Unchanged(opened, source, ranges, serialize);
  const edited = schema.node('doc', null, [
    opened.child(0),
    opened.child(1),
    block('paragraph', 'Body edited'),
  ]);
  assert.equal(unchanged.write(edited), source.replace('Body text', 'Body edited'));
});

test('Blocks an edit did not touch keep their text; edited ones are written again', () => {
  const source = 'Title\n=====\n\nFirst  para\n\n* item\n\n\n\nLast &amp; one';
  const tree = parser.parse(source) as unknown as { children: WrittenNode[] };
  const opened = schema.node('doc', null, [
    block('heading', 'Title'),
    block('paragraph', 'First para'),
    block('bullet_list', 'item'),
    block('paragraph', 'Last & one'),
  ]);
  const blocks = openedBlocks(tree as never, opened, source)!;
  assert.deepEqual(blocks, [
    { start: 0, end: 11 },
    { start: 13, end: 24 },
    { start: 26, end: 32 },
    { start: 36, end: 50 },
  ]);
  const unchanged = new Unchanged(opened, source, blocks, serialize);
  assert.equal(keepEnding(unchanged.write(opened), source), source);
  // Typing in one paragraph writes that paragraph alone.
  const edited = schema.node('doc', null, [
    opened.child(0),
    block('paragraph', 'First para edited'),
    opened.child(2),
    opened.child(3),
  ]);
  assert.equal(
    keepEnding(unchanged.write(edited), source),
    'Title\n=====\n\nFirst para edited\n\n* item\n\n\n\nLast &amp; one',
  );
  // A block moved keeps its text, and so does a list above a new one with another marker.
  const moved = schema.node('doc', null, [
    opened.child(3),
    opened.child(0),
    opened.child(2),
    block('bullet_list', 'new'),
  ]);
  assert.equal(
    keepEnding(unchanged.write(moved), source),
    'Last &amp; one\n\nTitle\n=====\n\n* item\n\n- new',
  );
  // A block that does not say what stands there has no place, in any script.
  const paired = schema.node('doc', null, [
    block('paragraph', '次の段落。'),
    block('paragraph', '最後の段落。'),
  ]);
  const shifted = '考察を書く。\n\n最後の段落。\n';
  assert.deepEqual(openedBlocks(parser.parse(shifted) as never, paired, shifted), [
    undefined,
    { start: 8, end: 14 },
  ]);
  // A tree that does not line up with the document is not used.
  assert.equal(
    openedBlocks({ children: tree.children.slice(1) } as never, opened, source),
    undefined,
  );
});

/** The text of `source` after its blocks were changed on the page. */
function edited(source: string, types: string[], change: (blocks: Node[]) => Node[]) {
  const tree = read(source);
  const opened = schema.node(
    'doc',
    null,
    types.map((type, index) => {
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
const replaced = (at: number, type: string, text: string) => (blocks: Node[]) =>
  blocks.map((node, index) => (index === at ? block(type, text) : node));

test('A block below one that was edited keeps the indentation its lines go by', () => {
  // Without it on the first line, the items after the first would be in the first.
  const lists = 'Intro.\n\n  - one\n  - two\n\n   1. three\n   2. four\n';
  const types = ['paragraph', 'bullet_list', 'ordered_list'];
  assert.equal(
    edited(lists, types, replaced(0, 'paragraph', 'Intro. X')),
    lists.replace('Intro.', 'Intro. X'),
  );
  const quote = 'Intro.\n\n  Second\n  line.\n\nLast.\n';
  const paragraphs = ['paragraph', 'paragraph', 'paragraph'];
  assert.equal(
    edited(quote, paragraphs, ([, second, last]) => [last, second]),
    'Last.\n\n  Second\n  line.\n',
  );
  // Below a line that became a list it would put the block in the list.
  assert.equal(
    edited(quote, paragraphs, replaced(0, 'bullet_list', 'Intro.')),
    '- Intro.\n\nSecond\n  line.\n\nLast.\n',
  );
});

test('A list beside an edited one keeps its text where the two do not run together', () => {
  const source = '- one\n\n*  two\n*  three\n\n1. four\n';
  const types = ['bullet_list', 'bullet_list', 'ordered_list'];
  assert.equal(
    edited(source, types, replaced(0, 'bullet_list', 'one X')),
    source.replace('one', 'one X'),
  );
  // Both are written again where the same marker would make them one.
  assert.equal(
    edited(source, types, replaced(1, 'bullet_list', 'two X')),
    '- one\n\n- two X\n\n1. four\n',
  );
});

test('Each byte of a note belongs to one block, also below a link definition', () => {
  // The parser says that such a heading begins with the definitions above it.
  for (const definitions of [
    '[ref]: https://example.com',
    '[a]: https://example.com/a\n[b]: https://example.com/b',
  ])
    for (const title of ['Title\n=====', '  Title\n  ---', 'Two\nlines\n===']) {
      const source = `${definitions}\n${title}\n\nWords.\n`;
      const types = ['irori_literal', 'heading', 'paragraph'];
      const text = edited(source, types, replaced(2, 'paragraph', 'Words X.'));
      assert.equal(text, source.replace('Words.', 'Words X.'));
    }
  // The heading is no piece of raw Markdown for what the definition above it holds.
  const tree = read('[ref]: https://example.com/$$a\nTitle\n=====\n');
  assert.deepEqual(
    tree.children!.map(({ type }) => type),
    ['iroriLiteral', 'heading'],
  );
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
