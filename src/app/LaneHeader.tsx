import type { CSSProperties } from 'react';
import { brainAppearance } from '../domain/brains';
import { t } from '../domain/i18n';
import type { Space } from '../domain/types';
import { BrainTile } from './BrainTile';
import { Button, IconButton } from './controls';
import { Icon } from './Icon';
import { TerminalToggle } from './TerminalDrawer';
import type { LaneParts } from '../domain/lanes';
import { orderColumns, type ColumnKey } from '../domain/columns';

/**
 * A vault lane's header: the vault's mark and name, in its colour, and a button
 * each for its files, its page and its agents, shown or hidden on the spot, and one
 * for the terminal at the lane's foot.
 */
export function LaneHeader({
  space,
  parts,
  order,
  agentName,
  onFiles,
  onPage,
  onAgents,
  terminal,
  onTerminal,
  onClose,
}: {
  space: Space;
  parts: LaneParts;
  /** The order of the window's columns, which the buttons follow (ADR 102). */
  order: ColumnKey[];
  agentName: string;
  onFiles: () => void;
  onPage: () => void;
  onAgents: () => void;
  /** Whether the lane's terminal is open at its foot. */
  terminal: boolean;
  onTerminal: () => void;
  /** Closes the lane, while it has others beside it. */
  onClose?: () => void;
}) {
  const { color } = brainAppearance(space);
  const places = orderColumns(['files', 'page', 'main'], order);
  const toggles = [
    {
      column: 'files',
      key: 'files',
      label: t('ツリー', 'Files'),
      icon: 'folder',
      on: parts.files,
      act: onFiles,
    },
    {
      column: 'page',
      key: 'page',
      label: t('ページ', 'Page'),
      icon: 'file',
      on: parts.page,
      act: onPage,
    },
    {
      column: 'main',
      key: 'agents',
      label: t('エージェント', 'Agents'),
      icon: 'agent',
      on: parts.agents,
      act: onAgents,
    },
  ] as const;
  const inOrder = [...toggles].sort((a, b) => places.indexOf(a.column) - places.indexOf(b.column));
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
        {inOrder.map((part) => (
          <Button
            key={part.key}
            label={part.label}
            icon={<Icon name={part.icon} size={13} />}
            variant={part.on ? 'secondary' : 'ghost'}
            aria-pressed={part.on}
            title={part.key === 'agents' ? agentName : part.label}
            onClick={part.act}
          >
            <span className="lane-part-label">{part.label}</span>
          </Button>
        ))}
      </div>
      <TerminalToggle name={space.name} open={terminal} onToggle={onTerminal} />
      {onClose && (
        <IconButton
          label={t(`${space.name} のレーンを閉じる`, `Close the lane of ${space.name}`)}
          title={t('レーンを閉じる', 'Close the lane')}
          icon={<Icon name="close" size={15} />}
          onClick={onClose}
        />
      )}
    </header>
  );
}
