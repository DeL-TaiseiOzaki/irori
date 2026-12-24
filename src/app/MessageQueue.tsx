import { agentAccessLabel } from '../domain/agent-access';
import type { QueuedMessage } from '../domain/conversation';
import { t } from '../domain/i18n';
import { runStateWords } from '../domain/run-state';
import type { AgentAccess, AgentId } from '../domain/types';
import { Icon } from './Icon';
import './message-queue.css';

/** The access a send runs with. Full access stays in view, as in a column's settings (ADR 059 D5). */
export function AccessWords({ agent, access }: { agent: AgentId; access?: AgentAccess }) {
  const full = access === 'full-access';
  const label = agentAccessLabel(agent, access);
  return (
    <span className={`access-words ${full ? 'full' : ''}`} title={label}>
      {full && <Icon name="shield" size={13} />}
      {label}
    </span>
  );
}

/**
 * The instructions that wait in a conversation, in the order they run, each with the access it
 * runs with: above the composer that sends to that conversation, in a column and in irori mode,
 * since a send lets a held queue go on, oldest first (ADR 034).
 */
export function MessageQueue({
  agent,
  items,
  held,
  busy,
  onCancel,
  onResume,
  onSendNow,
  sendNowBlocked,
}: {
  agent: AgentId;
  items: readonly QueuedMessage[];
  /** Nothing sends it until the person does (`queueHeld`). */
  held: boolean;
  /** A send or a change of the queue is under way. */
  busy: boolean;
  onCancel: (item: QueuedMessage) => void;
  onResume: () => void;
  /** Sends one ahead of the others; only the conversation's own column does. */
  onSendNow?: (item: QueuedMessage) => void;
  sendNowBlocked?: boolean;
}) {
  if (!items.length) return null;
  return (
    <div
      className={`message-queue ${held ? 'held' : ''}`}
      role="group"
      aria-label={t('送信待ち', 'Pending send')}
    >
      <strong>
        <Icon name="clock" size={13} />
        {runStateWords(held ? 'paused' : 'queued', items.length)}
      </strong>
      <div className="message-queue-list">
        {items.map((item, index) => (
          <div key={item.id}>
            <span className="message-queue-prompt" title={item.prompt}>
              {item.prompt}
            </span>
            <AccessWords agent={agent} access={item.access} />
            {onSendNow && (
              <button
                type="button"
                className="queue-now"
                disabled={busy || sendNowBlocked}
                aria-label={t(
                  `送信待ち ${index + 1} を今すぐ送る`,
                  `Send now, pending instruction ${index + 1}`,
                )}
                onClick={() => onSendNow(item)}
              >
                {t('今すぐ送る', 'Send now')}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              aria-label={t(
                `送信待ち ${index + 1} を取消`,
                `Cancel pending instruction ${index + 1}`,
              )}
              onClick={() => onCancel(item)}
            >
              {t('取消', 'Cancel')}
            </button>
          </div>
        ))}
      </div>
      {held && (
        <button type="button" className="queue-resume" disabled={busy} onClick={onResume}>
          {t('送信を再開', 'Resume sending')}
        </button>
      )}
    </div>
  );
}
