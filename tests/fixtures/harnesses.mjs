// Explicit native-protocol stand-ins. Never invoke a model or real provider account.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from 'node:child_process';
/** Calls `on` with each LF-terminated line of `stream`. */
function lfLines(stream, on) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buffer += chunk;
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at).replace(/\r$/, '');
      buffer = buffer.slice(at + 1);
      if (line.trim()) on(line);
    }
  });
}
// A new session hears the conversation so far before the request (ADR 017 D7); the
// stand-ins act on the request itself, not on words quoted from earlier turns.
const withoutEarlier = (text) =>
  text.replace(/Earlier in this conversation[\s\S]*?\[End of the earlier conversation\.\]/, '');
// What a request asks of a stand-in by its words. A sub-session's report (ADR 114) is a
// request no person wrote: it asks for nothing but an answer, whatever words irori's
// notes before it or the report itself hold.
const askedWords = (text) => (/^irori: the report of /m.test(text) ? '' : withoutEarlier(text));
// A Markdown reply on request, so the renderer can be checked against real
// assistant formatting instead of plain text only.
// Its paths are written as Claude Code and Codex write them: in inline code,
// and as a link to the file's absolute path and line.
const markdownReply = () =>
  '### 手順\n\n1. `note.md` を開く\n2. 見出しを追加\n\n[公開ページ](https://example.com/irori)\n\n[危険](javascript:alert(1))\n\n' +
  `[second.md](${encodeURI(path.join(process.cwd(), 'second.md'))}:1)\n\n` +
  // Codex's own form for a name with spaces, a file outside every folder, a
  // folder, and a destination that is not a web address.
  `[My Note.md](<${path.join(process.cwd(), 'My Note.md')}:1>)\n\n` +
  '[outside.md](/etc/irori-outside.md:3)\n\n' +
  `[KB](${encodeURI(process.cwd())}/)\n\n` +
  '[メール](mailto:me@example.com)\n\n' +
  'A name with its line, `second.md:1`, and one that is not there, `missing.md`.\n\n' +
  '```ts\nconst ok = true;\n```\n';
/**
 * A reply as a page: every level of heading, formulas in each form an agent writes,
 * a table, a checklist, a picture of the vault (`figure.png`), one that is not
 * there, one on the web, code, a patch and a diagram.
 */
const pageReply = () =>
  [
    '# 学習率の見直し',
    '',
    '学習率 $\\eta$ を下げると損失 \\(\\mathcal{L}(\\theta)\\) は**安定**します。費用は $5 から $10 です。',
    '',
    '## 更新式',
    '',
    '1 ステップの更新は次のとおりです。',
    '',
    '$$',
    '\\theta_{t+1} = \\theta_t - \\eta \\, \\frac{\\hat{m}_t}{\\sqrt{\\hat{v}_t} + \\epsilon}',
    '$$',
    '',
    '\\[ \\hat{m}_t = \\frac{m_t}{1 - \\beta_1^t}, \\qquad \\int_0^1 x^2 \\, dx = \\frac{1}{3} \\]',
    '',
    '### 結果',
    '',
    '| 設定 | $\\eta$ | 損失 | 備考 |',
    '| --- | ---: | ---: | --- |',
    '| 基準 | 0.01 | 0.482 | 発散ぎみ |',
    '| 提案 | 0.001 | **0.317** | `warmup` あり |',
    '',
    '![損失の推移](figure.png)',
    '',
    '![ない図](missing.png)',
    '',
    '![外部の図](https://example.com/chart.png)',
    '',
    '#### 次にすること',
    '',
    '- [x] 学習率を下げる',
    '- [ ] `warmup` を延ばす',
    '  1. 500 ステップで試す',
    '  2. 差が小さければ戻す',
    '',
    '> 損失は 3 回の平均です。',
    '',
    '```python',
    '# 学習率の予定',
    'def rate(step: int, warmup: int = 500) -> float:',
    '    return 0.001 * min(1.0, step / warmup)',
    '```',
    '',
    '```diff',
    '- lr = 0.01',
    '+ lr = 0.001',
    '```',
    '',
    '```mermaid',
    'flowchart LR',
    '  A[データ] --> B[学習] --> C{収束?}',
    '  C -->|はい| D[評価]',
    '  C -->|いいえ| B',
    '```',
    '',
  ].join('\n');
/** The Markdown reply a request asks for, if it does. */
const askedReply = (text) =>
  text.includes('typeset') ? pageReply() : text.includes('markdown') ? markdownReply() : undefined;
/** The reply every stand-in gives unless the request asks for another. */
const reply = '日本語\u2028の応答';
/**
 * The stand-ins: `agy` (the Antigravity CLI), `codex` (Codex's app server) and
 * `claude`, which only names its version. What a request's words ask of them:
 *
 * - `hold`: work until stopped. `fail`: the provider's error. `crash`: exit mid-turn.
 * - `run: <command>`: run it in a shell, as the CLI's shell tool would, and
 *   answer with what it printed.
 * - `write: <file>` (Codex): change the file, as a patch of the CLI's own would.
 * - `markdown`: a Markdown reply. `typeset`: a long one with formulas, a picture and a
 *   diagram. `subagent` (agy): a sub-agent of the CLI's own.
 * - `make fixture` (Codex): write a page, a picture and notes, one as a patch of its own.
 * - `look fixture` (Codex): view the vault's `figure.png`, and take a picture of a tool's own.
 *   (agy): view the vault's `shot.png`, and a picture beside the vault.
 * - `dialog` (Codex): ask a permission, then a question answered in words; `late dialog`
 *   works for three seconds first.
 * - `compact-now` (Codex): compact the session during the turn.
 * - `ordinary request` (agy): append a line to note.md, as an edit would.
 */
export function run(kind) {
  if (process.argv.includes('--version')) {
    console.log(
      kind === 'agy' ? '1.4.2' : kind === 'codex' ? 'codex-cli 0.167.0' : '1.18.30 (Claude Code)',
    );
    return;
  }
  // The model list as the CLI prints it.
  if (kind === 'agy' && process.argv[2] === 'models') {
    console.log(
      'gemini-3.8-flash-high\tGemini 3.8 Flash (High)\nclaude-sonnet-5-5\tClaude Sonnet 5.5',
    );
    return;
  }
  // Test controls and logs stay together across sessions. Shell commands still
  // run in the CLI's actual working directory.
  // What is asked from the person's home folder, as a list of models is, is no test's
  // to read, and nothing is written there.
  const log = (value) =>
    (process.env.IRORI_SCHEMA_ROOT || process.cwd() !== os.homedir()) &&
    fs.appendFileSync(
      fixturePath('fixture-requests.jsonl'),
      JSON.stringify({ kind, ...value }) + '\n',
    );
  if (kind === 'agy') return antigravity(log);
  if (kind === 'codex') return codex(log);
}

const fixturePath = (name) => path.join(process.env.IRORI_SCHEMA_ROOT ?? process.cwd(), name);
const location = () => ({
  cwd: process.cwd(),
  work: process.env.IRORI_SESSION_WORK,
  // The configuration folder the CLI was started with, when one was named (a further account's).
  ...(process.env.CODEX_HOME && { home: process.env.CODEX_HOME }),
});

// `codex app-server --listen stdio://`: JSON-RPC, one message per line. A thread
// is the session; a turn takes the request as a `text` item and ends with
// `turn/completed`. Requests to the person are requests of the server's own.
function codex(log) {
  const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
  let thread;
  let turns = 0;
  const complete = (text = reply, status = 'completed') => {
    if (text)
      send({ method: 'item/agentMessage/delta', params: { threadId: thread, delta: text } });
    send({
      method: 'turn/completed',
      params: {
        threadId: thread,
        turn: {
          status,
          ...(status === 'failed' && { error: { message: 'Fixture provider error' } }),
        },
      },
    });
  };
  lfLines(process.stdin, (line) => {
    const m = JSON.parse(line);
    // The person's answers to what this stand-in asked.
    if (!m.method && m.id === 'confirm') {
      log({ type: 'approval', result: m.result });
      send({
        id: 'input',
        method: 'item/tool/requestUserInput',
        params: {
          threadId: thread,
          questions: [{ id: 'answer', question: 'Fixture answer' }],
        },
      });
      return;
    }
    if (!m.method && m.id === 'input') {
      log({ type: 'answer', result: m.result });
      complete();
      return;
    }
    if (!m.method || m.id === undefined) return;
    log({ method: m.method, params: m.params });
    if (m.method.startsWith('thread/')) {
      if (m.method === 'thread/resume' && fs.existsSync(fixturePath('fail-resume'))) {
        send({ id: m.id, error: { code: -1, message: 'Fixture session no longer exists' } });
        return;
      }
      if (
        m.method === 'thread/start' ||
        m.method === 'thread/resume' ||
        m.method === 'thread/fork'
      ) {
        thread =
          m.method === 'thread/resume'
            ? m.params.threadId
            : `fixture-thread-${process.pid}-${Date.now()}`;
        const agents = path.join(m.params.cwd, 'AGENTS.md');
        send({
          id: m.id,
          result: {
            thread: { id: thread },
            instructionSources: fs.existsSync(agents) ? [agents] : [],
          },
        });
        return;
      }
    }
    // What the CLI offers without a turn: its skills, for the composer's commands, and its models.
    if (m.method === 'skills/list') {
      const weekly = {
        name: 'weekly',
        description: 'Writes the weekly review.',
        path: '/skills/weekly/SKILL.md',
        enabled: true,
      };
      send({ id: m.id, result: { data: [{ cwd: '', errors: [], skills: [weekly] }] } });
      return;
    }
    if (m.method === 'model/list') {
      const supportedReasoningEfforts = ['low', 'medium', 'high', 'xhigh'].map((level) => ({
        reasoningEffort: level,
      }));
      send({
        id: m.id,
        result: {
          data: ['gpt-fixture', 'gpt-other'].map((model) => ({
            model,
            displayName: model,
            supportedReasoningEfforts,
          })),
        },
      });
      return;
    }
    if (m.method === 'turn/interrupt') {
      send({ id: m.id, result: {} });
      complete('', 'interrupted');
      return;
    }
    if (m.method !== 'turn/start') {
      send({ id: m.id, result: {} });
      return;
    }
    const message = m.params.input.find((item) => item.type === 'text').text;
    log({
      type: 'prompt',
      ...location(),
      message,
      thread,
      model: m.params.model,
      effort: m.params.effort,
      images: m.params.input.filter((item) => item.type === 'localImage'),
    });
    const text = askedWords(message);
    if (text.includes('crash')) return process.exit(2);
    send({ id: m.id, result: { turn: { id: `fixture-turn-${++turns}` } } });
    const item = (value) => {
      send({ method: 'item/started', params: { threadId: thread, item: value } });
      return (result) =>
        send({
          method: 'item/completed',
          params: { threadId: thread, item: { ...value, ...result } },
        });
    };
    const read = item({ type: 'commandExecution', id: `read-${turns}`, command: 'cat note.md' });
    // A line "run: <command>" runs it in a shell and answers with what it printed.
    const command = /^run: (.+)$/m.exec(message)?.[1];
    if (command) {
      read({ aggregatedOutput: '# Fixture' });
      const ran = item({ type: 'commandExecution', id: `run-${turns}`, command });
      exec(command, (error, stdout, stderr) => {
        log({ type: 'command', command, code: error?.code ?? 0, stdout, stderr });
        ran({ aggregatedOutput: stdout + stderr, exitCode: error?.code ?? 0 });
        complete(error ? `exit ${error.code}: ${stderr}` : stdout);
      });
      return;
    }
    if (text.includes('hold')) return;
    read({ aggregatedOutput: '# Fixture' });
    const written = /^write: (.+)$/m.exec(text)?.[1];
    if (written) {
      const file = path.resolve(written);
      const changes = [{ path: file, kind: { type: 'update' }, diff: '@@\n+Written.\n' }];
      const patched = item({ type: 'fileChange', id: `patch-${turns}`, changes });
      fs.appendFileSync(file, 'Written.\n');
      patched({ status: 'completed' });
      return complete(`${written} を書きました。`);
    }
    if (text.includes('fail')) return complete('', 'failed');
    if (text.includes('make fixture')) {
      const at = (name) => path.join(process.cwd(), name);
      const page = '<!DOCTYPE html><title>結果</title><h1>結果</h1>\n';
      fs.writeFileSync(at('result.html'), page);
      fs.copyFileSync(at('figure.png'), at('plot.png'));
      fs.mkdirSync(at('sub'), { recursive: true });
      for (const name of ['a', 'b', 'c', 'd', 'sub/a'])
        fs.writeFileSync(at(`${name}.md`), `${name}\n`);
      fs.appendFileSync(at('second.md'), '\n足した行\n');
      item({ type: 'fileChange', id: `patch-${turns}` })({
        status: 'completed',
        changes: [{ path: at('second.md'), kind: { type: 'update' }, diff: '@@ -1 +1,3 @@\n' }],
      });
      return complete('作りました\n\n[結果](result.html)');
    }
    if (text.includes('look fixture')) {
      const file = path.join(process.cwd(), 'figure.png');
      item({ type: 'imageView', id: `view-${turns}`, path: file })();
      const shot = { type: 'mcpToolCall', id: `shot-${turns}`, server: 'web', tool: 'screenshot' };
      const data =
        'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwQZGBgYAGCeBv1vvSLbAAAAAElFTkSuQmCC';
      item(shot)({ result: { content: [{ type: 'image', data, mimeType: 'image/png' }] } });
      return complete('見ました');
    }
    if (text.includes('compact-now'))
      send({
        method: 'item/completed',
        params: { threadId: thread, item: { type: 'contextCompaction', id: `compact-${turns}` } },
      });
    if (text.includes('dialog')) {
      const ask = () =>
        send({
          id: 'confirm',
          method: 'item/commandExecution/requestApproval',
          params: {
            threadId: thread,
            itemId: `read-${turns}`,
            command: 'rm -rf data',
            reason: 'Fixture confirmation',
          },
        });
      if (text.includes('late dialog')) setTimeout(ask, 3000);
      else ask();
      return;
    }
    complete(askedReply(text));
  });
}

// `agy --input-format stream-json --output-format stream-json`, in the shape of
// records captured from agy 1.2.2: one `user` event in, `init`, `step_update`s
// and one `result` out.
async function antigravity(log) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const message = JSON.parse(input.trim());
  // Every stand-in logs a request as `type: 'prompt'` with its words in `message`.
  log({
    type: 'prompt',
    ...location(),
    message: message.message.content,
    args,
    prompt: message.message.content,
    event: message.event,
  });
  // The CLI reads `.agents/skills` in every workspace folder, `--add-dir` ones too.
  const skills = args.flatMap((arg, i) => {
    const dir = arg === '--add-dir' ? path.join(args[i + 1], '.agents', 'skills') : undefined;
    // A folder without a SKILL.md is not a skill.
    return dir && fs.existsSync(dir)
      ? fs
          .readdirSync(dir)
          .filter((name) => fs.existsSync(path.join(dir, name, 'SKILL.md')))
          .map((name) => ({
            folder: args[i + 1],
            name,
            text: fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8'),
            link: fs.lstatSync(path.join(dir, name)).isSymbolicLink(),
          }))
      : [];
  });
  if (skills.length) log({ type: 'skills', skills });
  // A line "run: <command>" runs it in a shell, as the CLI's `run_command` would,
  // and answers with what it printed. Its words are the command's, not a request
  // of this stand-in.
  const command = /^run: (.+)$/m.exec(message.message.content)?.[1];
  const prompt = command ? '' : askedWords(message.message.content);
  const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
  const result = (value) =>
    send({
      event: 'result',
      result: { conversation_id: id, num_turns: 1, duration_seconds: 0.1, ...value },
    });
  if (prompt.includes('sign in')) {
    process.stderr.write(
      "Error: authentication required. Run 'antigravity' to log in, then retry.\n",
    );
    send({
      event: 'result',
      result: {
        conversation_id: '',
        status: 'ERROR',
        response: '',
        error: 'authentication failed or timed out',
      },
    });
    process.exit(1);
  }
  if (prompt.includes('crash')) process.exit(2);
  const resumed = option('--conversation');
  const id = resumed ?? '273b9d3e-dcbe-4711-baae-0c363553bce7';
  if (resumed && fs.existsSync(fixturePath('fail-resume'))) {
    process.stderr.write(`conversation ${resumed} not found\n`);
    result({ status: 'ERROR', response: '', error: `conversation ${resumed} not found` });
    process.exit(1);
  }
  const permission = args.includes('--dangerously-skip-permissions')
    ? 'always-proceed'
    : 'request-review';
  send({
    event: 'init',
    conversation_id: id,
    init: {
      model: option('--model') ?? 'gemini-3.8-flash-low',
      cwd: process.cwd(),
      permission_mode: permission,
    },
  });
  const step = (index, value) =>
    send({
      event: 'step_update',
      step_update: { conversation_id: id, step_index: index, ...value },
    });
  step(0, { state: 'DONE', step_type: 'user_input' });
  const tool = { name: 'view_file', parameters: { AbsolutePath: process.cwd() + '/note.md' } };
  step(1, { state: 'ACTIVE', step_type: 'tool', tool_name: 'view_file', tool_info: tool });
  // As 1.5.12 launches one: the step is done once launched, carries no `tool_info`,
  // and the sub-agent's report comes back as a system message naming no one.
  const launchSubAgent = () => {
    const sub = { type_name: 'research', role: 'Note Reader', initial_prompt: 'Read note.md' };
    const launch = { state: 'ACTIVE', step_type: 'subagent', tool_name: 'invoke_subagent' };
    step(2, { ...launch, subagent_info: { subagents: [sub] } });
    step(2, {
      ...launch,
      state: 'DONE',
      subagent_info: { subagents: [{ ...sub, conversation_id: 'sub-conversation' }] },
    });
  };
  // Asked for by the request's last words: a preamble may hold other words asked of here.
  if (prompt.endsWith('look fixture')) {
    step(1, { state: 'DONE', step_type: 'tool', tool_name: 'view_file', tool_info: tool });
    const outside = path.join(process.cwd(), '..', 'looked.png');
    const data =
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwQZGBgYAGCeBv1vvSLbAAAAAElFTkSuQmCC';
    fs.writeFileSync(outside, Buffer.from(data, 'base64'));
    [path.join(process.cwd(), 'shot.png'), outside].forEach((file, index) => {
      const viewed = { name: 'view_file', parameters: { AbsolutePath: file } };
      const value = { step_type: 'tool', tool_name: 'view_file', tool_info: viewed };
      step(5 + index, { ...value, state: 'ACTIVE' });
      step(5 + index, { ...value, state: 'DONE' });
    });
    result({ status: 'SUCCESS', response: '見ました' });
    return;
  }
  if (prompt.includes('hold')) {
    // A sub-agent asked for with it is launched first, and works while the turn does.
    if (prompt.includes('subagent')) launchSubAgent();
    return setInterval(() => {}, 1000);
  }
  step(1, {
    state: 'DONE',
    step_type: 'tool',
    tool_name: 'view_file',
    tool_info: { ...tool, output: '1 lines' },
  });
  // A sub-agent's steps carry its own conversation; its words are not the reply.
  send({
    event: 'step_update',
    step_update: {
      conversation_id: 'sub-conversation',
      step_index: 0,
      state: 'DONE',
      step_type: 'agent_response',
      text_delta: 'sub-agent words',
    },
  });
  if (prompt.includes('fail')) {
    result({ status: 'ERROR', response: '', error: 'Fixture provider error' });
    process.exit(3);
  }
  if (prompt.includes('subagent')) {
    launchSubAgent();
    step(4, { state: 'DONE', step_type: 'system_message' });
  }
  if (command) {
    const ran = { name: 'run_command', parameters: { CommandLine: command } };
    step(2, { state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: ran });
    exec(command, (error, stdout, stderr) => {
      log({ type: 'command', command, code: error?.code ?? 0, stdout, stderr });
      step(2, {
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'run_command',
        tool_info: { ...ran, output: stdout + stderr },
      });
      result({ status: 'SUCCESS', response: error ? `exit ${error.code}: ${stderr}` : stdout });
    });
    return;
  }
  const text = askedReply(prompt) ?? reply;
  if (prompt.includes('denied')) {
    step(2, {
      state: 'ERROR',
      step_type: 'tool',
      tool_name: 'run_command',
      tool_info: {
        name: 'run_command',
        parameters: { CommandLine: 'ls' },
        error: { type: 'TOOL_ERROR', message: 'user denied permission to run command' },
      },
    });
    result({
      status: 'SUCCESS',
      response: '',
      denied_actions: [{ action: 'command', display_name: 'RunCommand' }],
    });
    return;
  }
  if (!prompt.includes('final only') && !askedReply(prompt))
    for (const [index, part] of ['日本語\u2028', 'の応答'].entries())
      step(3, { state: index ? 'DONE' : 'ACTIVE', step_type: 'agent_response', text_delta: part });
  if (prompt.includes('ordinary request'))
    fs.appendFileSync('note.md', '\nFixture Antigravity edit\n');
  result({ status: 'SUCCESS', response: text });
}
