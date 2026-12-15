import path from 'node:path';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readdir, rm } from 'node:fs/promises';
import writeFileAtomic from 'write-file-atomic';
import { commandLaunchers, loopbackServer } from './command-bridge';
import { hookUnreachable, hookUnreadable } from '../../prompts';

/**
 * How the tool events of a CLI reach the Schema's hooks irori runs (ADR 058).
 * Codex and the Antigravity CLI run hooks of their own; irori gives each run
 * hooks that hand every event to a forwarder from its data directory, never the
 * folder, which asks irori over a loopback URL only that process knows and
 * prints what irori answers in the CLI's shape: stop the call with a reason the
 * model reads, change its input, add to its result. A call irori cannot be asked
 * about does not run: a hook may be a guard, and a guard that cannot be asked
 * must not be passed.
 */

/** What a CLI's hook asks about one event. */
export interface BridgeEvent {
  event: 'PreToolUse' | 'PostToolUse' | 'PreCompact' | 'SubagentStart' | 'SubagentStop';
  /** The CLI's own tool name and input. */
  tool?: string;
  input?: unknown;
  /** The call's id, when the CLI gives one. */
  call?: string;
  /** PostToolUse: the tool's result as the CLI holds it. */
  output?: unknown;
  /** PreCompact: `manual` or `auto`, and the compaction's own instructions. */
  trigger?: string;
  instructions?: string;
}

/**
 * The longest event a CLI's script or hook hands irori, in characters: a tool's
 * whole input and output, as Claude Code gives its hooks. A longer one is cut
 * and cannot be read; a PreToolUse event irori cannot read stops its call.
 */
const bridgeBodyLimit = 64_000_000;

/** irori's answer: stop with a reason, a new input, words to add to the result, or a result instead. */
export interface BridgeAnswer {
  block?: string;
  input?: Record<string, unknown>;
  feedback?: string;
  output?: string;
}

/** The forwarder answers for itself this long after it started, before `forwardTimeout`. */
export const forwardDeadline = 3540;

// Codex and the Antigravity CLI run hooks of their own, configured in files.
// irori gives each run hooks that hand every event to this forwarder, which
// passes it to irori and prints irori's answer in that CLI's shape. irori out of
// reach stops a tool call.
const forwarder = `'use strict';
const http = require('node:http');
const [cli, event, address] = process.argv.slice(2);
const stopped = ${JSON.stringify(hookUnreachable)};
const closed = event !== 'PreToolUse'
  ? '{}'
  : cli === 'codex'
    ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: stopped } })
    : JSON.stringify({ decision: 'deny', reason: stopped });
let answered = false;
const answer = (text) => {
  if (answered) return;
  answered = true;
  process.stdout.write(text, () => process.exit(0));
};
// Answer before the CLI gives up on this hook, which would let a call through.
// IRORI_HOOK_FORWARD_DEADLINE_MS can only make that sooner.
const sooner = Number(process.env.IRORI_HOOK_FORWARD_DEADLINE_MS);
setTimeout(
  () => answer(closed),
  Math.min(${forwardDeadline * 1000}, sooner > 0 ? sooner : Infinity),
).unref();
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  const body = JSON.stringify({ event, payload: input });
  const request = http.request(
    address,
    { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
    (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (text += chunk));
      response.on('end', () => answer(response.statusCode === 200 && text ? text : closed));
    },
  );
  request.on('error', () => answer(closed));
  request.end(body);
});
`;

/**
 * How long a CLI gives irori's forwarding hook for a tool event (seconds), and
 * how long the forwarder waits for irori before it stops the call itself: a CLI
 * whose hook timed out would let the call run (ADR 058).
 */
export const forwardTimeout = 3600;

/** Writes the forwarder and its launcher once; returns the launcher as a quoted shell word. */
async function forwarderCommand(dataDir: string, runtime: string) {
  const tools = path.join(dataDir, 'agents', 'schema-hooks-forward');
  await mkdir(tools, { recursive: true, mode: 0o700 });
  const script = path.join(tools, 'forward.cjs');
  // Replaced whole: another run's CLI may be starting from them at this moment.
  await writeFileAtomic(script, forwarder, { mode: 0o600 });
  const launchers = commandLaunchers('hands a CLI hook event to irori.', runtime, script);
  const windows = process.platform === 'win32';
  const launcher = path.join(tools, windows ? 'forward.cmd' : 'forward');
  await writeFileAtomic(launcher, windows ? launchers.windows : launchers.posix, { mode: 0o700 });
  if (!windows) await chmod(launcher, 0o700);
  return windows ? `"${launcher}"` : `'${launcher.replaceAll("'", `'\\''`)}'`;
}

/** Codex's names for the events irori hands it, as its hook trust keys spell them. */
const codexLabels: Record<string, string> = {
  UserPromptSubmit: 'user_prompt_submit',
  PreToolUse: 'pre_tool_use',
  PostToolUse: 'post_tool_use',
  PreCompact: 'pre_compact',
  SubagentStart: 'subagent_start',
  SubagentStop: 'subagent_stop',
};

/** JSON with every object's keys sorted, as Codex fingerprints a hook. */
function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${sortedJson((value as Record<string, unknown>)[key])}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

/**
 * The trust Codex keeps for one hook given through a run's configuration: the
 * key it files the hook under and the hash of the hook as it normalizes it
 * (codex-rs hooks/src/engine/discovery.rs, `hook_hash`; 0.160 to 0.167). irori
 * checks with `hooks/list` that Codex took them as trusted before a turn starts.
 */
export function codexHookTrust(
  event: string,
  handler: { type: 'command'; command: string; timeout: number },
  platform: NodeJS.Platform = process.platform,
  matcher?: string,
) {
  const label = codexLabels[event];
  const source =
    platform === 'win32' ? 'C:\\<session-flags>\\config.toml' : '/<session-flags>/config.toml';
  const identity = {
    event_name: label,
    ...(matcher !== undefined && { matcher }),
    hooks: [{ ...handler, async: false }],
  };
  return {
    key: `${source}:${label}:0:0`,
    hash: `sha256:${createHash('sha256').update(sortedJson(identity)).digest('hex')}`,
  };
}

/**
 * Codex's configuration for one run: a hook per event that hands it to irori,
 * each marked trusted by its own hash, so Codex runs them without passing over
 * the trust it keeps for every other hook. `trust` replaces the computed trust
 * with what Codex reported (`hooks/list`), when it computes it otherwise.
 */
export function codexHookConfig(
  launcher: string,
  url: string,
  events: string[],
  trust?: Map<string, { key: string; hash: string }>,
) {
  const hooks: Record<string, unknown> = {};
  const state: Record<string, { trusted_hash: string }> = {};
  for (const event of events) {
    const handler = {
      type: 'command' as const,
      command: `${launcher} codex ${event} ${url}`,
      timeout: event === 'UserPromptSubmit' ? 60 : forwardTimeout,
    };
    hooks[event] = [{ hooks: [handler] }];
    const known = trust?.get(event) ?? codexHookTrust(event, handler);
    state[known.key] = { trusted_hash: known.hash };
  }
  return { hooks: { ...hooks, state } };
}

const isRecord = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** irori's side of the events a CLI's own hooks hand it (Codex, the Antigravity CLI). */
export class ForwardedHooks {
  /** The CLI has handed irori an event in this run: its hooks are loaded. */
  heard = false;
  private pending: string[] = [];
  constructor(
    private cli: 'codex' | 'antigravity',
    private answer: (event: BridgeEvent) => Promise<BridgeAnswer>,
  ) {}
  async handle(event: string, payload: string): Promise<Record<string, unknown>> {
    this.heard = true;
    let data: Record<string, any> = {};
    try {
      const parsed: unknown = payload.trim() ? JSON.parse(payload) : {};
      if (isRecord(parsed)) data = parsed;
    } catch {
      // An event irori cannot read changes nothing but a tool call, which it stops.
      return event === 'PreToolUse' ? this.deny(hookUnreadable) : {};
    }
    return this.cli === 'codex' ? this.codex(event, data) : this.antigravity(event, data);
  }
  private deny(reason: string) {
    return this.cli === 'codex'
      ? {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: reason,
          },
        }
      : { decision: 'deny', reason };
  }
  private async codex(event: string, data: Record<string, any>) {
    const call = typeof data.tool_use_id === 'string' ? data.tool_use_id : undefined;
    if (event === 'PreToolUse') {
      const reply = await this.answer({
        event,
        tool: data.tool_name,
        input: data.tool_input,
        call,
      });
      if (reply.block) return this.deny(reply.block);
      return reply.input
        ? {
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'allow',
              updatedInput: reply.input,
            },
          }
        : {};
    }
    if (event === 'PostToolUse') {
      const reply = await this.answer({
        event,
        tool: data.tool_name,
        input: data.tool_input,
        call,
        output: data.tool_response,
      });
      return reply.feedback
        ? {
            hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: reply.feedback },
          }
        : {};
    }
    if (event === 'PreCompact') {
      await this.answer({ event, trigger: data.trigger, instructions: data.custom_instructions });
      return {};
    }
    if (event === 'SubagentStop') {
      const reply = await this.answer({ event, input: data });
      return reply.block ? { decision: 'block', reason: reply.block } : {};
    }
    if (event === 'SubagentStart') {
      const reply = await this.answer({ event, input: data });
      return reply.feedback
        ? {
            hookSpecificOutput: {
              hookEventName: 'SubagentStart',
              additionalContext: reply.feedback,
            },
          }
        : {};
    }
    return {};
  }
  private async antigravity(event: string, data: Record<string, any>) {
    const call = isRecord(data.toolCall) ? data.toolCall : {};
    const id = data.stepIdx === undefined ? undefined : String(data.stepIdx);
    if (event === 'PreToolUse') {
      const reply = await this.answer({ event, tool: call.name, input: call.args, call: id });
      if (reply.block) return this.deny(reply.block);
      return { decision: 'allow', ...(reply.input && { overwrite: reply.input }) };
    }
    if (event === 'PostToolUse') {
      const reply = await this.answer({
        event,
        tool: call.name,
        input: call.args,
        call: id,
        output: { error: typeof data.error === 'string' ? data.error : '' },
      });
      // The CLI takes nothing back after a tool; the words go before the next model call.
      if (reply.feedback) this.pending.push(reply.feedback);
      return {};
    }
    // As a system message, the form the CLI documents; it stays in the conversation.
    if (event === 'PreInvocation') {
      const words = this.pending.splice(0);
      return words.length
        ? { injectSteps: words.map((text) => ({ systemMessage: { systemMessage: text } })) }
        : {};
    }
    return {};
  }
}

/**
 * Serves the events one run's CLI hooks hand irori. `launcher` is the forwarder
 * the CLI's hooks run; the CLI is given hooks that name it with `url`.
 */
export async function forwardedHookBridge(
  dataDir: string,
  cli: 'codex' | 'antigravity',
  answer: (event: BridgeEvent) => Promise<BridgeAnswer>,
  runtime = process.execPath,
) {
  const state = new ForwardedHooks(cli, answer);
  const launcher = await forwarderCommand(dataDir, runtime);
  const server = await loopbackServer(bridgeBodyLimit, async (body, response, found) => {
    let reply: Record<string, unknown> = {};
    let status = 200;
    try {
      if (!found) throw Error('Not found');
      const { event, payload } = JSON.parse(body) as { event?: unknown; payload?: unknown };
      reply = await state.handle(String(event), typeof payload === 'string' ? payload : '');
    } catch {
      status = 404;
    }
    if (!response.destroyed) {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(reply));
    }
  });
  return { state, launcher, url: server.url, close: server.close };
}

/** Keep the path across runs of one conversation, never the bridge it points to. */
export const antigravityHookFolder = (dataDir: string, conversationId: string) =>
  path.join(dataDir, 'agy-hooks', conversationId);

/**
 * The Antigravity CLI reads hooks from a workspace folder's `.agents/hooks.json`.
 * irori writes the current run's hooks in the conversation's folder in its data
 * directory, given with `--add-dir` (the CLI reads `.agents/` in every workspace
 * folder, https://antigravity.google/docs/customization-discovery), whose hooks
 * hand each event to the forwarder. The file maps a name to its events
 * (https://antigravity.google/docs/hooks): `PreToolUse` and `PostToolUse` take
 * `{ matcher, hooks }` entries, and `SessionStart` and `PreInvocation` a list of
 * handlers directly; an entry of another shape is ignored, and with it the
 * PreInvocation that tells irori, before the first model call, that its hooks
 * were loaded.
 */
export async function writeAntigravityHooks(folder: string, launcher: string, url: string) {
  await rm(folder, { recursive: true, force: true });
  await mkdir(path.join(folder, '.agents'), { recursive: true, mode: 0o700 });
  const handler = (event: string, timeout: number) => ({
    type: 'command',
    command: `${launcher} antigravity ${event} ${url}`,
    timeout,
  });
  const tool = (event: string) => [{ matcher: '.*', hooks: [handler(event, forwardTimeout)] }];
  await writeFileAtomic(
    path.join(folder, '.agents', 'hooks.json'),
    JSON.stringify(
      {
        'irori-schema-hooks': {
          SessionStart: [handler('SessionStart', 60)],
          PreInvocation: [handler('PreInvocation', 60)],
          PreToolUse: tool('PreToolUse'),
          PostToolUse: tool('PostToolUse'),
        },
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
}

/** Remove folders left by a crash, keeping those of live conversations. */
export async function pruneAntigravityHookFolders(
  dataDir: string,
  live: (conversationId: string) => boolean,
) {
  const root = path.join(dataDir, 'agy-hooks');
  for (const name of await readdir(root).catch(() => [] as string[]))
    if (!live(name)) await rm(path.join(root, name), { recursive: true, force: true });
}
