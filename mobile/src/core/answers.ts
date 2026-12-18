import type { AgentAnswers, Question } from './shared';

/** What the person has chosen and written for one question of a request. */
export interface QuestionDraft {
  /** Labels of the options chosen. */
  chosen: string[];
  /** The "other" choice beside the options. */
  other: boolean;
  /** Their own words. */
  own: string;
}

export const emptyDraft = (): QuestionDraft => ({ chosen: [], other: false, own: '' });

/** Picks an option: a single-choice question keeps only it, a multiple one toggles it. */
export function choose(question: Question, draft: QuestionDraft, label: string): QuestionDraft {
  if (question.multiple)
    return {
      ...draft,
      chosen: draft.chosen.includes(label)
        ? draft.chosen.filter((item) => item !== label)
        : [...draft.chosen, label],
    };
  return { ...draft, chosen: [label], other: false };
}

/** Picks "other": a single-choice question then answers with the person's own words. */
export function chooseOther(question: Question, draft: QuestionDraft): QuestionDraft {
  if (question.multiple) return { ...draft, other: !draft.other };
  return { ...draft, chosen: [], other: true };
}

/** Whether the question takes the person's own words as it stands. */
export function takesWords(question: Question, draft: QuestionDraft) {
  return !question.options?.length || draft.other;
}

/** The answers the agent receives, as the desktop's own form gives them. */
export function answersOf(questions: Question[], drafts: QuestionDraft[]): AgentAnswers {
  return Object.fromEntries(
    questions.map((question, index) => {
      const draft = drafts[index] ?? emptyDraft();
      const words = takesWords(question, draft) ? draft.own.trim() : '';
      if (question.multiple) {
        const lines = question.options?.length ? (words ? [words] : []) : words.split('\n');
        return [question.id, [...draft.chosen, ...lines].filter((value) => value.trim())];
      }
      return [question.id, words || draft.chosen[0] || ''];
    }),
  );
}
