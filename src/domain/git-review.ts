import { z } from 'zod';

/** One person's note on the exact side and line that was reviewed. */
export const diffReviewNote = z
  .object({
    id: z.uuid(),
    path: z.string().min(1).max(4096),
    side: z.enum(['before', 'after']),
    line: z.number().int().positive(),
    excerpt: z.string().max(2000),
    body: z
      .string()
      .max(4000)
      .refine((value) => value.trim().length > 0),
    version: z.string().min(1).max(256),
    staged: z.boolean(),
  })
  .strict();

export type DiffReviewNote = z.infer<typeof diffReviewNote>;

const reviewNotes = z.array(diffReviewNote).max(100);

/** Invalid saved data stays an error, so opening the review cannot erase it. */
export function readReviewNotes(text: string): DiffReviewNote[] {
  return text === '' ? [] : reviewNotes.parse(JSON.parse(text));
}
