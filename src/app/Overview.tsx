import { EmptyState } from '@astryxdesign/core/EmptyState';
import { useState, type ReactNode } from 'react';
import {
  Group as PaneGroup,
  Panel as Pane,
  Separator as PaneSeparator,
} from 'react-resizable-panels';
import type { IroriFrame } from '../domain/workspace-tabs';
import type { AgentId, Space, WorkspaceProfile } from '../domain/types';
import { t } from '../domain/i18n';
import { scopeRevision, type ScopeRevisions } from '../domain/revisions';
import { useSidePane } from './usePanelLayout';
import { Icon } from './Icon';
import { Button, IconButton } from './controls';
import type { BoardStore } from './useSessionBoard';
import { shortcut } from './shortcuts';
import type { YourAi } from '../domain/you';
import { routineOwners, RoutinesView } from './RoutinesView';
import type { RunRoutine } from '../domain/routines';
import './overview.css';

/** The least room of the dialogue, of the frame right of it and of the page of routines. */
const dialogueMinimum = 300;
const frameMinimum = 320;
const routinesMinimum = 340;
const sessionsWidth = 280;
const frameWidth = 380;

/**
 * irori mode (ADR 113 decision 6): the column of sessions, one dialogue with the agent of
 * the session chosen, and a right frame for the files or the web pages. The routines page
 * takes the frame's part, with the same column and dialogue beside it.
 */
export function Overview({
  routines,
  scene,
  workspace,
  spaces,
  revisions,
  you,
  board,
  sessions,
  dialogue,
  dialogueShown,
  onToggleDialogue,
  frame,
  onToggleFrame,
  files,
  web,
  onAskYou,
  onShowConversation,
  routineChoices,
  onError,
}: {
  routines: boolean;
  /** Moving between irori mode and a vault is a zoom. */
  scene?: 'leave' | 'return';
  workspace: WorkspaceProfile;
  spaces: Space[];
  revisions: ScopeRevisions;
  you?: YourAi;
  /** The session board's store, which knows what each conversation waits for (ADR 069). */
  board: BoardStore;
  /** The column of sessions, while it is on the window. */
  sessions?: ReactNode;
  /** One conversation, with the irori agent or with a vault's. */
  dialogue: ReactNode;
  /** Beside the routines the dialogue can be put away; irori mode is that dialogue. */
  dialogueShown: boolean;
  onToggleDialogue: () => void;
  /** What the right frame shows; it is closed without one. */
  frame?: IroriFrame;
  onToggleFrame: (frame: IroriFrame) => void;
  files: ReactNode;
  web: ReactNode;
  /** Puts words in the irori agent's box, in a new conversation. */
  onAskYou: (text: string) => void;
  /** Shows a conversation of a routine's step in the dialogue. */
  onShowConversation: (scopeId: string, id: string | null, agent: AgentId) => void;
  routineChoices: () => RunRoutine['agents'];
  onError: (error: unknown) => void;
}) {
  const [routineSheet, setRoutineSheet] = useState<'secrets' | 'create'>();
  const talking = !routines || dialogueShown;
  const framed = !routines && !!frame;
  const column = useSidePane('irori-sessions', !!sessions, sessionsWidth);
  const beside = useSidePane('irori-frame', framed, frameWidth);
  const agents = useSidePane('irori-routines-dialogue', routines && talking, frameWidth);
  const keyHint = (words: string, key: string) =>
    t(`${words}（${shortcut(`Shift+${key}`)}）`, `${words} (${shortcut(`Shift+${key}`)})`);
  const frameToggle = (kind: IroriFrame, label: string, icon: 'folderOpen' | 'web') => {
    const on = frame === kind;
    const words = on
      ? t(`${label} を隠す`, `Hide ${label}`)
      : t(`${label} を表示`, `Show ${label}`);
    // The key closes what is open and opens the files.
    return (
      <Button
        label={label}
        title={(frame ? on : kind === 'files') ? keyHint(words, 'P') : words}
        icon={<Icon name={icon} size={14} />}
        variant={on ? 'secondary' : 'ghost'}
        aria-pressed={on}
        onClick={() => onToggleFrame(kind)}
      />
    );
  };
  return (
    <div
      className={`overview chrome ${routines ? 'routines' : ''} ${scene ? `level-${scene}` : ''}`}
      inert={scene === 'leave'}
    >
      <header className="overview-header">
        <h1>{routines ? t('ルーティン', 'Routines') : 'irori mode'}</h1>
        <span className="overview-sub">
          {workspace.name} ·{' '}
          {t(`${spaces.length} vault`, `${spaces.length} vault${spaces.length === 1 ? '' : 's'}`)}
        </span>
        <span className="overview-space" />
        {routines ? (
          <>
            <Button
              label={t('irori agent に頼む', 'Ask the irori agent')}
              icon={<Icon name="agent" size={14} />}
              onClick={() => onAskYou(t('ルーティンを作って：', 'Write a routine: '))}
            >
              <span className="overview-label">
                {t('irori agent に頼む', 'Ask the irori agent')}
              </span>
            </Button>
            <Button
              label={t('シークレット', 'Secrets')}
              icon={<Icon name="lock" size={14} />}
              onClick={() => setRoutineSheet('secrets')}
            >
              <span className="overview-label">{t('シークレット', 'Secrets')}</span>
            </Button>
            <Button
              label={t('新しいルーティン', 'New routine')}
              icon={<Icon name="plus" size={14} />}
              disabled={!routineOwners(you, spaces).length}
              onClick={() => setRoutineSheet('create')}
            >
              <span className="overview-label">{t('新しいルーティン', 'New routine')}</span>
            </Button>
            <IconButton
              label={t('エージェント', 'Agents')}
              title={keyHint(
                dialogueShown
                  ? t('エージェントを隠す', 'Hide the agents')
                  : t('エージェントを表示', 'Show the agents'),
                'A',
              )}
              icon={<Icon name="agent" size={15} />}
              variant={dialogueShown ? 'secondary' : 'ghost'}
              aria-pressed={dialogueShown}
              onClick={onToggleDialogue}
            />
          </>
        ) : (
          !!spaces.length && (
            <>
              {frameToggle('files', t('ファイル', 'Files'), 'folderOpen')}
              {frameToggle('web', 'Web', 'web')}
            </>
          )
        )}
      </header>
      {!routines && !spaces.length ? (
        <div className="overview-empty">
          <EmptyState
            headingLevel={2}
            title={t(
              'このワークスペースに vault がありません。',
              'This workspace has no vault yet.',
            )}
          />
        </div>
      ) : (
        <PaneGroup
          className="overview-panes"
          orientation="horizontal"
          onLayoutChanged={column.onLayoutChanged}
        >
          {sessions && (
            <>
              <Pane
                id="sessions"
                className="session-board-pane"
                {...column.pane}
                minSize={212}
                maxSize={420}
              >
                {sessions}
              </Pane>
              <PaneSeparator
                className="island-handle"
                aria-label={t('セッションの幅', 'Sessions width')}
              />
            </>
          )}
          <Pane
            id="work"
            minSize={
              routines
                ? routinesMinimum + (talking ? dialogueMinimum : 0)
                : dialogueMinimum + (framed ? frameMinimum : 0)
            }
          >
            <PaneGroup
              orientation="horizontal"
              onLayoutChanged={(routines ? agents : beside).onLayoutChanged}
            >
              {routines && (
                <Pane
                  key="routines"
                  id="routines"
                  className="overview-routines"
                  minSize={routinesMinimum}
                >
                  <RoutinesView
                    workspaceId={workspace.id}
                    spaces={spaces}
                    you={you}
                    revision={scopeRevision(revisions, you?.id)}
                    sessions={board}
                    sheet={routineSheet}
                    onCloseSheet={() => setRoutineSheet(undefined)}
                    choices={routineChoices}
                    onOpenConversation={({ scopeId, conversationId, agent }) =>
                      onShowConversation(scopeId, conversationId ?? null, agent)
                    }
                    onError={onError}
                  />
                </Pane>
              )}
              {routines && talking && (
                <PaneSeparator
                  key="dialogue-handle"
                  className="island-handle"
                  aria-label={t('エージェントの幅', 'Agents width')}
                />
              )}
              {talking && (
                <Pane
                  key="dialogue"
                  id="dialogue"
                  className="dock-column-pane"
                  {...(routines && agents.pane)}
                  minSize={dialogueMinimum}
                >
                  {dialogue}
                </Pane>
              )}
              {framed && (
                <PaneSeparator
                  key="frame-handle"
                  className="island-handle"
                  aria-label={t('右の枠の幅', 'Right frame width')}
                />
              )}
              {framed && (
                <Pane
                  key="frame"
                  id="frame"
                  className="overview-frame"
                  {...beside.pane}
                  minSize={frameMinimum}
                >
                  {frame === 'files' ? files : web}
                </Pane>
              )}
            </PaneGroup>
          </Pane>
        </PaneGroup>
      )}
    </div>
  );
}
