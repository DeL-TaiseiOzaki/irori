import { z } from 'zod';
import {
  agentAccessModes,
  agentIds,
  type AgentAccess,
  type AgentId,
  type Entry,
  type Layer,
} from './types';
import type { NamedLayer } from './layers';
import type { KnowledgeSearch } from './search';
import { searchQuery } from './search';

export const externalFileAccessModes = ['none', 'read', 'read-write'] as const;

export const externalConnectionInput = z
  .object({
    name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),
    label: z.string().trim().min(1).max(120),
    workspaceId: z.uuid(),
    scopeIds: z
      .array(z.uuid())
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length),
    agent: z.enum(agentIds),
    access: z.enum(agentAccessModes),
    allowJobs: z.boolean(),
    fileAccess: z.enum(externalFileAccessModes).optional(),
  })
  .strict();
export type ExternalConnectionInput = z.infer<typeof externalConnectionInput>;

export interface ExternalConnection extends ExternalConnectionInput {
  id: string;
  createdAt: string;
  revokedAt?: string;
  connectionPath: string;
}

export interface ExternalVault {
  scopeId: string;
  name: string;
}

export interface ExternalInfo {
  connection: {
    id: string;
    label: string;
    workspaceId: string;
    agent: AgentId;
    access: AgentAccess;
    allowJobs: boolean;
    fileAccess: (typeof externalFileAccessModes)[number];
  };
  workspace: { id: string; name: string };
  vaults: ExternalVault[];
  capabilities?: string[];
}

export interface ExternalVaultDetails extends ExternalVault {
  layers: NamedLayer[];
  knowledgeRoot?: string;
  contentRoots: string[];
}

export const externalFileTextLimit = 128 * 1024;
export const externalFilePath = z
  .string()
  .max(2048)
  .refine(
    (value) =>
      !/[\u0000-\u001f\u007f\\:*?"<>|]/.test(value) &&
      (value === '' ||
        value
          .split('/')
          .every(
            (part) =>
              part && !part.startsWith('.') && part !== 'node_modules' && !/[. ]$/.test(part),
          )),
  );
const fileTarget = { scopeId: z.uuid(), path: externalFilePath.refine((value) => value !== '') };
export const externalFileListInput = z
  .object({
    scopeId: z.uuid(),
    path: externalFilePath.default(''),
    limit: z.number().int().min(1).max(200).default(100),
    offset: z.number().int().min(0).max(4000).default(0),
  })
  .strict();
export const externalFileReadInput = z.object(fileTarget).strict();
export const externalFileSearchInput = z
  .object({
    scopeId: z.uuid(),
    query: searchQuery,
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();
export const externalFileWriteInput = z
  .object({
    ...fileTarget,
    text: z
      .string()
      .max(externalFileTextLimit)
      .refine((value) => !value.includes('\0')),
    expectedHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
  })
  .strict();
export type ExternalFileListInput = z.infer<typeof externalFileListInput>;
export type ExternalFileReadInput = z.infer<typeof externalFileReadInput>;
export type ExternalFileSearchInput = z.infer<typeof externalFileSearchInput>;
export type ExternalFileWriteInput = z.infer<typeof externalFileWriteInput>;
export interface ExternalFileListing {
  scopeId: string;
  path: string;
  entries: Entry[];
  nextOffset?: number;
}
export interface ExternalDocument {
  scopeId: string;
  path: string;
  text: string;
  hash: string;
  layer: Layer;
  readOnly: boolean;
  hasDraft: boolean;
}
export interface ExternalFileSearch extends KnowledgeSearch {
  layer: 'Knowledge_Base';
}

export const externalJobStates = [
  'accepted',
  'starting',
  'running',
  'awaiting_user',
  'cancel_requested',
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
] as const;
export type ExternalJobState = (typeof externalJobStates)[number];

export const externalJobInput = z
  .object({
    scopeId: z.uuid(),
    task: z
      .string()
      .trim()
      .min(1)
      .max(30000)
      .refine((value) => !value.includes('\0')),
    requestKey: z
      .string()
      .min(1)
      .max(160)
      .refine((value) => !/[\u0000-\u001f\u007f]/.test(value)),
  })
  .strict();
export type ExternalJobInput = z.infer<typeof externalJobInput>;

export interface ExternalJob extends ExternalJobInput {
  id: string;
  connectionId: string;
  connectionLabel: string;
  createdAt: string;
  updatedAt: string;
  state: ExternalJobState;
  conversationId?: string;
  runId?: string;
  result?: string;
  error?: string;
  attention?: 'permission' | 'question';
}

/** A private local credential, never returned by the renderer HostAPI or HTTP API. */
export interface ExternalDesktopConnectionFile {
  version: 2;
  kind: 'desktop';
  id: string;
  label: string;
  address: string;
  token: string;
  createdAt: string;
  active: boolean;
}
