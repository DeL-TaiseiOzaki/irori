import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeTexts, withKeysOf } from '../src/domain/merge-text';

const base = '# Plan\n\nFirst line.\n\nSecond line.\n\nThird line.\n';

test('Changes to different lines both stand', () => {
  const mine = base.replace('First line.', 'First line, mine.');
  assert.equal(
    mergeTexts(base, mine, `${base}\nAdded by another.\n`),
    `${mine}\nAdded by another.\n`,
  );
  assert.equal(
    mergeTexts(base, mine, base.replace('Third line.\n', '')),
    mine.replace('Third line.\n', ''),
  );
  // A line added beside one the other changed has its place.
  assert.equal(mergeTexts('a\nb\nc\n', 'a\nB\nc\n', 'a\nb\nnew\nc\n'), 'a\nB\nnew\nc\n');
  assert.equal(mergeTexts('a\nb\n', 'a\nnew\nb\n', 'a\nB\n'), 'a\nnew\nB\n');
  // What both did stands once.
  const both = base.replace('Second', 'Next');
  assert.equal(mergeTexts(base, both.replace('First', 'One'), both), both.replace('First', 'One'));
  assert.equal(mergeTexts(base, mine, mine), mine);
  assert.equal(mergeTexts(base, mine, base), mine);
  assert.equal(mergeTexts(base, base, mine), mine);
});

test('The same lines, or what cannot be told, stay for the person to settle', () => {
  for (const [ours, theirs] of [
    [base.replace('First line.', 'Mine.'), base.replace('First line.', 'Theirs.')],
    // Added at one place: which comes first cannot be told.
    [`${base}mine\n`, `${base}theirs\n`],
    // One wrote in what the other took away.
    [base.replace('Second', 'My second'), base.replace('\nSecond line.\n\n', '\n')],
    // A line without its break would run into the one added after it.
    [base.replace('Third line.\n', 'Third, mine.'), `${base}theirs\n`],
  ])
    assert.equal(mergeTexts(base, ours, theirs), undefined);
  // Two lines that each fit, and together give one key twice.
  const page = '---\ntype: note\n\n# keys\n\ntitle: A\n---\n';
  assert.equal(
    mergeTexts(
      page,
      page.replace('type: note\n', 'type: note\nowner: me\n'),
      page.replace('title: A\n', 'title: A\nowner: them\n'),
    ),
    undefined,
  );
});

test('A save’s stamp does not stand against another’s', () => {
  const was = '---\ntitle: A\ngenerated: { by: human:a, at: 1 }\n---\nbody\n';
  const mine = '---\ntitle: A\ngenerated: { by: human:me, at: 2 }\n---\nbody, mine\n';
  assert.equal(withKeysOf(mine, was, ['generated']), was.replace('body', 'body, mine'));
  const block = '---\ngenerated:\n  by: a\n  at: 1\ntitle: A\n---\n';
  assert.equal(withKeysOf(block.replace('by: a', 'by: me'), block, ['generated']), block);
  // A stamp the file never had is taken out; a page without frontmatter is left alone.
  assert.equal(
    withKeysOf(mine, was.replace(/generated.*\n/, ''), ['generated']),
    '---\ntitle: A\n---\nbody, mine\n',
  );
  assert.equal(withKeysOf('body\n', was, ['generated']), 'body\n');
});

/** The same sequence each run (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('Two writers lose no word of either', () => {
  const next = random(20261225);
  const pick = <T>(items: T[]) => items[Math.floor(next() * items.length)];
  let word = 0;
  /** A version with some lines added, taken out or written on, each word new. */
  const edit = (lines: string[], who: string) => {
    const out = [...lines];
    const added: string[] = [];
    const removed = new Set<string>();
    for (let edits = 1 + Math.floor(next() * 3); edits > 0; edits--) {
      const at = Math.floor(next() * (out.length + 1));
      const fresh = `${who}${word++}`;
      const roll = next();
      if (roll < 0.35 || at === out.length) {
        out.splice(at, 0, fresh);
        added.push(fresh);
      } else if (roll < 0.55) removed.add(out.splice(at, 1)[0].split(' ')[0]);
      else {
        out[at] = `${out[at]} ${fresh}`;
        added.push(fresh);
      }
    }
    return { text: out.map((line) => `${line}\n`).join(''), added, removed };
  };
  let joined = 0;
  const rounds = 4000;
  for (let round = 0; round < rounds; round++) {
    const lines = Array.from({ length: 1 + Math.floor(next() * 14) }, () =>
      pick(['', `b${word++}`, `b${word++}`]),
    );
    const was = lines.map((line) => `${line}\n`).join('');
    const mine = edit(lines, 'mine');
    const theirs = edit(lines, 'theirs');
    const merged = mergeTexts(was, mine.text, theirs.text);
    // Which side is named first makes no difference to whether they join.
    assert.equal(merged === undefined, mergeTexts(was, theirs.text, mine.text) === undefined);
    if (merged === undefined) continue;
    joined++;
    const words = new Set(merged.split(/\s+/));
    for (const fresh of [...mine.added, ...theirs.added]) {
      // A word one of them added and then took out again is in neither version.
      if (mine.text.includes(fresh) || theirs.text.includes(fresh))
        assert.ok(
          words.has(fresh),
          `round ${round}: ${fresh}\n${was}\n${mine.text}\n${theirs.text}`,
        );
    }
    for (const line of lines.filter(Boolean))
      if (!mine.removed.has(line.split(' ')[0]) && !theirs.removed.has(line.split(' ')[0]))
        assert.ok(words.has(line.split(' ')[0]), `round ${round}: lost ${line}`);
  }
  // Long notes written in different places mostly join.
  assert.ok(joined > rounds / 4, `${joined} of ${rounds} joined`);
});
