import type { PageReader, ReadablePage } from '../domain/web-pages';
import { pageList, pageRefused } from '../../prompts';

/** The web pages shown in irori's windows, to the agents the person lets read them (ADR 101). */
export interface AgentPages {
  /** The pages this agent may read now. */
  list(reader: PageReader): Promise<ReadablePage[]>;
  /** A page's text as words for the agent; a page it may not read is refused. */
  read(reader: PageReader, id: number): Promise<string>;
}

/** Answers `irori page [<id>]` for a run; without a reader the run may read no page. */
export async function answerPage(
  argv: string[],
  pages: AgentPages,
  reader: PageReader | undefined,
): Promise<string> {
  const [, id, ...rest] = argv;
  if (rest.length || (id !== undefined && !/^[1-9]\d{0,9}$/.test(id)))
    throw Error(pageRefused.usage);
  if (!reader) throw Error(pageRefused.notWithPerson);
  return id === undefined ? pageList(await pages.list(reader)) : pages.read(reader, Number(id));
}
