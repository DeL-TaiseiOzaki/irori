import { findEmoji, loadEmoji, type Emoji, type EmojiGroup } from '../app/emoji';
import { currentLanguage, t } from '../domain/i18n';
import { suggestions, type Suggestion } from './suggest';

/**
 * `:` and two or more letters at a word's start: not in a time (`10:30`), an address
 * (`https:`) or after a word that a colon follows in Japanese (`注意:火事`). The full-width
 * one Japanese input writes opens it too.
 */
export const emojiTrigger = /(?<=^|[\s([{（「『【、。])[:：](\p{L}[\p{L}\p{N}_+-]{1,30})$/u;

/** The emoji a query names, those named so in the interface's language first. */
export function emojiRows(groups: EmojiGroup[], query: string) {
  const language = currentLanguage();
  const named = (emoji: Emoji) => (emoji[language].toLowerCase().includes(query) ? 0 : 1);
  return findEmoji(groups, query, 30)
    .sort((a, b) => named(a) - named(b))
    .map((emoji) => ({ key: emoji.char, name: emoji[language], icon: emoji.char }));
}

export const emojiSuggestions = () =>
  suggestions<Suggestion>({
    label: t('絵文字', 'Emoji'),
    trigger: emojiTrigger,
    items: (query) => loadEmoji().then((groups) => emojiRows(groups, query.toLowerCase())),
    // The character itself is written.
    choose: (item, view, { from, to }) =>
      view.dispatch(view.state.tr.insertText(item.key, from, to)),
  });
