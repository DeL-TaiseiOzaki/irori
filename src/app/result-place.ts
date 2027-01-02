import { contentsFolder, hasLayer, knowledgeFolder, underFolder } from '../domain/layers';
import { classify } from '../domain/scopes';
import type { ResultPlace } from '../domain/task';
import type { Space } from '../domain/types';
import type { IconName } from './Icon';

/** Where a result goes or went, in words: the vault's name when `here` is another. */
export function placeWords(to: ResultPlace, vaults: Space[], here?: string) {
  const space = vaults.find((item) => item.scopeId === to.scopeId);
  if (!space) return { icon: 'folder' as IconName, short: to.path, full: to.path };
  const layer = classify(space, to.path);
  const roots = layer === 'contents' ? space.contents : [knowledgeFolder(space)];
  const root = roots.find((folder) => folder && underFolder(folder, to.path));
  const inside = root ? to.path.slice(root.length + 1) : to.path;
  return {
    icon: (layer === 'contents' ? 'cloud' : layer === 'schema' ? 'schema' : 'book') as IconName,
    short: space.scopeId === here ? inside : `${space.name}/${inside}`,
    full: `${space.name}/${to.path}`,
  };
}

/** A first place for a file nobody named one for: the vault's contents, or its knowledge. */
export function firstPlace(space: Space, name: string): ResultPlace {
  const folder = hasLayer(space, 'contents') ? contentsFolder(space) : knowledgeFolder(space);
  return { scopeId: space.scopeId, path: folder ? `${folder}/${name}` : name };
}
