import type { RemoteVaults } from './remote-vaults';
import type { SessionWork } from './session-work';
import { readWorkSnapshot, writeWorkSnapshot, workRevision } from './work-snapshot';
import { t } from '../domain/i18n';

/** The host owns the session. Never replace unsent local work on reconnect. */
export async function checkoutWork(
  remote: Pick<RemoteVaults, 'openWork' | 'closeWork'>,
  scopeId: string,
  conversationId: string,
  scratch: Awaited<ReturnType<SessionWork['acquire']>>,
) {
  const { token, files, protected: retained } = await remote.openWork(scopeId, conversationId);
  try {
    if (retained && !scratch.protected) await scratch.protect();
    const revision = (snapshot: typeof files) => scopeId + '/' + workRevision(snapshot);
    const current = revision(files);
    if (scratch.pending) {
      // A dropped acknowledgement can leave identical copies on both sides.
      const local = await readWorkSnapshot(scratch.path);
      if (scratch.pending !== current && revision(local) !== current)
        throw Error(
          t(
            `SSH 側でも作業ファイルが変更されました。未同期のファイルは ${scratch.path} に保護しています。`,
            `SSH work also changed. Unsent files are protected in ${scratch.path}.`,
          ),
        );
    } else await writeWorkSnapshot(scratch.path, files);
    await scratch.setPending(current);
  } catch (error) {
    await remote.closeWork(scopeId, token).catch(() => {});
    throw error;
  }
  return async () => {
    const changed = await readWorkSnapshot(scratch.path).catch(async (error) => {
      await remote.closeWork(scopeId, token, undefined, true).catch(() => {});
      throw error;
    });
    await remote.closeWork(scopeId, token, changed, scratch.protected);
    await scratch.setPending();
  };
}
