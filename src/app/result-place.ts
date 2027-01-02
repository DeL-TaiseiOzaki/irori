import { hasLayer, knowledgeFolder, underFolder } from '../domain/layers';
import { classify, ownLayer } from '../domain/scopes';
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

/**
 * A first place for a file nobody named one for: a note goes to Knowledge, and anything else
 * to a folder connected to Contents that can be changed, where there is one.
 */
export async function firstPlace(space: Space, name: string): Promise<ResultPlace> {
  const wanted =
    hasLayer(space, 'contents') && !(/\.md$/i.test(name) && hasLayer(space, 'Knowledge_Base'));
  const connected = wanted
    ? (await window.irori.cloudConnections(space.scopeId)).find((item) => item.writable)
    : undefined;
  const folder = connected
    ? `${connected.contentsRoot}/${connected.name}`
    : wanted && ownLayer(space) === 'contents'
      ? ''
      : knowledgeFolder(space);
  return { scopeId: space.scopeId, path: folder ? `${folder}/${name}` : name };
}
