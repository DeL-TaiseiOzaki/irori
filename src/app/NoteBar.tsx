import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Popover } from '@astryxdesign/core/Popover';
import { treeSection, type SchemaView } from '../domain/hidden-entries';
import type { Layer, Space } from '../domain/types';
import { t } from '../domain/i18n';
import { insideSandbox } from '../domain/paths';
import { BrainTile } from './BrainTile';
import { knowledgeFolder, layerLabel } from '../domain/layers';
import { Icon, type IconName } from './Icon';
import { PageMark } from './PageMark';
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
  // A task's Sandbox is a part of its own, wherever the vault keeps it (ADR 112).
  const sandboxed = insideSandbox(path);
  if (sandboxed) {
    const folders = sandboxed.split('/');
    const here = folders.pop()!.replace(/\.md$/i, '');
    const items: Crumb[] = [
      { icon: 'sandbox', label: 'Sandbox', className: 'layer' },
      ...folders.map((folder) => ({ label: folder, className: 'folder' })),
    ];
    return { items, here };
  }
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
  hereMark,
  onBrain,
}: {
  space?: Space;
  items: Crumb[];
  here?: string;
  /** An icon before the last crumb, such as the house of a brain's home. */
  hereIcon?: IconName;
  /** The page's own icon before its name (ADR 104). */
  hereMark?: string;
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
  // While the trail does not fit or the name is cut, the rest gives way first, a step
  // at a time: the vault's name (its tile stays), the names of the crumbs with an icon
  // (the icons stay), and the folders from the top into one ellipsis that names them.
  // All that comes before the name goes last, only to keep eight of its characters.
  const first = items.findIndex((item) => item.className === 'folder');
  const folders = items.filter((item) => item.className === 'folder').length;
  const named = items.filter((item) => item.icon).length;
  const steps = (space ? 1 : 0) + named + folders + 1;
  const key = [width, space?.name, here, ...items.map((item) => item.label)].join('\n');
  const [fit, setFit] = useState({ key, level: 0 });
  const level = fit.key === key ? fit.level : 0;
  useLayoutEffect(() => {
    const nav = trail.current!;
    const name = nav.querySelector<HTMLElement>('.crumb.here .crumb-label');
    const room = !name
      ? 0
      : level < steps - 1
        ? name.scrollWidth
        : Math.min(name.scrollWidth, 8 * parseFloat(getComputedStyle(name).fontSize));
    if (level < steps && (nav.scrollWidth > nav.clientWidth || (name?.clientWidth ?? 0) < room))
      setFit({ key, level: level + 1 });
  }, [key, level, steps]);
  const vaultBare = !!space && level > 0;
  const bare = Math.max(0, level - (space ? 1 : 0));
  const count = Math.min(folders, Math.max(0, bare - named));
  const alone = bare > named + folders;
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
  const before = [space?.name, ...items.map((item) => item.label)].filter(Boolean).join(' / ');
  // A name that gives way still names itself to the pointer and to a screen reader.
  const label = (text: string, visible: boolean) => (
    <span className={visible ? 'crumb-label' : 'sr-only'}>{text}</span>
  );
  let icons = 0;
  return (
    <nav ref={trail} className="crumbs" aria-label={t('場所', 'Location')}>
      {alone ? (
        <span className="sr-only">{before}</span>
      ) : (
        <>
          {space &&
            (onBrain ? (
              <button className="crumb brain" title={space.name} onClick={onBrain}>
                <BrainTile space={space} size={20} ring="stage" />
                {label(space.name, !vaultBare)}
              </button>
            ) : (
              <span className="crumb brain" title={space.name}>
                <BrainTile space={space} size={20} ring="stage" />
                {label(space.name, !vaultBare)}
              </span>
            ))}
          {shown.map((item, index) => (
            <span
              key={index}
              className={`crumb ${item.className ?? ''}`}
              title={item.title ?? item.label}
            >
              {(space || index > 0) && (
                <Icon name="chevron" size={12} className="crumb-separator" />
              )}
              {item.icon && <Icon name={item.icon} size={14} strokeWidth={1.9} />}
              {label(item.label, !item.icon || ++icons > bare)}
            </span>
          ))}
        </>
      )}
      {here && (
        <strong
          className="crumb here"
          aria-current="page"
          title={alone ? [before, here].filter(Boolean).join(' / ') : here}
        >
          {!alone && <Icon name="chevron" size={12} className="crumb-separator" />}
          {hereIcon && <Icon name={hereIcon} size={14} strokeWidth={1.9} />}
          {hereMark && <PageMark icon={hereMark} name={here} />}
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
      // Every action in sight, as in the tree's menus: only the window bounds the menu.
      menuMaxHeight={screen.availHeight}
      renderTrigger={(trigger) => (
        <IconButton {...trigger} label={label} icon={<Icon name="more" size={16} />} />
      )}
    >
      {children}
    </DropdownMenu>
  );
}
