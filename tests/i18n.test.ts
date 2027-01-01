import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { boundedResponse } from '../src/host/http';
import { readLocalJson } from '../src/host/local-json';
import { readNoteSettings } from '../src/host/notes';
import { readSkills } from '../src/host/skills';
import { readHooks } from '../src/domain/schema-settings';
import type { AgentEvent } from '../src/domain/types';
import {
  currentLanguage,
  displayLocale,
  onLanguageChange,
  setLanguage,
  t,
} from '../src/domain/i18n';

test('interface text follows the chosen language and tells subscribers once per change', () => {
  let changes = 0;
  const stop = onLanguageChange(() => changes++);
  try {
    assert.equal(currentLanguage(), 'ja');
    assert.equal(t('閉じる', 'Close'), '閉じる');
    setLanguage('en');
    assert.equal(t('閉じる', 'Close'), 'Close');
    assert.equal(displayLocale(), 'en-US');
    setLanguage('en');
    assert.equal(changes, 1);
    setLanguage('ja');
    assert.equal(t('閉じる', 'Close'), '閉じる');
    assert.equal(changes, 2);
  } finally {
    stop();
    setLanguage('ja');
  }
});

test('What irori says of a damaged record, an answer too long and a question already closed is Japanese in Japanese', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori seldom said '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const { scopeId } = await files.register(root, '資料', 'personal');
  // The schema library's words follow irori's own.
  await writeFile(path.join(root, '.irori', 'notes.json'), '{"schemaVersion":2}');
  await assert.rejects(readNoteSettings(files, scopeId), {
    message: /^\.irori\/notes\.json の項目が正しくありません: schemaVersion: ./,
  });
  const record = path.join(base, 'record.json');
  await writeFile(record, ' '.repeat(2 * 1024 * 1024 + 1));
  await assert.rejects(readLocalJson(record, {}), { message: 'irori の記録が大きすぎます。' });
  await assert.rejects(boundedResponse(new Response('long'), 3).text(), {
    message: 'サービスの応答が大きすぎます。',
  });
  assert.throws(() => new AgentService(files, () => {}).respond('closed', true), {
    message: 'この確認はもう終わっています。',
  });
});

const posix = {
  skip: process.platform === 'win32' && 'POSIX executable fixture',
  timeout: 60000,
};

test(
  'What irori says of a skill, of hooks and of a hook that failed is Japanese in Japanese',
  posix,
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori read 5 '));
    const root = path.join(base, 'KB');
    const bin = path.join(base, 'bin');
    await mkdir(bin);
    await mkdir(path.join(root, '.claude'), { recursive: true });
    for (const [name, text] of [
      ['議事録', '---\nname: 議事録\ndescription: 手順\n---\n\n書く。\n'],
      ['minutes', '# 手順\n\n書く。\n'],
    ]) {
      await mkdir(path.join(root, '.agents', 'skills', name), {
        recursive: true,
      });
      await writeFile(path.join(root, '.agents', 'skills', name, 'SKILL.md'), text);
    }
    await writeFile(
      path.join(root, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: {
          UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'exit 1' }] }],
        },
      }),
    );
    await writeFile(
      path.join(bin, 'codex'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
      { mode: 0o700 },
    );
    const previous = process.env.PATH;
    process.env.PATH = bin + path.delimiter + previous;
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const { scopeId } = await files.register(root, '資料', 'personal');
    const events: AgentEvent[] = [];
    let end!: () => void;
    const ended = new Promise<void>((resolve) => (end = resolve));
    const service = new AgentService(files, (event) => {
      events.push(event);
      if (event.type === 'done') end();
    });
    service.approveConfig = async () => true;
    t.after(async () => {
      await service.cancel();
      process.env.PATH = previous;
      await rm(base, { recursive: true, force: true });
    });
    service.start({ scopeId, agent: 'codex', prompt: 'こんにちは' });
    await ended;
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const said: Record<string, string> = Object.fromEntries(
      (await readSkills(files, scopeId)).problems.map((item) => [item.directory, item.message]),
    );
    said['a hook that failed'] = events.find((event) => /フック/.test(event.text))!.text;
    try {
      readHooks('{"hooks":{"Stop":{}}}');
    } catch (error) {
      said['hooks of another shape'] = (error as Error).message;
    }
    assert.equal(Object.keys(said).length, 4, JSON.stringify(said));
    // Three English words or more in a row: a sentence, not a name or a path.
    const english = Object.entries(said).filter(([, text]) =>
      /[A-Za-z]{2,}(?: [A-Za-z0-9']+){2,}/.test(text),
    );
    assert.deepEqual(english, []);
  },
);
