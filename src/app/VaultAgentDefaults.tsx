import { useId } from 'react';
import { agentIds, agentNames, type AgentId, type Space } from '../domain/types';
import { agentModel } from '../domain/conversation';
import { effortChoices, keptEffort, vaultModelKey, type ModelChoice } from '../domain/agent-effort';
import { agentWord } from '../domain/layers';
import { t } from '../domain/i18n';
import { chooseVaultModels, useDeviceSettings } from './device-settings';
import { FieldProblem } from './FieldProblem';
import { useModels } from './RunSettings';
import { useTypedFields, type VaultApply } from './VaultApply';

/** Read a CLI's list only when its row has a fixed choice. The model and
 * level stay together when switching between models with different levels. */
function ModelFields({
  agent,
  choice,
  onChange,
}: {
  agent: AgentId;
  choice: ModelChoice;
  onChange: (choice: ModelChoice) => Promise<boolean>;
}) {
  const id = useId();
  const list = useModels(agent, true);
  const model = choice.model ?? '';
  const effort = choice.effort ?? '';
  const own = t('CLI の既定', 'CLI default');
  const text = useTypedFields();
  if (!list) return <span role="status">{t('モデルを確認中…', 'Reading the models…')}</span>;
  const choices = effortChoices(list, model);
  const changeModel = (next: string) => {
    const keep = keptEffort(effortChoices(list, next), effort);
    return onChange({ model: next || undefined, effort: keep || undefined });
  };
  const named = (value: string) => !value || agentModel.safeParse(value).success;
  const wrong = !named(text.value('model', model));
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
            aria-invalid={wrong || undefined}
            placeholder={own}
            list={id}
            maxLength={200}
            {...text.field('model', {
              kept: model,
              commit: (value) => named(value) && changeModel(value),
            })}
          />
          <datalist id={id}>{options}</datalist>
        </>
      ) : (
        <select
          aria-label={label}
          value={model}
          onChange={(event) => void changeModel(event.target.value)}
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
          onChange={(event) =>
            void onChange({ ...choice, effort: event.target.value || undefined })
          }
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
      {wrong && (
        <FieldProblem
          id={`${id}-problem`}
          text={t('有効なモデル名を入力してください。', 'Enter a valid model name.')}
        />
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

/**
 * The model each CLI starts a new conversation of this vault with, on this device. A row
 * is written when it is changed, and only that row.
 */
export function VaultAgentDefaults({ space, apply }: { space: Space; apply: VaultApply }) {
  const { vaultModels } = useDeviceSettings();
  const title = t(`${agentWord(space)} の新しい会話`, `New ${agentWord(space)} conversations`);
  return (
    <section className="brain-sheet-work" data-part="models" tabIndex={-1} aria-label={title}>
      <div className="brain-sheet-row">
        <h3>{title}</h3>
      </div>
      {agentIds.map((agent) => {
        const key = vaultModelKey(space.scopeId, agent);
        const recent = vaultModels[key]?.recent;
        const fixed = vaultModels[key]?.fixed;
        const change = (choice: ModelChoice | null) =>
          apply.run(key, async () => {
            await chooseVaultModels({ [key]: { fixed: choice } });
            return true;
          });
        const name = agentNames[agent];
        return (
          <div className="vault-model" role="group" aria-label={name} key={agent}>
            <span>
              {name}
              <span className="saved-slot">{apply.mark(key)}</span>
            </span>
            <select
              aria-label={t(`${name} の初期設定`, `${name} defaults`)}
              value={fixed ? 'fixed' : 'recent'}
              onChange={(event) =>
                void change(event.target.value === 'fixed' ? (recent ?? {}) : null)
              }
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
            {apply.problem(key)}
          </div>
        );
      })}
    </section>
  );
}
