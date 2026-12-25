import { kindName, layerLabel, vaultKind, vaultLayers } from '../domain/layers';
import type { Layer, Space } from '../domain/types';
import { BrainTile } from './BrainTile';
import { Icon } from './Icon';

const layerIcons = { schema: 'schema', Knowledge_Base: 'book', contents: 'cloud' } as const;

/**
 * What a folder that is a vault already declares itself to be: its mark, name,
 * kind and layers. They are shown, never edited, where the vault is added
 * (ADR 072 D2).
 */
export function VaultCard({ space, listed }: { space: Space; listed: boolean }) {
  // A picture mark is read by the vault's id, which only a listed vault answers to.
  const tile =
    listed || space.appearance?.icon?.kind !== 'image'
      ? space
      : { ...space, appearance: { color: space.appearance.color } };
  const layers: Layer[] = ['schema', ...vaultLayers(space)];
  return (
    <div className="vault-card" role="group" aria-label={space.name}>
      <BrainTile space={tile} size={36} lamps={false} />
      <strong title={space.name}>{space.name}</strong>
      <span className={`layer-kind ${vaultKind(space)}`}>{kindName(space)}</span>
      <ul>
        {layers.map((layer) => (
          <li key={layer}>
            <Icon name={layerIcons[layer]} size={14} className={`layer-icon ${layer}`} />
            {layerLabel(space, layer)}
          </li>
        ))}
      </ul>
    </div>
  );
}
