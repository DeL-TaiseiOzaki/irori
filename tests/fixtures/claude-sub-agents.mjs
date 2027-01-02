// A stand-in for `claude` that speaks the Agent SDK's stream-json protocol for one turn
// with a long command and two sub-agents of its own (ADR 117): one the call waits for, and
// one in the background, whose call answers at once and which Claude Code says has ended
// later. Given a folder, the turn waits before each part for the part's file there. No model
// runs. `IRORI_FIXTURE_TITLE` is what it calls its session (ADR 118).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export function run(go) {
  const wait = async (part) => {
    for (let n = 0; go && n < 2400 && !existsSync(path.join(go, part)); n++)
      await new Promise((resolve) => setTimeout(resolve, 50));
  };
  const session = '5e551017-0000-4000-8000-000000000001';
  // Claude Code names its session in the session's own file.
  const name = process.env.IRORI_FIXTURE_TITLE;
  if (name) {
    const config = process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), '.claude');
    const folder = path.join(config, 'projects', 'fixture');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, `${session}.jsonl`),
      JSON.stringify({ type: 'ai-title', aiTitle: name, sessionId: session }) + '\n',
    );
  }
  const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
  let next = 0;
  const message = (type, content, parent = null) =>
    send({
      type,
      parent_tool_use_id: parent,
      session_id: session,
      uuid: `message-${++next}`,
      message:
        type === 'user'
          ? { role: 'user', content }
          : {
              id: `message-${next}`,
              type: 'message',
              role: 'assistant',
              model: 'fixture',
              content,
              stop_reason: null,
              stop_sequence: null,
              usage: {},
            },
    });
  const say = (text) => message('assistant', [{ type: 'text', text }]);
  const call = (id, name, input, parent) =>
    message('assistant', [{ type: 'tool_use', id, name, input }], parent);
  const back = (id, content, parent) =>
    message('user', [{ type: 'tool_result', tool_use_id: id, content }], parent);
  const system = (subtype, more) => send({ type: 'system', subtype, session_id: session, ...more });

  async function play() {
    system('init');
    say('まず、設定画面の文言がどこにあるかを探します。');
    call('build', 'Bash', { command: 'cd ~/work/app && npm run build -- --mode production' });
    await wait('built');
    back('build', 'built in 4.2s');
    say('文言は 14 個のファイルに 109 組ありました。2 つに分けて点検します。');
    const first = '設定の「アカウント」と「接続」の文言を、日本語と英語の組で書き出してください。';
    const second = '設定の「表示」と「エディタ」について、同じ点検をしてください。';
    call('accounts', 'Agent', { description: 'アカウントと接続の文言を点検', prompt: first });
    system('task_started', {
      task_id: 't1',
      tool_use_id: 'accounts',
      description: 'accounts',
      is_backgrounded: false,
    });
    call('display', 'Agent', { description: '表示とエディタの文言を点検', prompt: second });
    system('task_started', {
      task_id: 't2',
      tool_use_id: 'display',
      description: 'display',
      is_backgrounded: true,
    });
    back('display', 'Async agent launched successfully.');
    call('read', 'Read', { file_path: 'src/settings/Account.tsx' }, 'accounts');
    back('read', 'export {};', 'accounts');
    call('grep', 'Grep', { pattern: '連携', path: 'src/settings' }, 'display');
    await wait('reported');
    back('accounts', [{ type: 'text', text: '文言 61 組のうち、**直した方がよいもの 12 組**。' }]);
    system('task_notification', {
      task_id: 't2',
      tool_use_id: 'display',
      status: 'completed',
      output_file: '',
      summary: '文言 48 組のうち、直した方がよいもの 11 組。',
    });
    say('点検が終わりました。23 か所を順に直します。');
    call('edit', 'Edit', {
      file_path: 'note.md',
      old_string: '連携',
      new_string: '接続',
    });
    await wait('edited');
    back('edit', 'The file note.md has been updated.');
    say('設定画面の文言を 23 か所直し、「連携」は「接続」に統一しました。');
    send({
      type: 'result',
      subtype: 'success',
      result: 'done',
      is_error: false,
      session_id: session,
      duration_ms: 1,
      duration_api_ms: 0,
      num_turns: 1,
      total_cost_usd: 0,
      usage: {},
      modelUsage: {},
      permission_denials: [],
    });
  }

  const lines = readline.createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    const value = JSON.parse(line);
    if (value.type === 'control_request')
      send({
        type: 'control_response',
        response: { subtype: 'success', request_id: value.request_id, response: {} },
      });
    if (value.type === 'user') void play();
  });
  lines.on('close', () => process.exit(0));
}
