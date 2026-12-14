import { useId } from 'react';
import { agentIds, agentNames, type AgentId, type Space } from '../domain/types';
import { agentModel } from '../domain/conversation';
import {
  effortChoices,
  keptEffort,
  vaultModelKey,
  type ModelChoice,
  type VaultModels,
} from '../domain/agent-effort';
import { agentWord } from '../domain/layers';
import { t } from '../domain/i18n';
import { useDeviceSettings } from './device-settings';
import { useModels } from './RunSettings';

/** Read a CLI's list only when its row has a fixed choice. The model and
 * level stay together when switching between models with different levels. */
function ModelFields({
  agent,
  choice,
  onChange,
}: {
  agent: AgentId;
  choice: ModelChoice;
  onChange: (choice: ModelChoice) => void;
}) {
  const id = useId();
  const list = useModels(agent, true);
  const model = choice.model ?? '';
  const effort = choice.effort ?? '';
  const own = t('CLI の既定', 'CLI default');
  if (!list) return <span role="status">{t('モデルを確認中…', 'Reading the models…')}</span>;
  const choices = effortChoices(list, model);
  const changeModel = (next: string) => {
    const keep = keptEffort(effortChoices(list, next), effort);
    onChange({ model: next || undefined, effort: keep || undefined });
  };
  const label = t('モデル', 'Model');
  const options = list.models.map((entry) => (
    <option key={entry.id} value={entry.id}>
      {entry.label}
    </option>
  ));
  return (
    <>
      {list.custom ? (
        <>
          <input
            aria-label={label}
            placeholder={own}
            list={id}
            value={model}
            maxLength={200}
            onChange={(event) => {
              const { value } = event.target;
              event.target.setCustomValidity(
                !value || agentModel.safeParse(value).success
                  ? ''
                  : t('有効なモデル名を入力してください。', 'Enter a valid model name.'),
              );
              changeModel(value);
            }}
          />
          <datalist id={id}>{options}</datalist>
        </>
      ) : (
        <select
          aria-label={label}
          value={model}
          onChange={(event) => changeModel(event.target.value)}
        >
          <option value="">{own}</option>
          {options}
          {model && !list.models.some((entry) => entry.id === model) && (
            <option value={model}>{model}</option>
          )}
        </select>
      )}
      {(choices.levels.length > 0 || effort) && (
        <select
          aria-label={t('思考量', 'Effort')}
          value={effort}
          onChange={(event) => onChange({ ...choice, effort: event.target.value || undefined })}
        >
          <option value="">{t('既定の思考量', 'Default effort')}</option>
          {choices.levels.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
          {effort && !choices.levels.includes(effort) && <option value={effort}>{effort}</option>}
        </select>
      )}
      {list.error && (
        <small>
          {t(
            'モデルの一覧を取得できません。名前を入力できます。',
            'Could not load the model list. You can type a name.',
          )}
        </small>
      )}
    </>
  );
}

/** Stage only edits, so saving the sheet cannot replace a CLI's choice made
 * in another window unless the user changed that same row here. */
export function VaultAgentDefaults({
  space,
  draft,
  onChange,
}: {
  space: Space;
  draft: VaultModels;
  onChange: (draft: VaultModels) => void;
}) {
  const { vaultModels } = useDeviceSettings();
  const title = t(`${agentWord(space)} の新しい会話`, `New ${agentWord(space)} conversations`);
  return (
    <section className="brain-sheet-work" data-part="models" tabIndex={-1} aria-label={title}>
      <div className="brain-sheet-row">
        <h3>{title}</h3>
      </div>
      <small>
        {t(
          'この端末で使うモデルと思考量を CLI ごとに指定できます。すでに開いた会話の選択は変わりません。',
          'Choose the model and effort for each CLI on this device. Existing conversations keep their choices.',
        )}
      </small>
      {agentIds.map((agent) => {
        const key = vaultModelKey(space.scopeId, agent);
        const recent = vaultModels[key]?.recent;
        const fixed = (draft[key] ?? vaultModels[key])?.fixed;
        const change = (choice: ModelChoice | null) =>
          onChange({ ...draft, [key]: { fixed: choice } });
        const name = agentNames[agent];
        return (
          <div className="vault-model" role="group" aria-label={name} key={agent}>
            <span>{name}</span>
            <select
              aria-label={t(`${name} の初期設定`, `${name} defaults`)}
              value={fixed ? 'fixed' : 'recent'}
              onChange={(event) => change(event.target.value === 'fixed' ? (recent ?? {}) : null)}
            >
              <option value="recent">{t('前回の選択', 'Last choice')}</option>
              <option value="fixed">{t('固定する', 'Fixed')}</option>
            </select>
            {fixed ? (
              <ModelFields agent={agent} choice={fixed} onChange={change} />
            ) : (
              <span className="vault-model-last">
                {[recent?.model || t('CLI の既定', 'CLI default'), recent?.effort]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            )}
          </div>
        );
      })}
    </section>
  );
}
