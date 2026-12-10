import type { CSSProperties } from 'react';
import { brainAppearance } from '../domain/brains';
import { t } from '../domain/i18n';
import type { Space } from '../domain/types';
import { BrainTile } from './BrainTile';
import { Button } from './controls';
import { Icon } from './Icon';

/** What a lane shows of its vault, each part on or off (ADR 089 D2). */
export type LaneParts = { files: boolean; page: boolean; agents: boolean };

/**
 * A vault lane's header: the vault's mark and name, in its colour, and a button
 * each for its files, its page and its agents, shown or hidden on the spot.
 */
export function LaneHeader({
  space,
  parts,
  disabled,
  onFiles,
  onPage,
  onAgents,
}: {
  space: Space;
  parts: LaneParts;
  disabled?: Partial<LaneParts>;
  onFiles: () => void;
  onPage: () => void;
  onAgents: () => void;
}) {
  const { color } = brainAppearance(space);
  const toggles = [
    { key: 'files', label: t('ツリー', 'Files'), icon: 'folder', on: parts.files, act: onFiles },
    { key: 'page', label: t('ページ', 'Page'), icon: 'file', on: parts.page, act: onPage },
    {
      key: 'agents',
      label: t('エージェント', 'Agents'),
      icon: 'agent',
      on: parts.agents,
      act: onAgents,
    },
  ] as const;
  return (
    <header
      className="lane-header chrome"
      style={{ '--lane': `var(--t-${color})` } as CSSProperties}
    >
      <BrainTile space={space} size={20} lamps={false} />
      <span className="lane-name">{space.name}</span>
      <div
        className="lane-parts"
        role="group"
        aria-label={t(`${space.name} に出すもの`, `What ${space.name} shows`)}
      >
        {toggles.map((part) => (
          <Button
            key={part.key}
            label={part.label}
            icon={<Icon name={part.icon} size={13} />}
            variant={part.on ? 'secondary' : 'ghost'}
            aria-pressed={part.on}
            disabled={disabled?.[part.key]}
            onClick={part.act}
          />
        ))}
      </div>
    </header>
  );
}
