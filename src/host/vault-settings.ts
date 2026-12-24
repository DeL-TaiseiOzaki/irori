import type {
  RenamedLayer,
  VaultSettingsChange,
  VaultSettingsField,
  VaultSettingsSaved,
} from '../domain/types';
import { layerFolder, namedLayers, type NamedLayer } from '../domain/layers';
import type { SettingsSteps } from './files';
import { imageType } from './images';
import { carryRename, withoutConnections, type LayerServices } from './layer-folders';
import { checkTemplate, noteSettingsText, saveNoteSettings } from './notes';
import { NotPutBack, notPutBack } from './put-back';

/** What was refused is one field's: the sheet says it there. */
class Refusal extends Error {
  constructor(
    readonly field: VaultSettingsField,
    error: Error,
  ) {
    super(error.message);
  }
}

/** A refusal of irori's own, as the field's; a file system's is about the disk, not the value. */
async function asked<T>(field: VaultSettingsField, work: Promise<T>) {
  try {
    return await work;
  } catch (error) {
    const [reason, left] = error instanceof NotPutBack ? [error.reason, error.left] : [error, []];
    if (reason instanceof Error && !(reason as NodeJS.ErrnoException).syscall)
      throw notPutBack(new Refusal(field, reason), left);
    throw error;
  }
}

/**
 * Saves what the vault's settings sheet holds, whole or not at all: the notes' places, the
 * icon, the name, look and layers in `.irori/scope.json`, and the layers' folders. What can
 * be known is refused before anything is written, and what was written before a later refusal
 * goes back. The links, comments and records that name the paths of a renamed folder are
 * carried once nothing can be refused any more (ADR 024).
 */
export async function saveVaultSettings(
  services: LayerServices,
  scopeId: string,
  { notes, icon, folders = {}, rootLayer, ...change }: VaultSettingsChange,
): Promise<VaultSettingsSaved> {
  const { files, cloud } = services;
  const steps = async (on: SettingsSteps) => {
    // The vault's own files are Contents only beside a Knowledge folder with a name: taken
    // back before a folder change, and chosen after it (ADR 071).
    await on.update(rootLayer === null ? { ...change, rootLayer } : change);
    for (const layer of namedLayers) {
      const name = folders[layer];
      if (name !== undefined) await asked(layer, on.rename(layer, name));
    }
    if (rootLayer) await on.update({ rootLayer });
  };
  const check = async () => {
    const template = notes?.fields.daily?.template;
    if (template) await asked('template', checkTemplate(files, scopeId, template));
    if (notes) await noteSettingsText(files, scopeId, notes.fields, notes.expected);
    if (icon) imageType(icon);
    await steps(await files.trial(scopeId));
  };
  const write = () =>
    files.whole(async (done) => {
      const moves: [NamedLayer, Awaited<ReturnType<typeof files.renameLayerFolder>>][] = [];
      if (notes) await saveNoteSettings(files, scopeId, notes.fields, notes.expected, done);
      if (icon) {
        const path = await files.saveIcon(scopeId, icon, imageType(icon), done);
        change.appearance = { ...change.appearance, icon: { kind: 'image', path } };
      }
      await steps({
        update: (change) => files.update(scopeId, change, done),
        rename: async (layer, name) => {
          const moved = await files.renameLayerFolder(scopeId, layer, name, done);
          if (layerFolder(moved.space, layer) !== moved.previous) moves.push([layer, moved]);
        },
      });
      return moves;
    });
  const notices: string[] = [];
  const connected = folders.contents ? cloud : undefined;
  const moves = await check()
    .then(() => withoutConnections(connected, scopeId, write, notices))
    .catch((error) => {
      const reason = error instanceof NotPutBack ? error.reason : error;
      if (reason instanceof Refusal) return { refused: String(error.message), field: reason.field };
      throw error;
    });
  if ('refused' in moves) return moves;
  const former = moves.map(([, moved]) => moved.previous);
  const renamed: RenamedLayer[] = [];
  for (const [layer, moved] of moves) {
    const said = layer === 'contents' ? notices : [];
    const carried = await carryRename(services, scopeId, layer, moved, said, former);
    renamed.push({ ...carried, layer });
  }
  return { space: files.get(scopeId), renamed };
}
