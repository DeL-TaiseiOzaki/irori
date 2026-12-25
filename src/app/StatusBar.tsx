import { memo } from 'react';
import { countLabel } from './display';
import type { GitStatus } from '../domain/git';
import type { Space } from '../domain/types';
import { sessionLaneWords } from '../domain/session-board';
import { appVersion } from './branding';
import { BrainTile } from './BrainTile';
import { Icon } from './Icon';
import { useLanguage } from './useLanguage';
import { useLaneCount, type BoardStore } from './useSessionBoard';
import { useWindowItems } from './useWindowItems';

/**
 * The current vault and workspace messages, plus agent activity across vaults:
 * the session board's 要対応 and 実行中, counted as its lanes count them.
 * The branch and version are optional (ADR 059).
 * Memoised: it re-renders for its own data, not for every keystroke in the editor.
 */
export const StatusBar = memo(function StatusBar({
  space,
  git,
  board,
  status,
  onAi,
}: {
  space?: Space;
  git?: GitStatus;
  board: BoardStore;
  /** The latest message about the workspace, such as a save or a move. */
  status: string;
  onAi: () => void;
}) {
  useLanguage();
  const shown = useWindowItems();
  const waiting = useLaneCount(board, 'attention');
  const running = useLaneCount(board, 'working');
  return (
    <footer className="status-bar chrome">
      {space && (
        <span className="status-item plain status-vault" title={space.name}>
          <BrainTile space={space} size={15} />
          <span>{space.name}</span>
        </span>
      )}
      {shown.branch && git?.available && git.branch && (
        <span className="status-item plain">
          <Icon name="branch" size={12} />
          {git.branch}
          {!!git.ahead && <span className="mono">↑{countLabel(git.ahead)}</span>}
          {!!git.behind && <span className="mono">↓{countLabel(git.behind)}</span>}
        </span>
      )}
      <span className="status-message" role="status" title={status || undefined}>
        {status}
      </span>
      {(running > 0 || waiting > 0) && (
        <button className="status-item ai-summary" onClick={onAi}>
          <Icon name="agent" size={13} />
          {waiting > 0 && (
            <span className="ai-count waiting">
              <i />
              {sessionLaneWords('attention')} {countLabel(waiting)}
            </span>
          )}
          {running > 0 && (
            <span className="ai-count">
              <i className="blink" />
              {sessionLaneWords('working')} {countLabel(running)}
            </span>
          )}
        </button>
      )}
      {shown.version && <span className="status-version">{appVersion}</span>}
    </footer>
  );
});
