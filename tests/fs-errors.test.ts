import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { friendlyFsError } from '../src/host/fs-errors';
import { setLanguage } from '../src/domain/i18n';

test('a refusal of the file system names the place inside the vault, not its absolute path', () => {
  setLanguage('ja');
  try {
    const vault = { root: path.join(tmpdir(), 'kb') };
    const refusal = (code: string, syscall: string, where: string) =>
      Object.assign(Error(`${code}: refused, ${syscall} '${where}'`), {
        code,
        syscall,
        path: where,
      });
    const temporary = path.join(vault.root, 'Knowledge_Base', 'rofolder', '.irori-save-1.tmp');
    const save = friendlyFsError(refusal('EACCES', 'open', temporary), [vault]) as Error;
    assert.match(save.message, /^このフォルダには書き込めません: Knowledge_Base\/rofolder。/);
    assert.doesNotMatch(save.message, /irori-save|kb\//);
    assert.match(save.message, /\n\nEACCES \(open\)$/);
    const list = friendlyFsError(refusal('EACCES', 'scandir', path.join(vault.root, 'locked')), [
      vault,
    ]) as Error;
    assert.match(list.message, /中を見る権限がありません: locked/);
    const socket = friendlyFsError(refusal('ENXIO', 'open', path.join(vault.root, 'sock.md')), [
      vault,
    ]) as Error;
    assert.match(socket.message, /通常のファイルではないため開けません: sock\.md/);
    const other = Error('something else');
    assert.equal(friendlyFsError(other, [vault]), other);
  } finally {
    setLanguage('en');
  }
});
