import { Badge } from '@astryxdesign/core/Badge';
import { useState, type ReactNode } from 'react';
import { hasLayer, kindName, kindWord, knowledgeFolder, layerLabel } from '../domain/layers';
import type { CloudConnection, Entry, Layer, Space } from '../domain/types';
import type { GitStatus } from '../domain/git';
import type { SkillSummary } from '../domain/skills';
import { agentNames } from '../domain/types';
import { categoryIcon, categoryName } from '../domain/brains';
import { classify } from '../domain/scopes';
import { t } from '../domain/i18n';
import { CreateMenu, type Explorer } from './EntryActions';
import { BrainTile } from './BrainTile';
import { Icon, type IconName } from './Icon';
import { Button, IconButton } from './controls';
import { SkillReach } from './SkillReach';
import { RemoteVaultPlace } from './RemoteHosts';
import { VaultRepositories } from './VaultRepositories';
import { useResource } from './useResource';
import { useHiddenFiles } from './useHiddenFiles';
import { shownEntries } from '../domain/hidden-entries';
import { countLabel, shortWhen } from './display';
import type { Listing } from './BrainPanel';

const host = window.irori;
const layerIcons: Record<Layer, IconName> = {
  schema: 'schema',
  Knowledge_Base: 'book',
  contents: 'cloud',
};
// A function so each state name is read in the language of the current render.
const changeNames = (): Record<string, string> => ({
  M: t('変更', 'Modified'),
  A: t('追加', 'Added'),
  D: t('削除', 'Deleted'),
  T: t('種別変更', 'Type changed'),
  '?': t('新規', 'New'),
  U: t('競合', 'Conflict'),
});

/**
 * Whether a home lists the knowledge folder's entries in place of the root's: while no
 * note or folder sits beside it. Notes a folder already had beside it keep their place
 * on the home, with the folder among them, as the tree shows them (#883); a file of
 * another kind there, such as a log a tool wrote, does not hide the folder's notes.
 */
export function knowledgeInFolder(space: Space, rootKnowledge: Entry[]) {
  const folder = knowledgeFolder(space);
  return (
    rootKnowledge.some((entry) => entry.path === folder && entry.directory) &&
    !rootKnowledge.some((entry) => entry.path !== folder && (entry.directory || entry.note))
  );
}

/** Folders before files, each by name, as a short list with the rest counted. */
export function firstEntries(entries: Entry[], limit: number) {
  const sorted = [...entries].sort(
    (a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name),
  );
  return { shown: sorted.slice(0, limit), more: Math.max(0, sorted.length - limit) };
}

/** A section of the home: a heading, a count and one action, then its rows. No box. */
function Card({
  layer,
  icon,
  title,
  count,
  action,
  className,
  children,
}: {
  layer?: Layer;
  icon?: IconName;
  title: string;
  count?: number;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`home-card ${layer ?? ''} ${className ?? ''}`}>
      <header>
        <Icon name={layer ? layerIcons[layer] : icon!} size={16} strokeWidth={1.9} />
        <h2>{title}</h2>
        {!!count && <Badge variant="neutral" label={countLabel(count)} />}
        <span className="home-card-space" />
        {action}
      </header>
      <div className="home-card-body">{children}</div>
    </section>
  );
}

function EntryRow({ entry, onOpen }: { entry: Entry; onOpen: (entry: Entry) => void }) {
  const content = (
    <>
      <Icon name={entry.directory ? 'folder' : 'file'} size={16} className="home-row-icon" />
      <span className="home-row-name" title={entry.name}>
        {entry.name}
      </span>
    </>
  );
  // Folders open in the brain panel's tree; a file opens on the stage.
  return entry.directory ? (
    <div className="home-row">{content}</div>
  ) : (
    <button className="home-row" onClick={() => onOpen(entry)}>
      {content}
    </button>
  );
}

/**
 * A vault's home, the stage before a note is open. It reads in one order: what
 * waits to be committed (the one thing to act on, shown only when there is
 * some), then the notes; the records, the Schema and the contents stay quiet
 * beside them (ADR 053).
 */
export function BrainHome({
  space,
  roots,
  git,
  connections,
  skills,
  schemaLayer,
  daily,
  locked,
  revision,
  onOpen,
  onDaily,
  onNewNote,
  explorer,
  onRefresh,
  onGraph,
  onConnect,
  onChanges,
  onMaterials,
  onSettings,
}: {
  space: Space;
  roots?: Listing;
  git?: GitStatus;
  connections: CloudConnection[];
  skills: SkillSummary[];
  /** The Schema card shows only with the vault agent (ADR 021). */
  schemaLayer: boolean;
  daily: boolean;
  /** Actions that change the brain wait (Git or a connection is in progress). */
  locked: boolean;
  revision: number;
  onOpen: (entry: Entry) => void;
  onDaily: () => void;
  onNewNote: () => void;
  explorer?: Explorer;
  onRefresh: () => void;
  onGraph: () => void;
  onConnect: () => void;
  onChanges: () => void;
  onMaterials: () => void;
  onSettings: () => void;
}) {
  const [reach, setReach] = useState(false);
  // A vault on an SSH host changes its files, settings and Git as any vault does, its
  // host answering for them (ADR 083-087).
  // The layers the vault has (ADR 070): one left out has no card and no action here.
  const notes = hasLayer(space, 'Knowledge_Base');
  const hiddenFiles = useHiddenFiles();
  const rootKnowledge = shownEntries(
    roots?.entries.filter((entry) => entry.layer === 'Knowledge_Base') ?? [],
    hiddenFiles,
    space,
  );
  const knowledgeRoot = notes && knowledgeInFolder(space, rootKnowledge);
  const knowledgeRead = useResource(
    () => host.entries(space.scopeId, knowledgeFolder(space)),
    [space.scopeId, knowledgeFolder(space)],
    { enabled: !!knowledgeRoot, refresh: revision },
  );
  const history = useResource(() => host.knowledgeHistory(space.scopeId), [space.scopeId], {
    refresh: revision,
  });
  // The instruction files first; the skills have their own row below.
  const schemaEntries = shownEntries(
    (roots?.entries ?? []).filter((entry) => entry.layer === 'schema' && entry.path !== '.agents'),
    hiddenFiles,
    space,
  ).sort((a, b) => Number(a.directory) - Number(b.directory) || a.name.localeCompare(b.name));
  const schema = { shown: schemaEntries.slice(0, 6), more: Math.max(0, schemaEntries.length - 6) };
  // When Schema has no card, keep its loose files (such as .env) reachable
  // from home too. Folders are browsed in the tree.
  const rootFiles = firstEntries(
    schemaEntries.filter((entry) => !entry.directory),
    6,
  );
  const knowledge = firstEntries(
    knowledgeRoot ? shownEntries(knowledgeRead.data ?? [], hiddenFiles, space) : rootKnowledge,
    8,
  );
  const runs = [...(history.data?.runs ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 3);
  const changes = git?.available ? git.changes : [];
  // Past the status's list, the rest are counted (#915).
  const changeCount = changes.length + (git?.available ? (git.omitted ?? 0) : 0);
  const category = categoryName(space.category);
  // One solid button on the home: committing while there are changes, else
  // today's note where daily notes are on, else the creation menu.
  const primary = changes.length ? 'commit' : daily ? 'daily' : 'create';
  return (
    <div className="brain-home">
      <header className="home-header">
        <BrainTile space={space} size={44} ring="stage" />
        <div className="home-title">
          <h1>
            <span className="home-name" title={space.name}>
              {space.name}
            </span>
            <IconButton
              className="home-edit"
              label={t(`${kindWord(space)} の設定`, `${kindWord(space)} settings`)}
              icon={<Icon name="penLine" size={15} />}
              disabled={locked}
              onClick={onSettings}
            />
          </h1>
          <div className="home-meta">
            {/* What the layers make it (ADR 078). */}
            <span className="home-kind">{kindName(space)}</span>
            <i />
            {space.host && (
              <>
                <RemoteVaultPlace space={space} />
                <i />
              </>
            )}
            {space.category && (
              <>
                <span>
                  <Icon name={categoryIcon(space.category)} size={14} />
                  {category}
                </span>
                <i />
              </>
            )}
            {git?.available && git.branch && (
              <>
                <span>
                  <Icon name="branch" size={14} />
                  {git.branch}
                  {/* Only a difference from the remote is worth a mark. */}
                  {!!git.ahead && <span className="mono">↑{countLabel(git.ahead)}</span>}
                  {!!git.behind && <span className="mono">↓{countLabel(git.behind)}</span>}
                </span>
                <i />
              </>
            )}
            <span className="mono home-path" title={space.root}>
              <bdi>{space.root}</bdi>
            </span>
          </div>
        </div>
        <div className="home-actions">
          {daily && notes && (
            <Button
              className={primary === 'daily' ? 'home-button' : undefined}
              variant={primary === 'daily' ? 'primary' : 'secondary'}
              size="md"
              label={t('今日のノート', "Today's note")}
              icon={<Icon name="calendar" size={15} />}
              disabled={locked}
              onClick={onDaily}
            />
          )}
          <CreateMenu
            home={primary === 'create' ? 'primary' : 'secondary'}
            label={t('新規作成', 'New')}
            explorer={locked ? undefined : explorer}
            directory={notes ? knowledgeFolder(space) : ''}
            onNewNote={notes ? onNewNote : undefined}
          />
        </div>
      </header>
      <div className="home-body">
        <div className="home-main">
          {changes.length > 0 && (
            <Card
              icon="branch"
              title={t('変更', 'Changes')}
              count={changeCount}
              className="home-changes"
              action={
                <Button
                  variant="primary"
                  label={t('確認してコミット', 'Review and commit')}
                  disabled={locked}
                  onClick={onChanges}
                />
              }
            >
              {changes.slice(0, 6).map((change) => {
                const state = change.conflict
                  ? 'U'
                  : change.index !== ' ' && change.index !== '?'
                    ? change.index
                    : change.worktree;
                return (
                  <button
                    key={change.path}
                    className="home-row"
                    disabled={locked}
                    onClick={onChanges}
                  >
                    <Icon
                      name={layerIcons[classify(space, change.path)]}
                      size={15}
                      className={`home-row-icon layer ${classify(space, change.path)}`}
                    />
                    <span className="home-row-name mono home-path" title={change.path}>
                      <bdi>{change.path}</bdi>
                    </span>
                    <span className={`home-state state-${state === '?' ? 'new' : state}`}>
                      {changeNames()[state] ?? t('変更', 'Modified')}
                    </span>
                  </button>
                );
              })}
              {changeCount > 6 && (
                <small className="home-more">
                  {t(`ほか ${changeCount - 6} 件`, `${changeCount - 6} more`)}
                </small>
              )}
            </Card>
          )}
          {notes && (
            <Card
              layer="Knowledge_Base"
              title={layerLabel(space, 'Knowledge_Base')}
              action={
                <>
                  <VaultRepositories space={space} connections={connections} />
                  <Button
                    variant="ghost"
                    label={t('オントロジー', 'Ontology')}
                    icon={<Icon name="graph" size={14} />}
                    disabled={locked}
                    onClick={onGraph}
                  />
                </>
              }
            >
              {knowledge.shown.map((entry) => (
                <EntryRow key={entry.path} entry={entry} onOpen={onOpen} />
              ))}
              {!knowledge.shown.length && <small className="home-more">—</small>}
              {knowledge.more > 0 && (
                <small className="home-more">
                  {t(`ほか ${knowledge.more} 件`, `${knowledge.more} more`)}
                </small>
              )}
            </Card>
          )}
        </div>
        <aside className="home-aside">
          {git && !git.available && <p className="home-git-note">{git.detail}</p>}
          <Card
            icon="archive"
            title={t('実行の記録', 'Run records')}
            action={
              <Button
                variant="ghost"
                label={t('資料と成果物', 'Materials and outputs')}
                endIcon={<Icon name="arrow" size={13} />}
                onClick={onMaterials}
              />
            }
          >
            {runs.map((run) => (
              <button key={run.id} className="home-row" onClick={onMaterials}>
                <Icon name="agent" size={15} className="home-row-icon agent" />
                <span className="home-run-agent">{agentNames[run.agent]}</span>
                <span className="mono home-run-date">{shortWhen(run.createdAt)}</span>
                <span className="home-card-space" />
                <span
                  className={`home-outcome ${run.outcome ?? 'unknown'}`}
                  aria-label={
                    run.outcome === 'completed'
                      ? t('完了', 'Completed')
                      : run.outcome === 'cancelled'
                        ? t('停止', 'Stopped')
                        : run.outcome === 'failed'
                          ? t('失敗', 'Failed')
                          : t('不明', 'Unknown')
                  }
                  title={run.outcome === 'completed' ? t('完了', 'Completed') : undefined}
                >
                  <Icon name={run.outcome === 'completed' ? 'checkCircle' : 'clock'} size={13} />
                  {run.outcome === 'completed'
                    ? null
                    : run.outcome === 'cancelled'
                      ? t('停止', 'Stopped')
                      : run.outcome === 'failed'
                        ? t('失敗', 'Failed')
                        : '—'}
                </span>
              </button>
            ))}
            {!runs.length && <small className="home-more">—</small>}
          </Card>
          {!schemaLayer && rootFiles.shown.length > 0 && (
            <Card icon="folder" title={t('vault のルート', 'Vault root')}>
              {rootFiles.shown.map((entry) => (
                <EntryRow key={entry.path} entry={entry} onOpen={onOpen} />
              ))}
              {rootFiles.more > 0 && (
                <small className="home-more">
                  {t('ほか ' + rootFiles.more + ' 件', rootFiles.more + ' more')}
                </small>
              )}
            </Card>
          )}
          {schemaLayer && (
            <Card
              layer="schema"
              title="Schema"
              action={
                <IconButton
                  label={t('エクスプローラーを更新', 'Refresh explorer')}
                  icon={<Icon name="refresh" size={15} />}
                  onClick={onRefresh}
                />
              }
            >
              {schema.shown.map((entry) => (
                <EntryRow key={entry.path} entry={entry} onOpen={onOpen} />
              ))}
              {schema.more > 0 && (
                <small className="home-more">
                  {t(`ほか ${schema.more} 件`, `${schema.more} more`)}
                </small>
              )}
              <div className="home-row home-skills-row">
                <Icon name="skill" size={16} className="home-row-icon" />
                <span className="home-row-name">{t('スキル', 'Skills')}</span>
                <Button
                  variant="ghost"
                  label={t('到達確認', 'Check reach')}
                  icon={<Icon name="checkCircle" size={13} />}
                  onClick={() => setReach(true)}
                />
              </div>
              <div className="home-skills">
                {skills.length ? (
                  skills.map((skill) => (
                    <span key={skill.name} className="home-skill">
                      {skill.name}
                    </span>
                  ))
                ) : (
                  <small className="home-more">—</small>
                )}
              </div>
            </Card>
          )}
          {hasLayer(space, 'contents') && (
            <Card
              layer="contents"
              title={layerLabel(space, 'contents')}
              action={
                <Button
                  variant="ghost"
                  label={t('接続', 'Connect')}
                  icon={<Icon name="cloudConnect" size={14} />}
                  disabled={locked}
                  onClick={onConnect}
                />
              }
            >
              {connections.map((connection) => (
                <div key={connection.mountId} className="home-drive">
                  <div className="home-drive-name">
                    <Icon
                      name={
                        connection.provider === 'github'
                          ? 'branch'
                          : connection.provider === 'local'
                            ? 'folder'
                            : 'cloud'
                      }
                      size={16}
                    />
                    <span>{connection.name}</span>
                  </div>
                  <div className="home-drive-meta">
                    {connection.state !== 'mounted' ? (
                      <span>{connection.detail ?? t('未接続', 'Not connected')}</span>
                    ) : connection.writable ? (
                      <span>
                        <Icon name="penLine" size={12} strokeWidth={2} />
                        {t('編集可', 'Editable')}
                      </span>
                    ) : (
                      <span>
                        <Icon name="lock" size={12} strokeWidth={2} />
                        {t('読み取り専用', 'Read-only')}
                      </span>
                    )}
                  </div>
                </div>
              ))}
              {!connections.length && <small className="home-more">—</small>}
            </Card>
          )}
        </aside>
      </div>
      {reach && <SkillReach scopeId={space.scopeId} onClose={() => setReach(false)} />}
    </div>
  );
}
