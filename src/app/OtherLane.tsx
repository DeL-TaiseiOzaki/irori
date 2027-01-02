import { useMemo, type ReactNode } from 'react';
import { t } from '../domain/i18n';
import type { LaneParts } from '../domain/lanes';
import { orderColumns, type ColumnKey } from '../domain/columns';
import type { CloudConnection, Entry, Space } from '../domain/types';
import { LaneFiles, type Listing } from './BrainPanel';
import type { Explorer } from './EntryActions';
import { Button } from './controls';
import { Icon } from './Icon';
import { LaneHeader } from './LaneHeader';
import { PageFrame } from './PageFrame';
import { useResource } from './useResource';

const host = window.irori;
const noConnections: CloudConnection[] = [];

/**
 * A lane beside the focused one (ADR 089): its vault's files, the page its stage
 * shows, read as the vault has it, and its agents, which take instructions where
 * they are. A click on its files or page moves the focus, and the editor, here.
 */
export function OtherLane({
  space,
  parts,
  order,
  revision,
  locked,
  held,
  explorer,
  page,
  sandbox: kept,
  sandboxYields,
  onSandbox,
  agents,
  agentName,
  onParts,
  terminal,
  onTerminal,
  onFocus,
  onOpen,
  onClose,
}: {
  space: Space;
  parts: LaneParts;
  /** The order of the window's columns (ADR 102); its agents stand where the first does. */
  order: ColumnKey[];
  revision: number;
  locked: boolean;
  held: boolean;
  explorer?: Explorer;
  /** The page its focused stage column shows, read only. */
  page: ReactNode;
  /** The Sandbox of its session, while Sandboxes are on show; it stands under the page. */
  sandbox?: ReactNode;
  /** The lanes are too narrow for one that stands alone. */
  sandboxYields: boolean;
  onSandbox: () => void;
  /** Its agent columns. */
  agents: ReactNode;
  agentName: string;
  onParts: (parts: LaneParts) => void;
  /** Whether its terminal is open, at the lane's foot. */
  terminal: boolean;
  onTerminal: () => void;
  onFocus: () => void;
  onOpen: (space: Space, entry: Entry) => void;
  onClose: () => void;
}) {
  const rootsRead = useResource(() => host.entries(space.scopeId, ''), [space.scopeId], {
    refresh: revision,
  });
  const roots = useMemo<Listing | undefined>(
    () =>
      rootsRead.data || rootsRead.error
        ? { entries: rootsRead.data ?? [], error: rootsRead.error }
        : undefined,
    [rootsRead.data, rootsRead.error],
  );
  const connectionsRead = useResource(() => host.cloudConnections(space.scopeId), [space.scopeId], {
    refresh: revision,
    interval: space.host ? undefined : 5000,
  });
  // A lane never empties: the page comes back when the agents go, and the other way.
  const toggle = (part: keyof LaneParts) => {
    const next = { ...parts, [part]: !parts[part] };
    if (!next.page && !next.agents) next[part === 'page' ? 'agents' : 'page'] = true;
    onParts(next);
  };
  // With no page open there, its Sandbox stands alone.
  const pageOn = parts.page && (!!page || !kept || !parts.agents);
  const sandbox = pageOn || !sandboxYields ? kept : undefined;
  const places = orderColumns(['files', 'main', 'page'], order);
  const at = (column: ColumnKey) => ({ order: places.indexOf(column) });
  return (
    <section className="lane other-lane" aria-label={space.name} data-lane={space.scopeId}>
      <LaneHeader
        space={space}
        parts={{ ...parts, page: pageOn }}
        sandbox={!!sandbox}
        onSandbox={onSandbox}
        order={order}
        agentName={agentName}
        onFiles={() => toggle('files')}
        onPage={() => toggle('page')}
        onAgents={() => toggle('agents')}
        terminal={terminal}
        onTerminal={onTerminal}
        onClose={onClose}
      />
      <div className="lane-body">
        {parts.files && (
          <div className="lane-part lane-files-part" style={at('files')}>
            <LaneFiles
              space={space}
              roots={roots}
              revision={revision}
              connections={connectionsRead.data ?? noConnections}
              locked={locked}
              held={held}
              explorer={explorer}
              onOpen={onOpen}
            />
          </div>
        )}
        {(pageOn || sandbox) && (
          <div
            className={`lane-part lane-page-part${pageOn ? '' : ' sandbox-only'}`}
            style={at('page')}
          >
            <PageFrame
              shown={pageOn}
              sandbox={sandbox}
              page={
                <div
                  className="lane-page-paper"
                  onPointerDownCapture={(event) => {
                    if (!(event.target as HTMLElement).closest('button, a')) onFocus();
                  }}
                >
                  <div className="lane-page-bar">
                    <Button
                      label={t('ここで編集', 'Edit here')}
                      variant="ghost"
                      onClick={onFocus}
                    />
                  </div>
                  <div className="lane-page">
                    {page || (
                      <div
                        className="lane-hint"
                        role="img"
                        aria-label={t('ページ未選択', 'No page open')}
                      >
                        <Icon name="file" size={24} />
                      </div>
                    )}
                  </div>
                </div>
              }
            />
          </div>
        )}
        {parts.agents && (
          <div className={`lane-part lane-agents-part${pageOn ? '' : ' wide'}`} style={at('main')}>
            {agents}
          </div>
        )}
      </div>
    </section>
  );
}
