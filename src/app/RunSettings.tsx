import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu';
import { Spinner } from '@astryxdesign/core/Spinner';
import type { AgentAccess, AgentId, AgentModels } from '../domain/types';
import type { ProviderAccount } from '../domain/providers';
import { agentAccessLabel, agentAccessOptions, agentAccessParts } from '../domain/agent-access';
import { agentModel } from '../domain/conversation';
import { effortChoices, keptEffort } from '../domain/agent-effort';
import { t } from '../domain/i18n';
import { useResource } from './useResource';
import { Icon, type IconName } from './Icon';

const host = window.irori;
// The list each CLI last gave this window, shown while the host is asked again. The host
// keeps each list per CLI version, so asking is cheap and a CLI updated while irori runs
// gives its new list (#999).
// A further account of the CLI has a list of its own (ADR 115).
const known = new Map<string, AgentModels>();
async function readModels(agent: AgentId, account: string) {
  const value = await (account ? host.agentModels(agent, account) : host.agentModels(agent));
  if (!value.error) known.set(`${agent}\n${account}`, value);
  return value;
}

/**
 * The list `agent`'s CLI offers, asked of the host again on each `refresh`: what this
 * window last read meanwhile, and undefined while nothing has been read.
 */
export function useModels(
  agent: AgentId,
  wanted: boolean,
  refresh = 0,
  /** A further account of the CLI by its id; '' for the CLI's own. */
  account = '',
): AgentModels | undefined {
  const { data, error } = useResource(() => readModels(agent, account), [agent, account], {
    enabled: wanted,
    refresh,
  });
  if (error) return { models: [], custom: true, error };
  return data ?? (wanted ? known.get(`${agent}\n${account}`) : undefined);
}

/** A name typed in where the CLI lists none; Escape keeps the earlier choice. */
function TypedPill({
  icon,
  label,
  initial,
  valid,
  disabled,
  onCommit,
  onCancel,
  returnFocus,
}: {
  icon: IconName;
  label: string;
  initial: string;
  valid: (value: string) => boolean;
  disabled?: boolean;
  onCommit: (value: string) => void;
  onCancel: () => void;
  returnFocus: () => void;
}) {
  const [typing, setTyping] = useState(initial);
  const ok = !typing.trim() || valid(typing.trim());
  const commit = () => {
    if (ok) onCommit(typing.trim());
  };
  return (
    <label className="composer-typed">
      <Icon name={icon} size={13} />
      <input
        aria-label={label}
        aria-invalid={!ok}
        placeholder={label}
        value={typing}
        autoFocus
        maxLength={200}
        disabled={disabled}
        onChange={(event) => setTyping(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            if (ok) {
              returnFocus();
              commit();
            }
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            returnFocus();
            onCancel();
          }
        }}
      />
    </label>
  );
}

/**
 * How a conversation runs, set from its column in one menu: the model (the CLI's
 * own default, one the installed CLI lists, or a name typed in where it lists
 * none), how much it thinks (the CLI's default, a level the model takes, or one
 * typed in; left out for a CLI that takes none), and how far it may act without
 * asking. The button names the model and level in use, and says so when the
 * conversation is in full access (ADR 053). The settings can leave either part
 * out (ADR 059). Where the CLI has further accounts on this device, the menu also
 * chooses the one the conversation runs with, and the button names a further one
 * in use (ADR 115).
 */
export function RunSettings({
  agent,
  model,
  effort,
  access,
  show,
  disabled,
  accessOptions,
  accessDisabled,
  accessNote,
  accounts = [],
  account = '',
  accountDisabled,
  onModel,
  onEffort,
  onAccess,
  onAccount,
}: {
  agent: AgentId;
  /** '' for the CLI's default model. */
  model: string;
  /** '' for the CLI's default level. */
  effort: string;
  access: AgentAccess;
  /** The parts the window shows; with neither there is no button. */
  show: { model: boolean; access: boolean };
  disabled?: boolean;
  /** The accesses offered: by default those the CLI has. */
  accessOptions?: AgentAccess[];
  /** The access cannot change now, such as during a run. */
  accessDisabled?: boolean;
  /** Why not, under the choices. */
  accessNote?: string;
  /** The CLI's further accounts on this device; with none the menu offers no account. */
  accounts?: Pick<ProviderAccount, 'id' | 'name'>[];
  /** The further account the conversation runs with; '' for the CLI's own. */
  account?: string;
  /** The account cannot change now, as while the conversation it is of is still coming. */
  accountDisabled?: boolean;
  onModel: (model: string, effort: string) => void;
  /** A model accompanies an explicit choice. Dropping an obsolete level
   * from an older conversation must not overwrite the most recent choice. */
  onEffort: (effort: string, model?: string) => void;
  onAccess: (access: AgentAccess) => void;
  /** A further account by its id, '' for the CLI's own. */
  onAccount?: (account: string) => void;
}) {
  // Each opening of the menu asks for the list again.
  const [opened, setOpened] = useState(0);
  // One this device no longer has is the CLI's own, as the host takes it.
  const further = accounts.find((entry) => entry.id === account);
  const list = useModels(agent, show.model, opened, further?.id);
  const [typing, setTyping] = useState<'model'>();
  useEffect(() => setTyping(undefined), [agent]);
  const button = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  // Only keyboard dismissal returns to the menu. A blur keeps its new target.
  useLayoutEffect(() => {
    if (!typing && restore.current) {
      restore.current = false;
      button.current?.focus();
    }
  }, [typing]);
  // "Other…" was chosen: the name is typed once the menu has closed and given the
  // focus back, so that the field keeps it.
  const wanted = useRef<'model'>(undefined);
  const models = list?.models ?? [];
  const chosen = models.find((entry) => entry.id === model);
  const own = models.find((entry) => entry.default);
  const choices = list && effortChoices(list, model);
  // A level the newly chosen model does not take goes back to the default.
  const levelFor = (next: string) =>
    list && !list.error ? keptEffort(effortChoices(list, next), effort) : effort;
  const selectModel = (next: string) => onModel(next, levelFor(next));
  const kept = levelFor(model);
  useEffect(() => {
    if (kept !== effort) onEffort(kept);
  }, [kept, effort, onEffort]);
  const offered = accounts.length > 0 && !!onAccount;
  if (!show.model && !show.access && !offered) return null;
  // The name being typed takes the button's place. The menu stays mounted beside it:
  // taking it away as it closes would move the focus off the field just shown.
  const typed =
    typing === 'model' ? (
      <TypedPill
        icon="cpu"
        label={t('モデル名', 'Model name')}
        initial={chosen ? '' : model}
        valid={(name) => agentModel.safeParse(name).success}
        disabled={disabled}
        onCommit={(name) => {
          selectModel(name);
          setTyping(undefined);
        }}
        onCancel={() => setTyping(undefined)}
        returnFocus={() => {
          restore.current = true;
        }}
      />
    ) : undefined;
  const levels = choices && choices.levels.length > 0 ? choices : undefined;
  const full = access === 'full-access';
  const options = accessOptions ?? agentAccessOptions(agent);
  const modelName = model
    ? (chosen?.label ?? model)
    : (own?.label ?? t('既定のモデル', 'Default model'));
  const said = [
    offered &&
      t(`アカウント: ${further?.name ?? '既定'}`, `account: ${further?.name ?? 'default'}`),
    show.model &&
      t(
        `モデル: ${model ? modelName : 'CLI の既定'}`,
        `model: ${model ? modelName : 'CLI default'}`,
      ),
    show.model && levels && t(`思考量: ${kept || '既定'}`, `effort: ${kept || 'default'}`),
    show.access &&
      t(
        `アクセス: ${agentAccessLabel(agent, access)}`,
        `access: ${agentAccessLabel(agent, access)}`,
      ),
  ].filter(Boolean);
  const label = t(`会話の設定（${said.join('、')}）`, `Conversation settings (${said.join(', ')})`);
  return (
    <>
      {typed}
      <DropdownMenu
        placement="above"
        alignment="end"
        // Every part in sight, access included: only the window bounds the menu.
        menuMaxHeight={screen.availHeight}
        onOpenChange={(open) => {
          if (open) setOpened((count) => count + 1);
          if (open || !wanted.current) return;
          setTyping(wanted.current);
          wanted.current = undefined;
        }}
        renderTrigger={(trigger) => (
          <button
            type="button"
            {...trigger}
            ref={(element) => {
              trigger.ref(element);
              button.current = element;
            }}
            className={`composer-settings ${full ? 'full' : ''}`}
            hidden={!!typed}
            aria-label={label}
            title={
              offered
                ? t('アカウント・モデル・思考量・アクセス', 'Account, model, effort and access')
                : t('モデル・思考量・アクセス', 'Model, effort and access')
            }
          >
            {full && (
              <span className="composer-settings-access">
                <Icon name="shield" size={13} />
                {t('フルアクセス', 'Full access')}
              </span>
            )}
            {further && <span className="composer-settings-account">{further.name}</span>}
            {show.model ? (
              <span className="composer-settings-model">
                <span>{modelName}</span>
                {kept && <i>{kept}</i>}
              </span>
            ) : (
              !full && (
                <span className="composer-settings-model">
                  <Icon name="shield" size={13} />
                  <span>{agentAccessParts(agent, access).name}</span>
                </span>
              )
            )}
            <Icon name="chevronDown" size={12} className="composer-settings-caret" />
          </button>
        )}
        footer={show.access && accessNote ? <p className="menu-note">{accessNote}</p> : undefined}
      >
        {offered && (
          <DropdownMenuGroup title={t('アカウント', 'Account')}>
            <DropdownMenuRadioGroup
              label={t('アカウントの選択', 'Account choice')}
              value={further?.id ?? ''}
              hasCloseOnSelect={false}
              onChange={onAccount}
            >
              <DropdownMenuRadioItem
                value=""
                label={t('既定', 'Default')}
                isDisabled={disabled || accountDisabled}
              />
              {accounts.map((entry) => (
                <DropdownMenuRadioItem
                  key={entry.id}
                  value={entry.id}
                  aria-label={entry.name}
                  label={entry.name}
                  isDisabled={disabled || accountDisabled}
                />
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        )}
        {show.model && (
          <DropdownMenuGroup title={t('モデル', 'Model')}>
            <DropdownMenuRadioGroup
              label={t('モデルの選択', 'Model choice')}
              value={model}
              hasCloseOnSelect={false}
              onChange={selectModel}
            >
              <DropdownMenuRadioItem
                value=""
                aria-label={t('CLI の既定', 'CLI default')}
                label={t('CLI の既定', 'CLI default')}
                description={own?.label}
                isDisabled={disabled}
              />
              {models.map((entry) => (
                <DropdownMenuRadioItem
                  key={entry.id}
                  value={entry.id}
                  aria-label={entry.label}
                  label={entry.label}
                  isDisabled={disabled}
                />
              ))}
              {model && !chosen && (
                <DropdownMenuRadioItem
                  value={model}
                  aria-label={model}
                  label={model}
                  isDisabled={disabled}
                />
              )}
            </DropdownMenuRadioGroup>
            {/* Among the models, where the rest of them will be (#939). */}
            {!list && (
              <DropdownMenuItem
                icon={<Spinner size="sm" aria-hidden />}
                label={t('モデルを確認中…', 'Reading the models…')}
                isDisabled
              />
            )}
            {list?.custom && (
              <DropdownMenuItem
                label={t('その他…', 'Other…')}
                isDisabled={disabled}
                onClick={() => {
                  wanted.current = 'model';
                }}
              />
            )}
          </DropdownMenuGroup>
        )}
        {show.model && levels && (
          <DropdownMenuGroup title={t('思考量', 'Effort')}>
            <DropdownMenuRadioGroup
              className="run-settings-levels"
              label={t('思考量の選択', 'Effort choice')}
              value={kept}
              hasCloseOnSelect={false}
              onChange={(next) => onEffort(next, model)}
            >
              <DropdownMenuRadioItem
                value=""
                aria-label={
                  levels.default
                    ? t(`既定（${levels.default}）`, `Default (${levels.default})`)
                    : t('既定', 'Default')
                }
                label={t('既定', 'Default')}
                description={levels.default || undefined}
                isDisabled={disabled}
              />
              {levels.levels.map((level) => (
                <DropdownMenuRadioItem
                  key={level}
                  value={level}
                  label={level}
                  isDisabled={disabled}
                />
              ))}
              {kept && !levels.levels.includes(kept) && (
                <DropdownMenuRadioItem value={kept} label={kept} isDisabled={disabled} />
              )}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        )}
        {show.access && (
          <DropdownMenuGroup title={t('アクセス', 'Access')}>
            <DropdownMenuRadioGroup
              label={t('アクセスの選択', 'Access choice')}
              value={access}
              hasCloseOnSelect={false}
              onChange={(value) => onAccess(value as AgentAccess)}
            >
              {options.map((value) => {
                const parts = agentAccessParts(agent, value);
                return (
                  <DropdownMenuRadioItem
                    key={value}
                    value={value}
                    className={`run-settings-access ${value}`}
                    aria-label={agentAccessLabel(agent, value)}
                    icon={<Icon name="shield" size={14} />}
                    label={parts.name}
                    description={parts.detail}
                    isDisabled={accessDisabled || options.length === 1}
                  />
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        )}
      </DropdownMenu>
    </>
  );
}
