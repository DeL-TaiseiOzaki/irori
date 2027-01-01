import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPropertyPage } from '../src/domain/scopes';
import type { Space } from '../src/domain/types';
import {
  frontmatterHead,
  joinPage,
  newPageText,
  parseProperties,
  propertyAt,
  propertyDeclaration,
  requiredKeys,
  setProperty,
  splitPage,
  stampLastChange,
  withProperty,
} from '../src/domain/properties';

// The frontmatter example irori-templete's contract gives, comments and flow
// collections included.
const templateYaml = `type: artifact                       # required; one of the types above
title: Proposal for customer A, v2   # required
description: One sentence an agent reads to decide whether to open this page.  # required
generated: { by: human:taisei, at: 2026-09-17T10:00:00Z }   # required; who last changed the page
status: stable                       # draft | stable | deprecated
resource: contents/drive/output/proposal-v2.pptx
sources:                             # what this page was made from
  - { id: rfp, resource: contents/drive/source/customer-a-rfp.pdf, title: Customer A RFP, last_modified: 2026-09-01T00:00:00Z }
  - { id: pricing, resource: ../decisions/annual-fixed-pricing.md, title: Annual fixed pricing }
verified: [{ by: human:owner, at: 2026-09-18T09:00:00Z }]
stale_after: 2027-03-31T00:00:00Z
tags: [pricing]
x-team: keep me
relations:
  - { rel: uses, target: ../wiki/retry-budget.md }`;
const page = `---\n${templateYaml}\n---\n\n# Proposal\n\nBody text.\n`;

const declaration = propertyDeclaration.parse({
  schemaVersion: 1,
  properties: {
    type: { kind: 'type' },
    title: { kind: 'text' },
    description: { kind: 'text' },
    generated: { kind: 'actor-time', auto: 'last-change' },
    status: { kind: 'select', options: ['draft', 'stable', 'deprecated'], default: 'stable' },
    tags: { kind: 'multi-select' },
  },
  required: ['type', 'title', 'description', 'generated'],
  types: { artifact: { heading: '# Artifacts', required: ['resource', 'sources'] } },
  relations: { uses: { from: 'any', to: 'page' } },
  avoid: [],
  futureKey: true,
});

/** Lines that differ between two texts, as [before, after] pairs. */
function changedLines(before: string, after: string) {
  const a = before.split('\n'),
    b = after.split('\n');
  return a.flatMap((line, index) => (line === b[index] ? [] : [[line, b[index]]]));
}

test('A page splits at its frontmatter and joins back to the same bytes', () => {
  for (const text of [
    page,
    page.replace(/\n/g, '\r\n'),
    `\uFEFF${page}`,
    '---\n---\nbody\n',
    '---\ntitle: x\n---',
    '# No frontmatter\n',
    '---\nnot closed\n',
  ]) {
    const split = splitPage(text);
    assert.equal(split.head + split.body, text);
    assert.equal(joinPage(split, split.body), text);
  }
  assert.equal(splitPage(page).yaml, templateYaml);
  assert.equal(splitPage('---\n---\nbody\n').yaml, '');
  assert.equal(splitPage('# No frontmatter\n').yaml, undefined);
  assert.equal(splitPage('---\r\na: 1\r\n---\r\nbody').newline, '\r\n');
  // YAML typed by hand is kept to its last blank line.
  for (const yaml of ['a: 1', 'a: 1\n', '', 'a: 1\n\n'])
    assert.equal(splitPage(frontmatterHead(yaml) + 'body').yaml, yaml, JSON.stringify(yaml));
});

test('The first words of a page that ends with its properties begin a line of their own', () => {
  for (const [text, joined] of [
    ['---\ntitle: x\n---', '---\ntitle: x\n---\nhello\n'],
    ['---\ntitle: x\n--- ', '---\ntitle: x\n--- \nhello\n'],
    ['---\r\ntitle: x\r\n---', '---\r\ntitle: x\r\n---\r\nhello\n'],
    ['---\ntitle: x\n---\n', '---\ntitle: x\n---\nhello\n'],
    ['', 'hello\n'],
  ]) {
    const page = splitPage(text);
    assert.equal(joinPage(page, 'hello\n'), joined);
    assert.equal(joinPage(page, ''), text);
    assert.equal(splitPage(joined).yaml, page.yaml);
  }
  // Text that begins with a line break ends the head itself.
  assert.equal(joinPage(splitPage('---\n---'), '\n'), '---\n---\n');
});

test('A property edit rewrites only that property, and leaves the rest as written', () => {
  const edited = (before: string, after: string) => templateYaml.replace(before, after);
  const blockList = 'tags:\n  - a\n  - b\nnext: 1\n';
  const cases: [string, string, string[], Parameters<typeof setProperty>[2], string][] = [
    [
      'a value before a comment',
      templateYaml,
      ['status'],
      'draft',
      edited('status: stable ', 'status: draft '),
    ],
    [
      'a value inside a flow mapping',
      templateYaml,
      ['generated', 'by'],
      'human:ozaki',
      edited('by: human:taisei', 'by: human:ozaki'),
    ],
    [
      'a value with a comma inside a flow mapping',
      templateYaml,
      ['generated', 'by'],
      'human:a, b',
      edited('by: human:taisei', 'by: "human:a, b"'),
    ],
    [
      'a value YAML needs quoted',
      templateYaml,
      ['title'],
      'Proposal: v3',
      edited('title: Proposal for customer A, v2 ', 'title: "Proposal: v3" '),
    ],
    [
      'a flow list',
      templateYaml,
      ['tags'],
      ['pricing', 'q3'],
      edited('tags: [pricing]', 'tags: [pricing, q3]'),
    ],
    ['a block list', blockList, ['tags'], ['a', 'c', 'd'], 'tags:\n  - a\n  - c\n  - d\nnext: 1\n'],
    ['a block list emptied', blockList, ['tags'], [], 'tags: []\nnext: 1\n'],
    [
      'a new key goes last',
      templateYaml,
      ['sensitivity'],
      'internal',
      `${templateYaml}\nsensitivity: internal\n`,
    ],
    ['the first key', '', ['title'], 'New', 'title: New\n'],
    [
      'a removed key takes its nested lines and no others',
      templateYaml,
      ['sources'],
      undefined,
      templateYaml.replace(/^sources:.*\n(?:  - .*\n)+/m, ''),
    ],
  ];
  for (const [name, yaml, path, value, after] of cases)
    assert.equal(setProperty(yaml, path, value), after, name);

  // On a whole page: its line endings, its BOM and its body too, and no blank line is left.
  const windows = `\uFEFF${page.replace(/\n/g, '\r\n')}`;
  const pages: [string, string, string[], string | number, string][] = [
    [
      'CRLF and BOM',
      windows,
      ['status'],
      'draft',
      windows.replace('status: stable ', 'status: draft '),
    ],
    ['a new key of a page', '---\na: 1\n---\nbody', ['b'], 2, '---\na: 1\nb: 2\n---\nbody'],
    ['a page without frontmatter', 'body', ['title'], 'x', '---\ntitle: x\n---\nbody'],
  ];
  for (const [name, text, path, value, after] of pages)
    assert.equal(withProperty(text, path, value), after, name);
});

test('A property edit that writes its entry again leaves every other one as written', () => {
  const others = `# Quoted
x: 'one'
y: "tw\\u006f"   # an escape
z: |
  three
  four

long: >-
  folded over
  two lines
plain: over
  two lines
map: { a: 1,b: 007 }
list:
- 1.50
-   x
empty:`;
  const yaml = `# About this page\n${templateYaml}\n${others}`;
  for (const [name, path, value, entry, after] of [
    ['a block list emptied', ['relations'], [], /^relations:\n(?: {2}- .*\n)+/m, 'relations: []\n'],
    ['a longer one emptied', ['sources'], [], /^sources:.*\n(?: {2}- .*\n)+/m, 'sources: []\n'],
    ['a mapping made a text', ['generated'], 'me', /^generated: \{.*?\}/m, 'generated: me'],
    ['a list made a text', ['tags'], 'pricing', /^tags: .*\n/m, 'tags: pricing\n'],
    ['a text made a list', ['x-team'], ['me'], /^x-team: .*\n/m, 'x-team: [me]\n'],
    ['the first tag of an empty key', ['empty'], ['a'], /^empty:/m, 'empty: [a]'],
    ['a text for an empty key', ['empty'], 'a', /^empty:/m, 'empty: a'],
    ['a key added to a mapping', ['map', 'c'], 1, /^map: .*/m, 'map: {a: 1, b: 007, c: 1}'],
  ] as [string, string[], Parameters<typeof setProperty>[2], RegExp, string][])
    assert.equal(setProperty(yaml, path, value), yaml.replace(entry, after), name);
  assert.equal(
    setProperty('tags: # a list\nb: 1\n', ['tags'], ['a']),
    'tags: [a] # a list\nb: 1\n',
  );
});

const numbers = [
  ...['01234', '+81312345678', '12345678901234567890', '9007199254740993'],
  ...['1.50', '1E3', '0xFF', '.5'],
];

test('A property edit that writes its entry again leaves every other number as it is written', () => {
  for (const number of numbers) {
    // The last tag taken off a list written line by line, and the first one put on an empty key.
    for (const [before, value, after] of [
      ['tags:\n  - a\n', [], 'tags: []\n'],
      ['tags:\n', ['a'], 'tags: [a]\n'],
    ] as const)
      assert.equal(
        setProperty(`code: ${number}\n${before}`, ['tags'], [...value]),
        `code: ${number}\n${after}`,
      );
    // Beside the value in its own entry, and where the whole frontmatter is one flow mapping.
    assert.equal(
      setProperty(`a:\n  code: ${number}\n`, ['a', 'b'], 'x'),
      `a:\n  code: ${number}\n  b: x\n`,
    );
    assert.equal(
      setProperty(`{code: ${number}, tags: x}`, ['tags'], ['a']),
      `{code: ${number}, tags: [a]}\n`,
    );
  }
});

test('A save that fills an empty last change leaves every other number as it is written', () => {
  const stamped = propertyDeclaration.parse({
    schemaVersion: 1,
    properties: { generated: { kind: 'actor-time', auto: 'last-change' } },
  });
  for (const number of numbers)
    assert.match(
      stampLastChange(
        `---\ncode: ${number}\ngenerated:\n---\nbody\n`,
        stamped,
        'human:me',
        new Date(),
      ),
      new RegExp(`^---\\ncode: ${number.replace(/[+.]/g, '\\$&')}\\ngenerated: `),
    );
});

test('Frontmatter that does not parse is reported, and not edited', () => {
  assert.match(parseProperties('a: 1\na: 2').error ?? '', /unique|duplicate/i);
  assert.ok(parseProperties('a: [1').error);
  assert.equal(parseProperties('- a\n- b').error, 'キーと値の組になっていません。');
  assert.throws(() => setProperty('a: [1', ['a'], 2));
  // irori's own sentence first, then the library's words, which the screen folds.
  for (const yaml of ['title: a: b', 'a: &x 1\nb: *x'])
    assert.match(
      parseProperties(yaml).error ?? '',
      /^YAML として正しくありません。\n\n[A-Z]/,
      yaml,
    );
  const broken = '---\na: [1\n---\nbody\n';
  assert.equal(stampLastChange(broken, declaration, 'human:x', new Date()), broken);
});

test('The last change names the person and the moment', () => {
  const at = new Date(2026, 8, 29, 10, 0, 0);
  const next = stampLastChange(page, declaration, 'human:ozaki', at);
  const generated = parseProperties(splitPage(next).yaml).values.generated as Record<
    string,
    string
  >;
  assert.equal(generated.by, 'human:ozaki');
  assert.match(generated.at, /^2026-09-29T10:00:00[+-]\d\d:\d\d$/);
  assert.equal(changedLines(page, next).length, 1);
  assert.equal(splitPage(next).body, splitPage(page).body);
  // Missing, it is added as one flow mapping.
  const bare = '---\ntitle: x\n---\nbody';
  assert.match(
    stampLastChange(bare, declaration, 'human:ozaki', at),
    /^---\ntitle: x\ngenerated: \{ by: human:ozaki, at: 2026-09-29T10:00:00[+-]\d\d:\d\d \}\n---\nbody$/,
  );
  // Nothing without a declaration, an actor or frontmatter.
  assert.equal(stampLastChange(page, null, 'human:ozaki', at), page);
  assert.equal(stampLastChange(page, declaration, undefined, at), page);
  assert.equal(stampLastChange('# body only\n', declaration, 'human:ozaki', at), '# body only\n');
});

test('A page of a type requires the keys of every page and those of its type', () => {
  assert.deepEqual(requiredKeys(declaration, 'artifact'), [
    'type',
    'title',
    'description',
    'generated',
    'resource',
    'sources',
  ]);
  assert.deepEqual(requiredKeys(declaration, 'unknown'), declaration.required);
  assert.deepEqual(requiredKeys(null, 'artifact'), []);
});

test('The Markdown pages of Knowledge show properties; folder indexes, Schema and Contents do not', () => {
  const space = { contents: ['contents'] } as unknown as Space;
  for (const [file, shows] of [
    ['Knowledge_Base/wiki/a.md', true],
    ['notes/free-folder/a.md', true],
    ['Knowledge_Base/wiki/index.md', false],
    ['Knowledge_Base/data.csv', false],
    ['AGENTS.md', false],
    ['.agents/skills/a/SKILL.md', false],
    ['contents/drive/memo.md', false],
    // The repository's front page is Schema, not a page (ADR 028); a nested one is a page.
    ['README.md', false],
    ['readme.md', false],
    ['Readme.MD', false],
    ['Knowledge_Base/README.md', true],
    ['notes/readme.md', true],
  ] as const)
    assert.equal(isPropertyPage(space, file), shows, file);
});

test('A new page of a type starts with the keys that type requires', () => {
  const declaration = propertyDeclaration.parse({
    schemaVersion: 1,
    properties: {
      type: { kind: 'type' },
      title: { kind: 'text' },
      description: { kind: 'text' },
      generated: { kind: 'actor-time', auto: 'last-change' },
      status: { kind: 'select', options: ['draft', 'stable'], default: 'stable' },
      resource: { kind: 'link' },
      sources: { kind: 'sources' },
    },
    required: ['type', 'title', 'description', 'generated'],
    types: { artifact: { required: ['resource', 'sources'] }, journal: {} },
  });
  const at = new Date(2026, 10, 13, 9, 30, 0);
  const text = newPageText(declaration, 'artifact', 'Proposal: v2 #1', 'human:mika', at);
  const page = splitPage(text);
  assert.equal(page.body, '\n');
  const { values, keys, error } = parseProperties(page.yaml);
  assert.equal(error, undefined);
  // The type first, then the title, then what every page and this type require; nothing else.
  assert.deepEqual(keys, ['type', 'title', 'description', 'generated', 'resource', 'sources']);
  assert.equal(values.type, 'artifact');
  assert.equal(values.title, 'Proposal: v2 #1');
  assert.equal(values.description, '');
  assert.deepEqual(values.sources, []);
  assert.equal((values.generated as { by: string }).by, 'human:mika');
  assert.match((values.generated as { at: string }).at, /^2026-11-13T09:30:00[+-]\d\d:\d\d$/);
  // Without a person to name, the last change is left for the first save.
  const unnamed = parseProperties(
    splitPage(newPageText(declaration, 'journal', 'Day', undefined, at)).yaml,
  );
  assert.deepEqual(unnamed.keys, ['type', 'title', 'description']);
});

test('A place in the YAML belongs to the entry it stands in, and a comment to none', () => {
  const yaml =
    'title: "A plan: v2"   # a note\n# about the tags\ntags:\n  - one\n  - two\nempty:\nby: { id: x, at: 1 }\n';
  const at = (text: string) => {
    const found = propertyAt(yaml, yaml.indexOf(text));
    return found && [found.key, yaml.slice(found.from, found.to).trim()];
  };
  assert.deepEqual(at('title'), ['title', '"A plan: v2"']);
  assert.deepEqual(at('v2'), ['title', '"A plan: v2"']);
  assert.equal(at('a note'), undefined);
  assert.equal(at('about the tags'), undefined);
  assert.deepEqual(at('two'), ['tags', '- one\n  - two']);
  assert.equal(at('empty')?.[0], 'empty');
  assert.deepEqual(at('id: x'), ['by', '{ id: x, at: 1 }']);
  assert.equal(propertyAt('title: [unclosed', 3), undefined);
  assert.equal(propertyAt('', 0), undefined);
});
