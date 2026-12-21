import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elapsedLabel, pendingLabel, tileInitial } from '../mobile/src/core/list-labels';
import { currentLanguage, setLanguage, t } from '../src/domain/i18n';
import { aiStateWords, sinceWords } from '../src/app/display';

test('Phone lists use desktop times and pending counts in both languages', (context) => {
  const original = currentLanguage();
  context.after(() => setLanguage(original));
  const now = Date.UTC(2026, 0, 2);
  for (const language of ['en', 'ja'] as const) {
    setLanguage(language);
    assert.equal(pendingLabel(0, t), '');
    assert.equal(pendingLabel(2, t), aiStateWords('queued', 2));
    for (const seconds of [-1, 0, 59, 60, 3599, 3600, 86399, 86400, 172800]) {
      const at = now - seconds * 1000;
      assert.equal(elapsedLabel(new Date(at).toISOString(), t, now), sinceWords(at, now));
    }
    assert.equal(elapsedLabel('broken', t, now), '—');
  }
});

test('Phone vault initials keep emoji and combining marks together', () => {
  for (const initial of ['📚', '👩‍💻', 'e\u0301', 'A'])
    assert.equal(tileInitial(initial + ' vault'), initial);
  assert.equal(tileInitial(''), '');
});
