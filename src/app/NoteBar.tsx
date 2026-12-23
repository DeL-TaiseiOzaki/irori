import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Popover } from '@astryxdesign/core/Popover';
import { treeSection, type SchemaView } from '../domain/hidden-entries';
import type { Layer, Space } from '../domain/types';
import { t } from '../domain/i18n';
import { BrainTile } from './BrainTile';
import { knowledgeFolder, layerLabel } from '../domain/layers';
import { Icon, type IconName } from './Icon';
import { IconButton } from './controls';

const layerIcons: Record<Layer, IconName> = {
  schema: 'schema',
  Knowledge_Base: 'book',
  contents: 'cloud',
};

export type Crumb = { icon?: IconName; label: string; className?: string; title?: string };

/** A file's place as crumbs: its layer, then its folders; the layer's own root is not repeated. */
export function fileCrumbs(
  space: Space | undefined,
  layer: Layer,
  path: string,
  view?: SchemaView,
) {
  // Follow the visible tree in the location bar. File info still reports
  // the layer that governs operations on the file.
  const section = space && view ? treeSection(space, layer, path, view) : layer;
  const parts = path.split('/');
  const file = parts.pop()!.replace(/\.md$/i, '');
  const folders =
    layer === 'Knowledge_Base' && space && parts[0] === knowledgeFolder(space)
      ? parts.slice(1)
      : layer === 'contents' && space?.contents.includes(parts[0])
        ? parts.slice(1)
        : parts;
  const items: Crumb[] = [
    { icon: layerIcons[section], label: layerLabel(space, section), className: `layer ${section}` },
    ...folders.map((folder) => ({ label: folder, className: 'folder' })),
  ];
  return { items, here: file };
}

/** Where the stage is: the brain, then the trail to what is shown. */
export function Crumbs({
  space,
  items,
  here,
  hereIcon,
  onBrain,
}: {
  space?: Space;
  items: Crumb[];
  here?: string;
  /** An icon before the last crumb, such as the house of a brain's home. */
  hereIcon?: IconName;
  /** Shows the brain's home from its crumb. */
  onBrain?: () => void;
}) {
  const trail = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const nav = trail.current!;
    const observer = new ResizeObserver(() => setWidth(nav.clientWidth));
    observer.observe(nav);
    return () => observer.disconnect();
  }, []);
  // Folders that do not fit fold, from the top, into one ellipsis that names them: no
  // folder is cut to a letter, and the name keeps room for eight characters.
  const first = items.findIndex((item) => item.className === 'folder');
  const folders = items.filter((item) => item.className === 'folder').length;
  const key = [width, here, ...items.map((item) => item.label)].join('\n');
  const [fold, setFold] = useState({ key, count: 0 });
  const count = fold.key === key ? fold.count : 0;
  useLayoutEffect(() => {
    const nav = trail.current!;
    const name = nav.querySelector<HTMLElement>('.crumb.here .crumb-label');
    const room = name
      ? Math.min(name.scrollWidth, 8 * parseFloat(getComputedStyle(name).fontSize))
      : 0;
    if (count < folders && (nav.scrollWidth > nav.clientWidth || (name?.clientWidth ?? 0) < room))
      setFold({ key, count: count + 1 });
  }, [key, count, folders]);
  const shown = count
    ? [
        ...items.slice(0, first),
        {
          label: '…',
          className: 'folder',
          title: items
            .slice(first, first + count)
            .map((item) => item.label)
            .join(' / '),
        },
        ...items.slice(first + count),
      ]
    : items;
  return (
    <nav ref={trail} className="crumbs" aria-label={t('場所', 'Location')}>
      {space &&
        (onBrain ? (
          <button className="crumb brain" title={space.name} onClick={onBrain}>
            <BrainTile space={space} size={20} ring="stage" />
            <span className="crumb-label">{space.name}</span>
          </button>
        ) : (
          <span className="crumb brain" title={space.name}>
            <BrainTile space={space} size={20} ring="stage" />
            <span className="crumb-label">{space.name}</span>
          </span>
        ))}
      {shown.map((item, index) => (
        <span
          key={index}
          className={`crumb ${item.className ?? ''}`}
          title={item.title ?? item.label}
        >
          {(space || index > 0) && <Icon name="chevron" size={12} className="crumb-separator" />}
          {item.icon && <Icon name={item.icon} size={14} strokeWidth={1.9} />}
          <span className="crumb-label">{item.label}</span>
        </span>
      ))}
      {here && (
        <strong className="crumb here" aria-current="page" title={here}>
          <Icon name="chevron" size={12} className="crumb-separator" />
          {hereIcon && <Icon name={hereIcon} size={14} strokeWidth={1.9} />}
          <span className="crumb-label">{here}</span>
        </strong>
      )}
    </nav>
  );
}

/** A note's details: where it is, and which lines a person wrote. */
export function NoteInfo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover
      label={label}
      closeButtonLabel={t('閉じる', 'Close')}
      placement="below"
      alignment="end"
      width={320}
      className="note-info"
      content={children}
    >
      {(trigger) => <IconButton {...trigger} label={label} icon={<Icon name="info" size={16} />} />}
    </Popover>
  );
}

/** The note's other actions, each shown only where it applies. */
export function NoteMenu({ children }: { children: ReactNode }) {
  const label = t('その他', 'More');
  return (
    <DropdownMenu
      placement="below"
      alignment="end"
      renderTrigger={(trigger) => (
        <IconButton {...trigger} label={label} icon={<Icon name="more" size={16} />} />
      )}
    >
      {children}
    </DropdownMenu>
  );
}
