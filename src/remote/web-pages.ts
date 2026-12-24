import { z } from 'zod';
import type { AgentPages } from '../agents/web-pages';
import { readablePage } from '../domain/web-pages';
import { pageRefused } from '../../prompts';

/**
 * Web pages for a vault's agent on an SSH host (ADR 101). They are open on the person's
 * device, so the vault host asks there, both ways in the forms below.
 */
const pagesQuestion = z.discriminatedUnion('question', [
  z.object({ question: z.literal('webPages'), params: z.object({ scopeId: z.uuid() }) }),
  z.object({
    question: z.literal('readWebPage'),
    params: z.object({ scopeId: z.uuid(), id: z.number().int().positive() }),
  }),
]);
export type PagesQuestion = z.infer<typeof pagesQuestion>;
const listed = z.array(readablePage);
const printed = z.union([z.object({ text: z.string() }), z.object({ error: z.string() })]);

/** How long the device may take to say which pages there are: a run waits for it to start. */
const listWait = 3000;
/** Longer than a page may take to answer irori on the device. */
const readWait = 15_000;

/** On the vault host: the device's pages. `ask` gives nothing when no device answers in time. */
export function devicePages(
  ask: (question: PagesQuestion, within: number) => Promise<unknown>,
): AgentPages {
  return {
    list: async ({ scopeId }) => {
      const pages = listed.safeParse(
        await ask({ question: 'webPages', params: { scopeId } }, listWait),
      );
      if (!pages.success) throw Error(pageRefused.noWindow);
      return pages.data;
    },
    read: async ({ scopeId }, id) => {
      const page = printed.safeParse(
        await ask({ question: 'readWebPage', params: { scopeId, id } }, readWait),
      );
      if (!page.success) throw Error(pageRefused.noWindow);
      if ('error' in page.data) throw Error(page.data.error);
      return page.data.text;
    },
  };
}

/**
 * On the person's device: the answer to a vault host, or nothing when it asks something
 * else. `theirs` says whether a vault is on that host: it hears of no other vault's pages.
 */
export async function answerPagesQuestion(
  asked: { question: string; params: unknown },
  pages: AgentPages,
  theirs: (scopeId: string) => boolean,
): Promise<unknown> {
  const known = pagesQuestion.safeParse(asked);
  if (!known.success) return undefined;
  const { question, params } = known.data;
  const reader = { scopeId: params.scopeId };
  if (question === 'webPages') return theirs(params.scopeId) ? pages.list(reader) : [];
  if (!theirs(params.scopeId)) return { error: pageRefused.notAllowed };
  return pages.read(reader, params.id).then(
    (text) => ({ text }),
    (error) => ({ error: error instanceof Error ? error.message : String(error) }),
  );
}
