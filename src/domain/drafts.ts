import { z } from 'zod';
import { agentIds, type AgentId } from './types';
import { t } from './i18n';
import { relativePath } from './knowledge';

export const draftKey = z.discriminatedUnion('kind', [
  z
    .object({
      scopeId: z.uuid(),
      kind: z.literal('composer'),
      agent: z.enum(agentIds),
      /** A column after the first in the agent dock keeps a draft of its own. */
      column: z.number().int().min(2).max(64).optional(),
      /** irori mode's composer, which begins a new conversation (ADR 106). */
      fresh: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({
      scopeId: z.uuid(),
      kind: z.literal('irori-composer'),
      workspace: z.uuid(),
      column: z.string().min(1).max(64).optional(),
    })
    .strict(),
  // The home's box, whose words begin a conversation in any workspace (ADR 113).
  z.object({ scopeId: z.uuid(), kind: z.literal('home') }).strict(),
  // What is typed in one owner's Schema forms and not yet in its files (ADR 107).
  z.object({ scopeId: z.uuid(), kind: z.literal('schema') }).strict(),
  z
    .object({
      scopeId: z.uuid(),
      kind: z.literal('git-commit'),
      /** A submodule's folder: its commits keep a message of their own (ADR 022). */
      repository: z.string().min(1).max(1024).refine(relativePath).optional(),
    })
    .strict(),
  z
    .object({
      scopeId: z.uuid(),
      kind: z.literal('git-resolution'),
      path: z.string().min(1).max(4096).refine(relativePath),
    })
    .strict(),
  z
    .object({
      scopeId: z.uuid(),
      kind: z.literal('git-review'),
      repository: z.string().min(1).max(1024).refine(relativePath).optional(),
    })
    .strict(),
]);
export type DraftKey =
  | { scopeId: string; kind: 'composer'; agent: AgentId; column?: number; fresh?: true }
  | { scopeId: string; kind: 'irori-composer'; workspace: string; column?: string }
  | { scopeId: string; kind: 'home' }
  | { scopeId: string; kind: 'schema' }
  | { scopeId: string; kind: 'git-commit'; repository?: string }
  | { scopeId: string; kind: 'git-review'; repository?: string }
  | { scopeId: string; kind: 'git-resolution'; path: string };
/** A vault agent column's composer draft: the first column's keeps the key it had before columns. */
export const composerDraft = (scopeId: string, agent: AgentId, column = 1): DraftKey => ({
  scopeId,
  kind: 'composer',
  agent,
  ...(column > 1 ? { column } : {}),
});
/** irori mode's composer draft for a vault: its words begin a new conversation (ADR 106). */
export const newConversationDraft = (scopeId: string, agent: AgentId): DraftKey => ({
  scopeId,
  kind: 'composer',
  agent,
  fresh: true,
});
/**
 * An irori agent column's composer draft: its workspace's, whichever CLI the column runs. The
 * first columns of irori mode and of a vault's dock show one conversation, and one draft: no
 * `column` names either.
 */
export const iroriDraft = (scopeId: string, workspace: string, column?: string): DraftKey => ({
  scopeId,
  kind: 'irori-composer',
  workspace,
  ...(column ? { column } : {}),
});
/** The draft of the home's box: one for the device, kept under the irori agent's id. */
export const homeDraft = (scopeId: string): DraftKey => ({ scopeId, kind: 'home' });
/** Whether two keys name one draft, whatever order their fields were written in. */
export function sameDraft(a: DraftKey, b: DraftKey) {
  const fields = (key: DraftKey) => [
    key.scopeId,
    key.kind,
    key.kind === 'composer' ? key.agent : '',
    key.kind === 'composer' && !!key.fresh,
    key.kind === 'composer' || key.kind === 'irori-composer' ? (key.column ?? 1) : '',
    key.kind === 'irori-composer' ? key.workspace : '',
    key.kind === 'git-commit' || key.kind === 'git-review' ? (key.repository ?? '') : '',
    key.kind === 'git-resolution' ? key.path : '',
  ];
  const [left, right] = [fields(a), fields(b)];
  return left.every((value, index) => value === right[index]);
}
/** A failure's words: the host bridge carries `String(error)`, which already begins "Error: ". */
const reason = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/^(?:Error: )+/, '');
export const draftValue = z
  .object({
    text: z
      .string()
      .max(2 * 1024 * 1024)
      .nullable(),
    baseVersion: z.string().min(1).max(256).optional(),
  })
  .strict();
export type DraftValue = z.infer<typeof draftValue>;
export const draftRevision = z.uuid().nullable();
export interface DraftRecord extends DraftValue {
  revision: string;
  updatedAt: string;
}
export interface DraftBackend {
  draftRead(key: DraftKey): Promise<DraftRecord | null>;
  draftWrite(
    key: DraftKey,
    value: DraftValue,
    expectedRevision: string | null,
  ): Promise<DraftRecord>;
}
export interface DraftState {
  text: string;
  record: DraftRecord | null;
  ready: boolean;
  pending: boolean;
  error: string;
}

/** One immutable target per controller: delayed reads/writes cannot migrate to another draft. */
export class DraftController {
  private state: DraftState = { text: '', record: null, ready: false, pending: true, error: '' };
  private listeners = new Set<() => void>();
  private desired: DraftValue = { text: '' };
  private edits = 0;
  private persisted = 0;
  private reading?: Promise<void>;
  private writing?: Promise<void>;
  constructor(
    readonly key: DraftKey,
    private backend: DraftBackend,
  ) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(values: Partial<DraftState>) {
    this.state = { ...this.state, ...values };
    for (const listener of this.listeners) listener();
  }
  load = async () => {
    if (this.state.ready) return;
    if (this.reading) return this.reading;
    this.reading = (async () => {
      try {
        const record = await this.backend.draftRead(this.key);
        if (this.edits === this.persisted)
          this.desired = record
            ? { text: record.text, baseVersion: record.baseVersion }
            : { text: '' };
        this.update({
          record,
          text: this.desired.text ?? '',
          ready: true,
          pending: this.edits > this.persisted,
          error: '',
        });
      } catch (error) {
        this.update({
          pending: false,
          error: t(
            `下書きを読み込めませんでした: ${reason(error)}`,
            `Could not load the draft: ${reason(error)}`,
          ),
        });
      }
    })().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  };
  setText = (text: string, baseVersion?: string) => {
    this.desired = { text, ...(baseVersion ? { baseVersion } : {}) };
    this.edits++;
    this.update({ text, pending: !this.state.error });
    void this.flush();
  };
  flush = async (): Promise<boolean> => {
    await this.load();
    if (!this.state.ready || this.state.error) return false;
    if (!this.writing) {
      this.writing = (async () => {
        while (this.persisted < this.edits && !this.state.error) {
          const edit = this.edits;
          const value = this.desired;
          try {
            const record = await this.backend.draftWrite(
              this.key,
              value,
              this.state.record?.revision ?? null,
            );
            this.persisted = edit;
            this.update({ record, pending: this.persisted < this.edits });
          } catch (error) {
            this.update({
              pending: false,
              error: t(
                `下書きを保存できませんでした: ${reason(error)}`,
                `Could not save the draft: ${reason(error)}`,
              ),
            });
          }
        }
      })().finally(() => {
        this.writing = undefined;
      });
    }
    await this.writing;
    return !this.state.error && this.persisted === this.edits;
  };
  /** Acknowledgement of an older send/resolve must never erase later typing. */
  clear = async (expectedRevision = this.state.record?.revision): Promise<boolean> => {
    if (!this.state.ready || this.state.error) return false;
    if (this.state.record?.revision !== expectedRevision || this.edits !== this.persisted)
      return true;
    this.desired = { text: null };
    this.edits++;
    this.update({ text: '', pending: true });
    return this.flush();
  };
  /**
   * Another window, or another controller of this one, saved this draft as `revision`
   * (#877). With nothing unsaved here, it shows what was saved, so that the next write
   * goes on from it. Typing here not yet saved stays: its write is refused and says so.
   */
  changed = async (revision: string) => {
    if (!this.state.ready || this.state.record?.revision === revision) return;
    if (this.writing || this.reading || this.edits !== this.persisted) return;
    const edits = this.edits;
    let record: DraftRecord | null;
    try {
      record = await this.backend.draftRead(this.key);
    } catch {
      return; // The next write finds out.
    }
    if (this.writing || this.edits !== edits || !this.state.ready) return;
    if ((record?.revision ?? null) === (this.state.record?.revision ?? null)) return;
    this.desired = record ? { text: record.text, baseVersion: record.baseVersion } : { text: '' };
    this.update({ record, text: this.desired.text ?? '', pending: false, error: '' });
  };
  /** Explicit retry may recover a failed disk write or rebase a local draft after a CAS refusal. */
  retry = async (): Promise<boolean> => {
    if (this.writing) await this.writing;
    this.update({ ready: false, pending: true, error: '' });
    await this.load();
    return this.flush();
  };
}
