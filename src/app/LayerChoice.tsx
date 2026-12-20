import { useId } from 'react';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  defaultLayerLabel,
  kindName,
  kindOfLayers,
  namedLayers,
  type NamedLayer,
} from '../domain/layers';
import { t } from '../domain/i18n';
import { Icon } from './Icon';

const layerIcons = { Knowledge_Base: 'book', contents: 'cloud' } as const;

/**
 * Which layers a vault has (ADR 070): Schema, always, and a choice for each of
 * Knowledge and Contents, at least one of which stays on (ADR 078). The kind
 * the choice makes is shown beside it. The vault's settings and the forms that
 * make a vault (ADR 072) show the same one.
 */
export function LayerChoice({
  value,
  disabled = false,
  onChange,
}: {
  value: readonly NamedLayer[];
  disabled?: boolean;
  onChange: (layers: NamedLayer[]) => void;
}) {
  const label = useId();
  return (
    <fieldset className="layer-choice" aria-labelledby={label}>
      <legend>
        <span id={label}>{t('この vault が持つ層', 'The layers this vault has')}</span>
        <span className={`layer-kind ${kindOfLayers(value)}`} role="status">
          {kindName({ layers: value })}
        </span>
      </legend>
      <CheckboxInput
        label={defaultLayerLabel('schema')}
        labelIcon={<Icon name="schema" size={15} className="layer-icon schema" />}
        value
        isReadOnly
        isDisabled
      />
      {namedLayers.map((layer) => (
        <CheckboxInput
          key={layer}
          label={defaultLayerLabel(layer)}
          labelIcon={<Icon name={layerIcons[layer]} size={15} className={`layer-icon ${layer}`} />}
          value={value.includes(layer)}
          // Knowledge or Contents stays: a vault is never Schema alone (ADR 078).
          isDisabled={disabled || (value.length === 1 && value.includes(layer))}
          onChange={(checked) =>
            onChange(
              namedLayers.filter((item) => (item === layer ? checked : value.includes(item))),
            )
          }
        />
      ))}
    </fieldset>
  );
}
