import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostArguments } from '../src/domain/host-requests';
import {
  draftCount,
  keptDraft,
  noteDraft,
  overOthers,
  sameDraft,
  stillStored,
  unsavedDraft,
  type NoteDraft,
} from '../src/domain/note-drafts';

const aside: NoteDraft = { text: 'set aside', baseHash: 'first' };
const note = { text: 'on disk', hash: 'second', draft: aside };

test('Words not in the file are kept on the version they were written on, over the drafts that wait', () => {
  const alone = { text: note.text, hash: note.hash };
  const more = `${aside.text} and more`;
  for (const [what, kept, expected] of [
    [
      'typed over a waiting draft',
      keptDraft(note, 'typing'),
      { text: 'typing', baseHash: 'second', earlier: aside },
    ],
    ['undone over a waiting draft', keptDraft(note, note.text), aside],
    ['typed alone', keptDraft(alone, 'typing'), { text: 'typing', baseHash: 'second' }],
    ['undone alone', keptDraft(alone, note.text), undefined],
    ['restored over another version', keptDraft(alone, aside.text, aside.baseHash), aside],
    [
      'restored and typed on',
      keptDraft(alone, more, aside.baseHash),
      { text: more, baseHash: aside.baseHash },
    ],
  ] as const)
    assert.deepEqual(kept, expected, what);
});

test('Only a draft whose words the file holds is let go, wherever it waits', () => {
  const list = keptDraft(note, 'typing');
  assert.deepEqual(unsavedDraft(list, 'another text'), list);
  assert.deepEqual(unsavedDraft(list, 'typing'), aside);
  assert.deepEqual(unsavedDraft(list, aside.text), { text: 'typing', baseHash: 'second' });
  assert.equal(unsavedDraft(aside, aside.text), undefined);
  assert.equal(unsavedDraft(undefined, aside.text), undefined);
});

test('Two lists of drafts are the same when each draft is', () => {
  const list = keptDraft(note, 'typing');
  assert.equal(sameDraft(list, keptDraft({ ...note, draft: { ...aside } }, 'typing')), true);
  assert.equal(sameDraft(list, unsavedDraft(list, aside.text)), false);
  assert.equal(sameDraft(aside, { ...aside, baseHash: 'second' }), false);
  assert.equal(sameDraft(undefined, undefined), true);
  assert.equal(sameDraft(aside, undefined), false);
  assert.deepEqual([undefined, aside, list].map(draftCount), [0, 1, 2]);
});

test('What another window keeps of the note stays under what this one keeps, and what it knew of goes', () => {
  const other: NoteDraft = { text: 'in another window', baseHash: 'first' };
  const typed: NoteDraft = { text: 'typ', baseHash: 'second' };
  const stored = { ...typed, earlier: { ...aside, earlier: other } };
  const typing = keptDraft(note, 'typing');
  assert.deepEqual(overOthers(typing, stored, [typed]), {
    ...typing,
    earlier: { ...aside, earlier: other },
  });
  assert.deepEqual(overOthers(undefined, stored, [{ ...typed, earlier: aside }]), other);
  assert.deepEqual(overOthers(undefined, stored, []), stored);
  assert.equal(overOthers(undefined, undefined, [typed]), undefined);
  // The same words on another version are another draft.
  assert.deepEqual(overOthers(aside, { ...aside, baseHash: 'second' }, []), {
    ...aside,
    earlier: { ...aside, baseHash: 'second' },
  });
  // One that another window settled no longer waits in this one.
  assert.deepEqual(stillStored({ ...other, earlier: aside }, stored), { ...other, earlier: aside });
  assert.deepEqual(stillStored({ ...other, earlier: aside }, other), other);
  assert.equal(stillStored(aside, undefined), undefined);
});

test('The host takes the drafts that wait beside a save or a draft, and one stored before they could', () => {
  const scopeId = '00000000-0000-4000-8000-000000000000';
  const document = { scopeId, path: 'note.md', text: 'typing', hash: 'a'.repeat(64) };
  const waiting = keptDraft(note, 'typing');
  for (const method of ['save', 'draft'] as const) {
    assert.deepEqual(hostArguments[method].parse([document, waiting])[1], waiting);
    for (const args of [[document], [document, undefined]])
      assert.equal(hostArguments[method].parse(args)[1], undefined);
    assert.equal(
      hostArguments[method].safeParse([document, { ...aside, earlier: { text: 1 } }]).success,
      false,
    );
    assert.deepEqual(hostArguments[method].parse([document, undefined, [aside]])[2], [aside]);
  }
  assert.deepEqual(noteDraft.parse({ text: 'older irori', baseHash: 'first' }), {
    text: 'older irori',
    baseHash: 'first',
  });
});
