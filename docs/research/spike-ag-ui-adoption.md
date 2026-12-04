# Spike Report: AG-UI as irori's agent protocol

Date: 2026-12-04. Status: research complete; no application code changed. The
owner asked whether irori should use [AG-UI](https://github.com/ag-ui-protocol/ag-ui).
It follows the 2026-09-13 ACP trial ([reuse completion](../REUSE-COMPLETION-2026-09-13.md))
and [ADR 001](../decisions/001-initial-host.md), which keeps each CLI on its native interface.

## Question

Should irori adopt AG-UI (Agent–User Interaction Protocol), and if so, where?
AG-UI could sit in three places:

1. **Between irori and the CLIs it runs**, replacing the native adapters for
   Codex, Claude Code, OpenCode, Pi, Hermes Agent and the Antigravity CLI.
2. **Inside irori**, replacing `AgentEvent` (`src/domain/types.ts`): the events the agent
   service sends to the windows, forwards from SSH hosts and saves as conversation records.
3. **At irori's edge**: irori serving AG-UI to other apps, or reaching agents
   that speak it.

Success criteria:

1. It removes or simplifies adapter code for at least one of the six CLIs.
2. It expresses what irori's runs do today without loss: a permission or a
   question answered while the CLI waits inside its turn, Send now
   ([ADR 056](../decisions/056-send-now.md)), hand-offs to sub-agents, and a
   request resolved in another window.
3. It keeps the existing constraints: installed, unmodified native CLIs on the
   person's own accounts, and no added model API or hosted service
   ([ADR 001](../decisions/001-initial-host.md), [HARNESSES](../HARNESSES.md)).
4. A gain the person can see justifies its cost: dependencies, migrating saved
   conversations and version pins.

## Verdict

**NO-GO** for all three placements at present.

- **No CLI irori runs speaks AG-UI.** Its integrations are agent frameworks
  (LangGraph, CrewAI, Google ADK, Mastra, Pydantic AI and others) served to web
  frontends, mostly CopilotKit. The two integrations whose names overlap with
  irori's CLIs wrap SDKs, not the CLIs (below). Every native adapter would
  stay, with a translation to AG-UI added on top.
- **The decisive mismatch is the run model.** The AG-UI 1.0 specification
  states: "The protocol has no mid-run channel from the consumer, so the run
  does not wait: it ends." An approval or a question ends the run, and the next
  run carries the answer. irori's CLIs wait *inside* the turn for the answer,
  and Send now writes into the running turn. The reference verifier rejects the
  faithful mapping (probe B1). The mappings it accepts either invent run
  boundaries that the CLI does not have (B2) or move approvals into private
  `CUSTOM` events that no other AG-UI client understands (B3).
- **Placement 2 brings no interoperability.** Nothing in irori's windows
  consumes AG-UI, so swapping `AgentEvent` would migrate saved conversations
  and touch 16 source files without enabling anything new.
- **Placement 3 would be a new product capability.** No decision asks for it today.

Uncertainty: no real CLI turn was translated, CopilotKit's interface was not
evaluated, and the B2 shape was checked only against the stream verifier, not
end to end through `HttpAgent`. The verdict rests on the specification, the
reference verifier, the integrations' source and irori's source.

## What AG-UI is, as of 2026-12-04

Read at [ag-ui-protocol/ag-ui@71838b3](https://github.com/ag-ui-protocol/ag-ui/tree/71838b3bcfb046288aac8073f59cd76c69129e74)
(2026-12-03) and the npm registry.

- **An event stream from agent to app.** A run is one request: `RunAgentInput`
  (`threadId`, `runId`, `messages`, `tools`, `context`, `state`, `resume`) goes
  in, and typed events come back over SSE or protobuf. The 1.0 JSON Schema names
  31 event types: text messages, tool calls, state snapshots and JSON Patch
  deltas, message snapshots, activity, reasoning, steps, sub-agents, run
  lifecycle, `CUSTOM` and `RAW`.
- **1.0 is frozen.** The specification is backed by a JSON Schema.
  `@ag-ui/core` and `@ag-ui/client` 1.0.5 were published on 2026-11-17 under
  the MIT license.
- **Its place among protocols, by its own account.** MCP connects agents to
  tools, A2A connects agents to agents, and AG-UI connects agents to users. Its
  clients are CopilotKit (React, Angular, Vue, React Native), a Slack and Teams
  channel SDK, and a terminal client.
- **ACP is the protocol on the CLI side.** ACP (Agent Client Protocol) connects
  editors to coding agents. OpenCode speaks it natively, and adapters exist for
  Codex and Claude Code. The AG-UI repository at that commit does not mention
  ACP, Codex or OpenCode.

## Success Criteria Evaluation

| Criterion | Evidence | Assessment |
| --- | --- | --- |
| 1. Removes adapter code | No CLI speaks AG-UI. [`@ag-ui/claude-agent-sdk`](https://github.com/ag-ui-protocol/ag-ui/blob/71838b3bcfb046288aac8073f59cd76c69129e74/integrations/claude-agent-sdk/typescript/README.md) 0.0.9 wraps the Agent SDK as an AG-UI *server* for a web app. It peer-pins `@anthropic-ai/claude-agent-sdk` to exactly `0.3.306` (irori pins `0.3.284`), and its restart recovery is marked unreleased. [`@ag-ui/antigravity`](https://github.com/ag-ui-protocol/ag-ui/blob/71838b3bcfb046288aac8073f59cd76c69129e74/integrations/antigravity/typescript/README.md) 0.0.1 is a client for agents built on the Antigravity *Python SDK*, not the `agy` CLI. | Unmet |
| 2. Expresses today's runs | The 1.0 [interrupt pattern](https://github.com/ag-ui-protocol/ag-ui/blob/71838b3bcfb046288aac8073f59cd76c69129e74/docs/spec/1.0/basic/patterns/interrupt-resume.mdx) and [frontend tools](https://github.com/ag-ui-protocol/ag-ui/blob/71838b3bcfb046288aac8073f59cd76c69129e74/docs/spec/1.0/events/tool-calls.mdx) both answer only across a run boundary. In irori the CLI waits inside its turn: Claude Code's `canUseTool` (`src/agents/service.ts:3569`), Codex's `item/*/requestApproval` and `item/tool/requestUserInput` (`service.ts:3188`) and Pi's extension dialogs (`src/agents/pi.ts:152`). Send now writes into the running turn (`turn/steer`, `service.ts:3171`; `priority: 'next'`, `service.ts:3617`). The probe rejects B1, and accepts B2 and B3 only through workarounds. | Unmet without workarounds |
| 3. Existing constraints | AG-UI needs no hosted service when used internally. The only Claude route, the adapter, would replace irori's pinned SDK and bring its own session store. | Placement 1 conflicts with pins; 2 and 3 are neutral |
| 4. Cost justified | `@ag-ui/core` and `@ag-ui/client` 1.0.5 install 14 packages and 27.7 MB on disk. That includes rxjs 7.8.1, `@ag-ui/proto` with `@bufbuild/protobuf` and `@protobuf-ts/protoc`, fast-json-patch and uuid, plus zod (8.2 MB), which irori already has. `AgentEvent` appears in 16 files under `src/` and is the saved conversation record ([ADR 017](../decisions/017-conversation-history.md)), so replacing it means migrating conversations. irori's windows do not use CopilotKit. | Unmet |

## Probe

The probe checks whether runs irori produces today can be written as conforming
AG-UI 1.0 streams. Each scenario maps one `AgentEvent` sequence to AG-UI events,
then checks it twice: against the core zod schemas (`EventSchemas` from
`@ag-ui/core/schemas`), and with the reference client's own stream verifier
(`verifyEvents` from `@ag-ui/client`,
[source](https://github.com/ag-ui-protocol/ag-ui/blob/71838b3bcfb046288aac8073f59cd76c69129e74/sdks/typescript/packages/client/src/verify/verify.ts)).
No model, CLI or network was involved. It ran on Node 22.23.5 with
`@ag-ui/core` and `@ag-ui/client` 1.0.5.

| Scenario | What irori does | Schema | Verifier |
| --- | --- | --- | --- |
| A | Ordinary turn: text, a tool call and its result, more text, done | Valid | Accepts |
| B1 | Permission answered while the same turn continues, mapped as the interrupt outcome | Valid | **Rejects**: "Cannot send event type 'TOOL_CALL_RESULT': The run has already finished with 'RUN_FINISHED'" |
| B2 | The same, with a new AG-UI run started after each answer | Valid | Accepts, but one native turn becomes several AG-UI runs, and the answer must travel as a new `RunAgentInput.resume` request |
| B3 | The same, with the permission carried as `CUSTOM` events | Valid | Accepts, but a generic AG-UI client shows no approval |
| C | Send now, echoed as a `user` text message during the run | Valid | Accepts the echo; delivering the words to the CLI stays outside AG-UI |
| D | Hand-off to a brain's sub-agent as `SUBAGENT_STARTED`/`SUBAGENT_FINISHED` | Valid | Accepts |

Measured: the six verdicts above. Inferred: that B2 would also hold through
`HttpAgent`, and that irori's requests resolved in another window (`resolved`)
and its attachment and truncation fields would ride in event `metadata`.

To reproduce, save the script in the appendix as `probe.mjs` in an empty folder, then run:

```sh
npm init -y && npm pkg set type=module
npm install @ag-ui/core@1.0.5 @ag-ui/client@1.0.5 rxjs@7.8.1 zod@4.6.7
node probe.mjs
```

## Risks

- **A later bridge.** If phones, Slack, Teams or web apps settle on AG-UI to
  talk to agents, irori will need a bridge then. The translation costs about
  the same later as now, because `AgentEvent` stays irori's own model either way.
- **AG-UI moves quickly.** 1.0 was frozen recently and a draft specification
  already exists. Re-read the run model and the integrations list before
  revisiting this decision.
- **Missing evidence.** No real CLI turn was translated, CopilotKit's interface
  and the Python and .NET SDKs were not evaluated, and B2 was not run end to
  end over HTTP.

## Recommendation

- Keep the native adapters and `AgentEvent`. Add no AG-UI dependency.
- For protocol reuse on the CLI side, the open question is still ACP, as
  recorded on 2026-09-13, not AG-UI.
- Revisit AG-UI only when a product decision asks for one of these:
  - **irori's agents used from outside irori** (a phone, Slack, Teams or the web).
    irori would serve AG-UI at its edge, translated from `AgentEvent`.
    Approvals take the B2 shape: the AG-UI run ends with an interrupt while the
    CLI keeps waiting, and a resume request answers it. Send now has no AG-UI
    form there.
  - **Agents hosted elsewhere working as a brain** (LangGraph, Google ADK,
    Amazon Bedrock AgentCore). irori would be the AG-UI client and would offer its vault
    operations as frontend tools. This departs from running local CLIs on the
    person's own accounts, so it is the owner's decision first.

## Sources

- [AG-UI repository](https://github.com/ag-ui-protocol/ag-ui) and [1.0 specification](https://docs.ag-ui.com/spec/1.0), read at commit `71838b3` (2026-12-03).
- npm registry, 2026-12-04: `@ag-ui/core` and `@ag-ui/client` 1.0.5,
  `@ag-ui/claude-agent-sdk` 0.0.9, `@ag-ui/antigravity` 0.0.1 and
  `@agentclientprotocol/sdk` 2.12.1.
- [Thoughtworks Technology Radar: AG-UI protocol](https://www.thoughtworks.com/en-au/radar/platforms/ag-ui-protocol) (Trial, April 2026).
- irori at `a982613` (0.3.23): `src/agents/service.ts`, `src/agents/pi.ts` and `src/domain/types.ts`.

## Appendix: probe script

```js
// Can irori's run shapes be expressed as conforming AG-UI 1.0 streams?
import { from, lastValueFrom, toArray } from 'rxjs';
import { verifyEvents } from '@ag-ui/client';
import { EventSchemas } from '@ag-ui/core/schemas';

const T = 'thread-1';
const run = (runId) => ({ type: 'RUN_STARTED', threadId: T, runId });
const done = (runId, outcome) => ({ type: 'RUN_FINISHED', threadId: T, runId, ...(outcome && { outcome }) });
const text = (id, delta, role = 'assistant') => [
  { type: 'TEXT_MESSAGE_START', messageId: id, role },
  { type: 'TEXT_MESSAGE_CONTENT', messageId: id, delta },
  { type: 'TEXT_MESSAGE_END', messageId: id },
];
const call = (id, name, args) => [
  { type: 'TOOL_CALL_START', toolCallId: id, toolCallName: name },
  { type: 'TOOL_CALL_ARGS', toolCallId: id, delta: JSON.stringify(args) },
  { type: 'TOOL_CALL_END', toolCallId: id },
];
const result = (id, content) => ({ type: 'TOOL_CALL_RESULT', messageId: `m-${id}`, toolCallId: id, content });
const interrupt = (id, toolCallId) => ({
  type: 'interrupt',
  interrupts: [{ id, reason: 'tool_approval', message: 'Allow Bash', toolCallId }],
});

const scenarios = {
  'A ordinary turn': [
    run('r1'), ...text('a1', 'Reading the note.'), ...call('c1', 'Read', { file_path: 'note.md' }),
    result('c1', '# note'), ...text('a2', 'Done.'), done('r1'),
  ],
  'B1 in-run permission, same run continues': [
    run('r1'), ...call('c1', 'Bash', { command: 'npm test' }), done('r1', interrupt('p1', 'c1')),
    result('c1', 'ok'), ...text('a1', 'Tests pass.'), done('r1'),
  ],
  'B2 in-run permission, run split per answer': [
    run('r1'), ...call('c1', 'Bash', { command: 'npm test' }), done('r1', interrupt('p1', 'c1')),
    run('r2'), result('c1', 'ok'), ...text('a1', 'Tests pass.'), done('r2'),
  ],
  'B3 in-run permission as CUSTOM event': [
    run('r1'), ...call('c1', 'Bash', { command: 'npm test' }),
    { type: 'CUSTOM', name: 'irori.permission', value: { requestId: 'p1', toolCallId: 'c1' } },
    { type: 'CUSTOM', name: 'irori.resolved', value: { requestId: 'p1' } },
    result('c1', 'ok'), ...text('a1', 'Tests pass.'), done('r1'),
  ],
  'C send-now echoed as user message mid-run': [
    run('r1'), ...text('a1', 'Working on it.'), ...text('u2', 'Also update the index.', 'user'),
    ...text('a2', 'Index updated too.'), done('r1'),
  ],
  'D delegate as subagent': [
    run('r1'),
    { type: 'SUBAGENT_STARTED', subagentRunId: 's1', name: 'kb-brain' },
    { type: 'TEXT_MESSAGE_START', messageId: 'sa1', role: 'assistant', subagentRunId: 's1' },
    { type: 'TEXT_MESSAGE_CONTENT', messageId: 'sa1', delta: 'Filed.', subagentRunId: 's1' },
    { type: 'TEXT_MESSAGE_END', messageId: 'sa1', subagentRunId: 's1' },
    { type: 'SUBAGENT_FINISHED', subagentRunId: 's1' },
    done('r1'),
  ],
};

for (const [name, events] of Object.entries(scenarios)) {
  const schemaErrors = events
    .map((e, i) => [i, EventSchemas.safeParse(e)])
    .filter(([, r]) => !r.success)
    .map(([i, r]) => `#${i} ${events[i].type}: ${r.error.issues[0]?.message}`);
  let verdict;
  try {
    const out = await lastValueFrom(from(events).pipe(verifyEvents(false), toArray()));
    verdict = `verifier ACCEPTS (${out.length} events)`;
  } catch (e) {
    verdict = `verifier REJECTS: ${String(e.message).split('\n')[0]}`;
  }
  console.log(`${name}\n  schema: ${schemaErrors.length ? schemaErrors.join('; ') : 'all valid'}\n  ${verdict}`);
}
```
