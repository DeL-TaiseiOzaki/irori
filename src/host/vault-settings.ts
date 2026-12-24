import type {
  RenamedLayer,
  VaultSettingsChange,
  VaultSettingsField,
  VaultSettingsSaved,
} from '../domain/types';
import { layerFolder, namedLayers, type NamedLayer } from '../domain/layers';
import { imageType } from './images';
import { carryRename, withoutConnections, type LayerServices } from './layer-folders';
import { checkTemplate, saveNoteSettings } from './notes';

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
    if (error instanceof Error && !(error as NodeJS.ErrnoException).syscall)
      throw new Refusal(field, error);
    throw error;
  }
}

/**
 * Saves what the vault's settings sheet holds, whole or not at all: the notes' places, the
 * icon, the name, look and layers in `.irori/scope.json`, and the layers' folders. What was
 * written before a refusal is put back. The links, comments and records that name the paths
 * of a renamed folder are carried once nothing can be refused any more (ADR 024).
 */
export async function saveVaultSettings(
  services: LayerServices,
  scopeId: string,
  { notes, icon, folders = {}, rootLayer, ...change }: VaultSettingsChange,
): Promise<VaultSettingsSaved> {
  const { files, cloud } = services;
  type Moves = [NamedLayer, Awaited<ReturnType<typeof files.renameLayerFolder>>][];
  const write = async () => {
    const template = notes?.fields.daily?.template;
    if (template) await asked('template', checkTemplate(files, scopeId, template));
    const putBack = await files.keepSettings(scopeId);
    const moves: Moves = [];
    try {
      if (notes) await saveNoteSettings(files, scopeId, notes.fields, notes.expected);
      if (icon) {
        const path = await files.saveIcon(scopeId, icon, imageType(icon));
        change.appearance = { ...change.appearance, icon: { kind: 'image', path } };
      }
      // The vault's own files are Contents only beside a Knowledge folder with a name: taken
      // back before a folder change, and chosen after it (ADR 071).
      await files.update(scopeId, rootLayer === null ? { ...change, rootLayer } : change);
      for (const layer of namedLayers) {
        const name = folders[layer];
        if (name === undefined) continue;
        const moved = await asked(layer, files.renameLayerFolder(scopeId, layer, name));
        if (layerFolder(moved.space, layer) !== moved.previous) moves.push([layer, moved]);
      }
      if (rootLayer) await files.update(scopeId, { rootLayer });
      return moves;
    } catch (error) {
      for (const [, moved] of moves.reverse()) await moved.undo();
      await putBack();
      throw error;
    }
  };
  const notices: string[] = [];
  const moves = await withoutConnections(
    folders.contents ? cloud : undefined,
    scopeId,
    write,
    notices,
  ).catch((error) => {
    if (error instanceof Refusal) return error;
    throw error;
  });
  if (moves instanceof Refusal) return { refused: moves.message, field: moves.field };
  const former = moves.map(([, moved]) => moved.previous);
  const renamed: RenamedLayer[] = [];
  for (const [layer, moved] of moves) {
    const said = layer === 'contents' ? notices : [];
    const carried = await carryRename(services, scopeId, layer, moved, said, former);
    renamed.push({ ...carried, layer });
  }
  return { space: files.get(scopeId), renamed };
}
