import { z } from 'zod';
import { agentAccessModes, agentIds, type AgentAccess, type AgentId } from './types';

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
  };
  workspace: { id: string; name: string };
  vaults: ExternalVault[];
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
