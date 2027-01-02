import { useEffect, useRef, useState } from 'react';
import {
  agentIds,
  agentNames,
  type AgentAccess,
  type AgentId,
  type AgentInfo,
  type Space,
  type StartRun,
  type WorkspaceProfile,
} from '../domain/types';
import { agentAccessOptions, conversationAccess } from '../domain/agent-access';
import { vaultModelFor, vaultModelKey } from '../domain/agent-effort';
import { promptLimit } from '../domain/conversation';
import { homeDraft } from '../domain/drafts';
import { kindName } from '../domain/layers';
import { ownAccount } from '../domain/providers';
import type { YourAi } from '../domain/you';
import { t } from '../domain/i18n';
import {
  attachedOnly,
  AttachButton,
  ComposerAttachments,
  DictateButton,
  useAttachments,
} from './Attachments';
import { BrainTile } from './BrainTile';
import { useCliAccounts } from './cli-accounts';
import { useCommandMenu } from './CommandMenu';
import {
  chooseVaultModels,
  chooseYourAi,
  currentYourAi,
  useDeviceSettings,
} from './device-settings';
import { sendOnEnter } from './display';
import { ErrorMessage, errorText } from './ErrorMessage';
import { Icon } from './Icon';
import { RunSettings } from './RunSettings';
import { useAction } from './useAction';
import { useChoice } from './useChoice';
import { useDraft } from './useDraft';
import { usePromptPaste } from './usePromptPaste';
import { useResource } from './useResource';
import { useWindowItems } from './useWindowItems';

const host = window.irori;

/** A new session as the box asks for it; its workspace and its conversation come after. */
export interface NewSession extends Omit<StartRun, 'scopeId' | 'conversationId' | 'workspace'> {
  /** Whose it is: the irori agent's, or a vault's own agent's. */
  owner: 'irori' | 'vault';
  /** The vaults it is about, as chosen; none for the whole workspace. */
  vaults: string[];
}

/**
 * The box that begins a session (ADR 113 decisions 2 and 3): the agent column's composer,
 * with the vaults chosen under it in the place of a note. With one vault the session is
 * what the panel beside that vault's page has; otherwise it is the irori agent's, and
 * where it works is asked here.
 */
export function HomeComposer({
  you,
  infos,
  workspace,
  members,
  chosen,
  vaultAgent,
  agentAccess,
  agentFor,
  onAgent,
  onUnchoose,
  onStart,
}: {
  you?: YourAi;
  infos: AgentInfo[];
  /** Where it goes: the workspace of the vaults chosen, or the one used last. */
  workspace?: WorkspaceProfile;
  /** That workspace's vaults that are here. */
  members: Space[];
  chosen: Space[];
  vaultAgent: boolean;
  agentAccess: AgentAccess;
  agentFor: (scopeId: string) => AgentId;
  onAgent: (scopeId: string, agent: AgentId) => void;
  onUnchoose: (scopeId: string) => void;
  /** Starts it and goes there; what it throws is said here, and nothing typed is lost. */
  onStart: (session: NewSession) => Promise<void>;
}) {
  const shown = useWindowItems();
  const { vaultModels } = useDeviceSettings();
  const { busy, error, setError, run } = useAction();
  const report = (reason: unknown) => setError(errorText(reason));
  const [yours, chooseYours] = useChoice(currentYourAi, chooseYourAi, report);
  const only = chosen.length === 1 ? chosen[0] : undefined;
  const vault = vaultAgent ? only : undefined;
  const irori = !vault;
  const scopeId = vault?.scopeId ?? you?.id;
  const agent = vault ? agentFor(vault.scopeId) : yours.agent;
  const key = you && homeDraft(you.id);
  const composer = useDraft(key ?? null);
  const prompt = composer.text;
  const attachments = useAttachments(report, key && JSON.stringify(key));
  const paste = usePromptPaste(prompt, key?.scopeId);
  const field = useRef<HTMLTextAreaElement>(null);

  // What is chosen here for the next session alone goes with whose it is.
  const of = [scopeId, agent, irori ? workspace?.id : ''].join('\n');
  const [own, setOwn] = useState<{ of: string; access?: AgentAccess; account?: string }>({ of });
  const choice = own.of === of ? own : { of };
  const access = conversationAccess(agent, choice.access, undefined, agentAccess, irori);
  // A vault on an SSH host runs its host's CLI, which has its own account alone.
  const deviceAccounts = useCliAccounts(agent);
  const accounts = vault?.host ? [] : deviceAccounts;
  // The host names the account a new conversation there begins with (ADR 115 decision 12).
  const begins = useResource(
    async () => {
      const id = await host.createConversation(scopeId!, agent, workspace?.id);
      return (await host.agentConversation(scopeId!, agent, id, workspace?.id)).account ?? '';
    },
    [of],
    { enabled: accounts.length > 0 && !!scopeId && !!workspace },
  );
  const account = choice.account ?? begins.data ?? '';
  const start = vault
    ? vaultModelFor(vaultModels, vault.scopeId, agent)
    : { model: yours.models[agent], effort: yours.efforts?.[agent] };
  const model = start.model ?? '';
  const effort = start.effort ?? '';
  function chooseRun(next: { model: string; effort: string }) {
    if (vault)
      return void chooseVaultModels({
        [vaultModelKey(vault.scopeId, agent)]: {
          recent: { model: next.model || undefined, effort: next.effort || undefined },
        },
      }).catch(report);
    const models = { ...yours.models };
    const efforts = { ...yours.efforts };
    if (next.model) models[agent] = next.model;
    else delete models[agent];
    if (next.effort) efforts[agent] = next.effort;
    else delete efforts[agent];
    chooseYours({ ...yours, models, efforts });
  }

  const offered = chosen.length ? chosen : members;
  const [center, setCenter] = useState('');
  const centerId = only?.scopeId ?? (offered.some((item) => item.scopeId === center) ? center : '');
  const commandMenu = useCommandMenu({
    scopeId,
    agentFolder: irori ? you?.root : undefined,
    agent,
    account: accounts.some((entry) => entry.id === account) ? account : '',
    prompt,
    setPrompt: composer.setText,
    field,
  });
  // The page opens on the box, unless the focus is somewhere already.
  useEffect(() => {
    if (composer.ready && document.activeElement === document.body) field.current?.focus();
  }, [composer.ready]);

  const info = infos.find((item) => item.id === agent);
  const cliReady = !!vault?.host || info?.available === true;
  const sendable = !!prompt.trim() || (attachments.refs.length > 0 && !attachments.pending);
  const canSend =
    !!scopeId &&
    (!!workspace || chosen.length > 0) &&
    composer.ready &&
    !composer.error &&
    !busy &&
    cliReady &&
    !attachments.pending &&
    sendable;
  async function send() {
    if (!canSend) return;
    await run(async () => {
      if (!(await composer.flush())) return;
      const revision = composer.snapshot().record?.revision;
      const brains = (chosen.length > 1 ? chosen : members).map((item) => item.scopeId);
      await onStart({
        owner: irori ? 'irori' : 'vault',
        vaults: chosen.map((item) => item.scopeId),
        agent,
        access,
        model: model || undefined,
        effort: effort || undefined,
        ...(accounts.length > 0 && { account: account || ownAccount }),
        prompt: prompt.trim() ? prompt : attachedOnly(),
        ...(attachments.refs.length && { attachments: attachments.refs }),
        ...(irori && { brains, centerId: centerId || undefined }),
      });
      attachments.clear();
      await composer.clear(revision);
    });
  }

  return (
    <div className="composer">
      <div
        className="composer-box field-frame"
        onDragOver={busy ? undefined : attachments.onDragOver}
        onDrop={busy ? undefined : attachments.onDrop}
      >
        {(chosen.length > 0 || workspace) && (
          <div className="composer-context" aria-label={t('相談の対象', 'Ask about')}>
            {chosen.map((space) => (
              <span key={space.scopeId} className="context-chip">
                <BrainTile space={space} size={16} />
                <span className="context-chip-label" title={space.name}>
                  {space.name}
                </span>
                <button
                  type="button"
                  aria-label={t(`${space.name} を外す`, `Leave out ${space.name}`)}
                  title={t(`${space.name} を外す`, `Leave out ${space.name}`)}
                  disabled={busy}
                  onClick={() => onUnchoose(space.scopeId)}
                >
                  <Icon name="close" size={12} />
                </button>
              </span>
            ))}
            {!chosen.length && workspace && (
              <span className="context-chip">
                <Icon name="agent" size={12} />
                <span className="context-chip-label" title={workspace.name}>
                  {workspace.name}
                </span>
              </span>
            )}
          </div>
        )}
        <ComposerAttachments attachments={attachments} />
        {commandMenu.menu}
        <textarea
          ref={field}
          aria-label={t('新規セッションへの指示', 'Instruction for the new session')}
          placeholder={t('依頼を書く…', 'Write a request…')}
          value={prompt}
          rows={4}
          disabled={!composer.ready}
          readOnly={busy}
          maxLength={promptLimit}
          onChange={(event) => composer.setText(event.target.value)}
          onKeyDown={(event) => {
            if (!busy && !commandMenu.onKeyDown(event)) sendOnEnter(() => void send())(event);
          }}
          onPaste={(event) => {
            if (busy) return;
            attachments.onPaste(event);
            paste.onPaste(event);
          }}
          {...commandMenu.field}
        />
        <div className="composer-actions">
          <div className="composer-selects">
            <AttachButton attachments={attachments} disabled={busy} />
            <DictateButton field={field} disabled={busy} onError={report} />
            <label className="composer-pill">
              <select
                aria-label={t('エージェント', 'Agent')}
                value={agent}
                disabled={busy}
                onChange={(event) => {
                  const next = event.target.value as AgentId;
                  if (vault) onAgent(vault.scopeId, next);
                  else chooseYours({ ...yours, agent: next });
                }}
              >
                {agentIds.map((id) => (
                  <option key={id} value={id}>
                    {agentNames[id]}
                  </option>
                ))}
              </select>
            </label>
            {!only && offered.length > 0 && (
              <label className="composer-pill">
                {t('作業の中心', 'Work in')}
                <select
                  aria-label={t('作業の中心', 'Work in')}
                  value={centerId}
                  disabled={busy}
                  onChange={(event) => setCenter(event.target.value)}
                >
                  <option value="">Workspace</option>
                  {offered.map((item) => (
                    <option key={item.scopeId} value={item.scopeId}>
                      {item.name}
                      {item.host ? ` · SSH ${item.host.name}` : ''} · {kindName(item)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="composer-send">
            <RunSettings
              agent={agent}
              model={model}
              effort={effort}
              access={access}
              accessOptions={agentAccessOptions(agent, irori)}
              show={{ model: shown.model, access: shown.access || access === 'full-access' }}
              disabled={busy}
              accounts={accounts}
              account={account}
              accountDisabled={begins.loading}
              onModel={(next, level) => chooseRun({ model: next, effort: level })}
              onEffort={(next, at) => at !== undefined && chooseRun({ model: at, effort: next })}
              onAccess={(next) => setOwn({ ...choice, access: next })}
              onAccount={(next) => setOwn({ ...choice, account: next })}
            />
            <button
              type="button"
              className="send-button"
              aria-label={t('送信', 'Send')}
              title={t('送信', 'Send')}
              disabled={!canSend}
              onClick={() => void send()}
            >
              <Icon name="up" size={17} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </div>
      {!cliReady && info && (
        <p className="agent-connection-error" role="alert">
          {t(
            'CLI が見つかりません（インストールとログインを確認）。',
            'The CLI was not found; check the installation and login.',
          )}
        </p>
      )}
      {!cliReady && !info && sendable && (
        <small role="status">{t('CLI を確認しています…', 'Checking the CLI…')}</small>
      )}
      {error && <ErrorMessage text={error} />}
      {paste.warning && (
        <div className="hint" role="alert">
          {paste.warning}
        </div>
      )}
      {composer.error && (
        <div className="hint" role="alert">
          {composer.error}
          <button type="button" onClick={() => void composer.retry()}>
            {t('再試行', 'Retry')}
          </button>
        </div>
      )}
    </div>
  );
}
