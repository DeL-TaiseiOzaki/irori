import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { jsonProblem } from '../src/host/local-json';
import { setLanguage } from '../src/domain/i18n';

async function folder(t: { after: (fn: () => unknown) => void }) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori unreadable '));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

test('a declaration file that cannot be read is named when the vault settings are saved', async (t) => {
  const base = await folder(t);
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'vault');
  await mkdir(root);
  const space = await files.register(root, 'Vault');
  const meta = path.join(root, '.irori', 'scope.json');
  const saved = await readFile(meta, 'utf8');
  await writeFile(meta, `<<<<<<< HEAD\n${saved}=======\n${saved}>>>>>>> origin/main\n`);
  await assert.rejects(files.update(space.scopeId, { name: 'Renamed' }), (error: Error) => {
    assert.match(error.message, /\.irori\/scope\.json/);
    assert.match(error.message, /Git (の競合|conflict markers).*(1 行目|line 1)/);
    assert.doesNotMatch(error.message, /SyntaxError|position/);
    return true;
  });
  // The damaged declaration is left as it was for the person to fix.
  assert.match(await readFile(meta, 'utf8'), /^<<<<<<< HEAD/);
});

test('Git conflicts, cut-off files and places are told in words', () => {
  setLanguage('ja');
  try {
    const parse = (text: string) => {
      try {
        JSON.parse(text);
      } catch (error) {
        return jsonProblem(text, error);
      }
    };
    assert.equal(parse('{\n<<<<<<< HEAD\n'), 'Git の競合が残っています（2 行目）');
    assert.equal(parse(''), 'ファイルが空です');
    assert.equal(parse('{"a": "b'), 'ファイルが途中で切れています');
    assert.equal(parse('{\n  "a": 1,\n}'), '3 行目 1 文字目が JSON として正しくありません');
    assert.equal(parse('{"a": x}'), 'JSON として正しくありません');
  } finally {
    setLanguage('en');
  }
});
