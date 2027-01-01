import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { t } from '../domain/i18n';
import { ErrorMessage, errorText } from './ErrorMessage';
import { mergeTexts } from '../domain/merge-text';
import {
  isEmptyValue,
  localTimestamp,
  parseProperties,
  requiredKeys,
  setProperty,
  tidyYaml,
  type PageProperties as Declared,
  type PropertyDeclaration,
  type PropertyDefinition,
  type YamlValue,
} from '../domain/properties';
import { relationTarget, relationsFrom } from '../domain/ontology';
import { agentIds, agentNames } from '../domain/types';
import { shortWhen } from './display';
import { linkTo } from '../domain/note-links';
import { useChoice } from './useChoice';
import { choosePropertiesFolded, currentPropertiesFolded } from './device-settings';
import { Icon, type IconName } from './Icon';
import { useResource } from './useResource';
import { usePropertyResult } from './property-result';
import { PageIcon } from './PageIcon';
import { pageIcon, withIcon } from '../domain/page-icon';
import type { SearchShown, SearchTarget } from '../editor/search-navigation';
import './page-properties.css';
import { NONE } from './controls';

/** Labels for keys pages commonly carry; any other key shows as written. */
const knownLabels: Record<string, [string, string]> = {
  type: ['種類', 'Type'],
  status: ['状態', 'Status'],
  generated: ['最終更新', 'Last changed'],
  resource: ['ファイル', 'File'],
  sources: ['出典', 'Sources'],
  verified: ['確認', 'Verified'],
  stale_after: ['見直し期限', 'Review by'],
  tags: ['タグ', 'Tags'],
  sensitivity: ['公開範囲', 'Sensitivity'],
  relations: ['関係', 'Relations'],
};
const heading = new Set(['title', 'description']);
/** Keys that hold a list of words wherever they appear, declared or not. */
const listKeys = new Set(['tags']);

function label(key: string) {
  const known = knownLabels[key];
  return known ? t(known[0], known[1]) : key;
}

type Kind = PropertyDefinition['kind'] | 'yaml';

/** What stands before a property's name, by what its value is. */
const kindIcons: Record<string, IconName> = {
  type: 'shapes',
  text: 'words',
  select: 'choice',
  'multi-select': 'list',
  datetime: 'calendar',
  'actor-time': 'clock',
  'actor-time-list': 'checkCircle',
  link: 'link',
  sources: 'book',
  relations: 'graph',
  yaml: 'code',
};

export interface PropertiesHandle {
  /** Shows the YAML itself, with the keyboard in it. */
  editYaml(): void;
}

/** The kind a key is shown as: declared, or read from its value. */
function kindOf(
  definition: PropertyDefinition | undefined,
  value: YamlValue | undefined,
  key?: string,
): Kind {
  if (definition) return definition.kind;
  // A key known to hold a list starts as one, so each word is entered on its own.
  if (key && listKeys.has(key) && (isEmptyValue(value) || typeof value === 'string'))
    return 'multi-select';
  if (typeof value === 'string')
    return /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(value)
      ? 'datetime'
      : 'text';
  if (Array.isArray(value) && value.every((item) => typeof item === 'string'))
    return 'multi-select';
  if (value === undefined) return 'text';
  return 'yaml';
}

/** An empty value of the shape a kind writes. */
function emptyOf(kind: Kind): YamlValue {
  return kind === 'multi-select' ||
    kind === 'sources' ||
    kind === 'relations' ||
    kind === 'actor-time-list'
    ? []
    : '';
}

const two = (value: number) => String(value).padStart(2, '0');
/** `datetime-local` wants local time without an offset. */
function toLocalInput(value: YamlValue | undefined) {
  if (typeof value !== 'string' || !value) return '';
  const moment = new Date(value);
  if (Number.isNaN(moment.getTime())) return '';
  return `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}T${two(moment.getHours())}:${two(moment.getMinutes())}`;
}

function display(value: YamlValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return value.map(display).join(', ');
  const entry = value as Record<string, YamlValue>;
  if ('by' in entry || 'at' in entry)
    return [entry.by, entry.at]
      .filter((part) => part !== undefined)
      .map(display)
      .join(' · ');
  const named = entry.title ?? entry.target ?? entry.resource ?? entry.id;
  if (named !== undefined) return [entry.rel, named].filter(Boolean).map(display).join(' → ');
  return JSON.stringify(value);
}

type Stamped = { [key: string]: YamlValue };
const isStamp = (value: YamlValue | undefined): value is Stamped =>
  !!value && typeof value === 'object' && !Array.isArray(value) && ('by' in value || 'at' in value);

/**
 * Who changed or checked a page, and when: a person by name, an agent
 * (`<producer>/<version>`) by its name and mark, the time short. The value as
 * written stays in the title.
 */
function Stamp({ value }: { value: Stamped }) {
  const by = typeof value.by === 'string' ? value.by : undefined;
  const producer = by?.match(/^([^\s/:]+)\/[^\s/]+$/)?.[1];
  const agent = agentIds.find((id) => id === producer);
  const name = producer ? (agent ? agentNames[agent] : producer) : by?.replace(/^human:/, '');
  const at = typeof value.at === 'string' ? shortWhen(value.at) : undefined;
  return (
    <span className="properties-stamp" title={display(value)}>
      {producer && <Icon name="agent" size={12} />}
      {[name, at].filter(Boolean).join(' · ')}
    </span>
  );
}

/** Puts `text` into the field where it differs: the cursor stays by the words it was at. */
function bringTo(field: HTMLTextAreaElement, text: string) {
  const old = field.value;
  if (old === text) return;
  const least = Math.min(old.length, text.length);
  let start = 0;
  while (start < least && old[start] === text[start]) start++;
  let end = 0;
  while (end < least - start && old.at(-1 - end) === text.at(-1 - end)) end++;
  field.setRangeText(text.slice(start, text.length - end), start, old.length - end, 'preserve');
}

/**
 * The frontmatter as its text. What a save or another program puts into it meanwhile joins
 * what is written here, once an input method has ended what it holds open.
 */
function RawProperties({
  yaml,
  readOnly,
  onChange,
}: {
  yaml: string;
  readOnly: boolean;
  onChange: (yaml: string) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [first] = useState(yaml);
  /** What was there when the input method began. */
  const began = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (began.current === undefined) bringTo(field.current!, yaml);
  }, [yaml]);
  const write = () => {
    const mine = field.current!.value;
    const base = began.current ?? yaml;
    began.current = undefined;
    const both = mergeTexts(`${base}\n`, `${mine}\n`, `${yaml}\n`)?.slice(0, -1) ?? mine;
    bringTo(field.current!, both);
    onChange(both);
  };
  return (
    <textarea
      ref={field}
      className="properties-raw"
      aria-label={t('frontmatter（YAML）', 'Frontmatter (YAML)')}
      spellCheck={false}
      readOnly={readOnly}
      defaultValue={first}
      rows={Math.min(24, Math.max(4, yaml.split('\n').length + 1))}
      onCompositionStart={() => (began.current = yaml)}
      onCompositionEnd={write}
      onChange={() => began.current === undefined && write()}
    />
  );
}

/**
 * A knowledge page's properties, shown above its body instead of the literal
 * YAML block (ADR 015). The frontmatter stays the storage: every change is one
 * value rewritten in place, and the raw YAML is one toggle away.
 */
export function PageProperties({
  handle,
  yaml,
  declared,
  readOnly,
  fileName,
  scopeId,
  path,
  onChange,
  searchTarget,
  onSearchResult,
  onJumpLeft,
}: {
  handle?: Ref<PropertiesHandle>;
  /** The YAML between the delimiters; undefined when the page has no frontmatter. */
  yaml: string | undefined;
  declared: Declared | null | undefined;
  readOnly: boolean;
  fileName: string;
  /** The knowledge base and the page's path in it, for picking a relation's target. */
  scopeId?: string;
  path?: string;
  /** Undefined takes the frontmatter away, once nothing is left of it. */
  onChange: (yaml: string | undefined) => void;
  /** A search result in the YAML, by its line there. */
  searchTarget?: SearchTarget;
  onSearchResult?: (shown: SearchShown | undefined) => void;
  onJumpLeft?: () => void;
}) {
  const { section, result } = usePropertyResult(
    yaml,
    searchTarget,
    declared !== undefined,
    onSearchResult,
    onJumpLeft,
  );
  // A comment is only in the YAML itself.
  const [raw, setRaw] = useState(!!result && !result.property);
  // Open for a result that stands in one of them, which leaves the reader's choice as it is.
  const [opened, setOpened] = useState(!!result && !heading.has(result.property?.key ?? ''));
  // Folded under the title on every page, until the reader opens them again.
  const [folded, setFolded] = useChoice(currentPropertiesFolded, choosePropertiesFolded, (error) =>
    setProblem(errorText(error)),
  );
  const [problem, setProblem] = useState('');
  const [customName, setCustomName] = useState<string | undefined>();
  // The property just added, whose value is to be written next.
  const added = useRef<string>(undefined);
  useEffect(() => {
    if (added.current === undefined) return;
    const row = section.current?.querySelector<HTMLElement>(
      `[data-property="${CSS.escape(added.current)}"]`,
    );
    if (!row) return;
    added.current = undefined;
    const field = row.querySelector<HTMLElement>('dd :is(input, select, button)');
    (field ?? row).focus();
  });
  const declaration = declared?.declaration ?? null;
  const parsed = useMemo(() => parseProperties(yaml), [yaml]);
  const values = parsed.values;
  const icon = pageIcon(values.icon);
  // Other words in the key are the person's own: they show as a row, and no icon goes over them.
  const iconable = !parsed.error && (!!icon || isEmptyValue(values.icon));
  /** The page's icon, and beside it what else is offered above the title. */
  const head = (offer: ReactNode) =>
    iconable ? (
      <PageIcon
        icon={icon}
        readOnly={readOnly}
        onChange={(next) => {
          try {
            const changed = withIcon(yaml ?? '', next);
            setProblem('');
            onChange(changed.trim() ? changed : undefined);
          } catch (error) {
            setProblem(errorText(error));
          }
        }}
      >
        {offer}
      </PageIcon>
    ) : (
      offer && (
        <div className="page-icon none">
          <span className="page-icon-slot">{offer}</span>
        </div>
      )
    );
  useImperativeHandle(
    handle,
    () => ({
      editYaml: () => {
        setOpened(true);
        setRaw(true);
        // Once it is drawn, and the menu that asked for it has let the focus go.
        setTimeout(() =>
          section.current?.querySelector<HTMLTextAreaElement>('.properties-raw')?.focus(),
        );
      },
    }),
    [section],
  );

  function set(path: string[], value: YamlValue | undefined) {
    try {
      let next = setProperty(yaml ?? '', path, value);
      // A new type brings the keys it requires, and takes nothing away.
      if (path.length === 1 && path[0] === 'type' && declaration) {
        const present = parseProperties(next).values;
        for (const key of requiredKeys(declaration, value))
          if (!(key in present) && declaration.properties[key]?.auto !== 'last-change')
            next = setProperty(
              next,
              [key],
              emptyOf(kindOf(declaration.properties[key], undefined, key)),
            );
      }
      setProblem('');
      onChange(tidyYaml(next));
    } catch (error) {
      setProblem(errorText(error));
    }
  }

  if (yaml === undefined)
    return (
      <section className="page-properties empty" aria-label={t('プロパティ', 'Properties')}>
        {head(
          !readOnly && (
            <button
              type="button"
              className="properties-add-first"
              aria-label={t('プロパティを追加', 'Add a property')}
              onClick={() => {
                let next = '';
                const title = fileName.replace(/\.md$/i, '');
                const keys = declaration ? requiredKeys(declaration, undefined) : ['title'];
                for (const key of keys) {
                  if (declaration?.properties[key]?.auto === 'last-change') continue;
                  next = setProperty(
                    next,
                    [key],
                    key === 'title'
                      ? title
                      : emptyOf(kindOf(declaration?.properties[key], undefined, key)),
                  );
                }
                onChange(tidyYaml(next));
              }}
            >
              <Icon name="plus" size={14} />
              {t('プロパティ', 'Property')}
            </button>
          ),
        )}
        {declared?.problem && <p className="properties-hint">{declared.problem}</p>}
      </section>
    );

  const showRaw = raw || !!parsed.error;
  // Frontmatter that does not parse stays open, with the reason beside it.
  const shut = folded && !opened && !parsed.error;
  const required = new Set(requiredKeys(declaration, values.type));
  const definitions = declaration?.properties ?? {};
  const rowKeys = [
    ...new Set([
      ...Object.keys(definitions).filter((key) => key in values || required.has(key)),
      ...parsed.keys,
      ...required,
    ]),
  ]
    .filter((key) => !heading.has(key) && !(key === 'icon' && iconable))
    .sort((a, b) => (a === 'type' ? -1 : b === 'type' ? 1 : 0));
  const addable = Object.keys(definitions).filter(
    (key) => !(key in values) && !required.has(key) && !heading.has(key) && key !== 'icon',
  );
  const auto = Object.entries(definitions).filter(([, item]) => item.auto === 'last-change');
  const titled = 'title' in values || 'title' in definitions || required.has('title');
  const described =
    'description' in values || 'description' in definitions || required.has('description');
  // A page with nothing but its title and description shows no properties at all.
  const bare = !showRaw && rowKeys.length === 0;
  const add = (key: string) => {
    setOpened(true);
    added.current = key;
    if (!(key in values)) set([key], emptyOf(kindOf(definitions[key], undefined, key)));
  };
  const adder = !readOnly && !showRaw && (
    <select
      className="properties-add"
      aria-label={t('プロパティを追加', 'Add a property')}
      value=""
      onChange={(event) => {
        const key = event.target.value;
        if (key === '\u0000other') setCustomName('');
        else if (key) add(key);
      }}
    >
      <option value="">{t('＋ プロパティ', '+ Property')}</option>
      {addable.map((key) => (
        <option key={key} value={key}>
          {label(key)}
        </option>
      ))}
      <option value={'\u0000other'}>{t('その他の名前…', 'Another name…')}</option>
    </select>
  );
  const addNamed = () => {
    const name = customName!.trim();
    if (name) add(name);
    setCustomName(undefined);
  };
  const custom = !readOnly && !showRaw && customName !== undefined && (
    <span className="properties-custom">
      <input
        type="text"
        autoFocus
        aria-label={t('プロパティ名', 'Property name')}
        placeholder={t('プロパティ名', 'Property name')}
        value={customName}
        onChange={(event) => setCustomName(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            addNamed();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setCustomName(undefined);
          }
        }}
      />
      <button type="button" onClick={addNamed}>
        {t('追加', 'Add')}
      </button>
      <button type="button" onClick={() => setCustomName(undefined)}>
        {t('戻る', 'Cancel')}
      </button>
    </span>
  );

  return (
    <section
      ref={section}
      tabIndex={-1}
      className="page-properties"
      aria-label={t('プロパティ', 'Properties')}
    >
      {head(bare && adder)}
      {declared?.problem && <p className="properties-hint">{declared.problem}</p>}
      {auto.length > 0 && !declared?.actor && !readOnly && (
        <p className="properties-hint">
          {t('Git user.email が未設定です。', 'Git user.email is not set.')}
        </p>
      )}
      {parsed.error && (
        <ErrorMessage
          className="properties-hint"
          text={t('frontmatter を読めません: ', 'Could not read the frontmatter: ') + parsed.error}
        />
      )}
      {problem && (
        <p className="properties-hint" role="alert">
          {problem}
        </p>
      )}
      {!showRaw && (
        <>
          {titled && (
            <TextField
              property="title"
              className="properties-title"
              label={t('タイトル', 'Title')}
              value={values.title}
              readOnly={readOnly}
              missing={required.has('title') && isEmptyValue(values.title)}
              placeholder={t('無題', 'Untitled')}
              onCommit={(value) => set(['title'], value)}
            />
          )}
          {described && (
            <TextField
              property="description"
              className="properties-description"
              label={t('説明', 'Description')}
              value={values.description}
              readOnly={readOnly}
              missing={required.has('description') && isEmptyValue(values.description)}
              placeholder={t('一文で', 'One sentence')}
              onCommit={(value) => set(['description'], value)}
            />
          )}
        </>
      )}
      {bare ? (
        custom && <div className="properties-actions">{custom}</div>
      ) : (
        <button
          type="button"
          className="properties-fold"
          aria-expanded={!shut}
          onClick={() => {
            setOpened(false);
            setFolded(!shut);
          }}
        >
          <Icon name={shut ? 'chevron' : 'chevronDown'} size={12} />
          {t('プロパティ', 'Properties')}
          {shut && rowKeys.length > 0 && <span className="properties-count">{rowKeys.length}</span>}
        </button>
      )}
      {!bare && !shut && (
        <>
          {showRaw ? (
            <RawProperties yaml={yaml} readOnly={readOnly} onChange={onChange} />
          ) : (
            <dl className="properties-rows">
              {rowKeys.map((key) => {
                const definition = definitions[key];
                const value = values[key];
                const kind = kindOf(definition, value, key);
                const missing =
                  required.has(key) && isEmptyValue(value) && definition?.auto !== 'last-change';
                return (
                  <div
                    key={key}
                    className="properties-row"
                    data-property={key}
                    data-missing={missing || undefined}
                  >
                    <dt>
                      <Icon
                        name={key === 'tags' ? 'tag' : (kindIcons[kind] ?? 'words')}
                        size={14}
                      />
                      <span className="properties-key" title={key}>
                        {label(key)}
                      </span>
                      {missing && (
                        <span className="properties-required">{t('必須', 'Required')}</span>
                      )}
                    </dt>
                    <dd>
                      {kind === 'relations' && declaration && scopeId && path ? (
                        <Relations
                          value={value}
                          declaration={declaration}
                          type={typeof values.type === 'string' ? values.type : undefined}
                          scopeId={scopeId}
                          path={path}
                          readOnly={readOnly}
                          onSet={(next) => set([key], next)}
                        />
                      ) : (
                        <Value
                          name={label(key)}
                          kind={kind}
                          value={value}
                          definition={definition}
                          options={
                            kind === 'type'
                              ? Object.keys(declaration?.types ?? {})
                              : definition?.options
                          }
                          readOnly={readOnly}
                          onSet={(next) => set([key], next)}
                        />
                      )}
                    </dd>
                    {!readOnly && !required.has(key) && key in values && (
                      <button
                        type="button"
                        className="properties-remove"
                        aria-label={t(`${label(key)} を削除`, `Remove ${label(key)}`)}
                        onClick={() => set([key], undefined)}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </dl>
          )}
          <div className="properties-actions">
            {adder}
            {custom}
            {showRaw && !parsed.error && (
              <button type="button" className="properties-toggle" onClick={() => setRaw(false)}>
                {t('プロパティで編集', 'Edit as properties')}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** One line of text, wrapped to show all of it and committed as it is typed. */
function TextField({
  property,
  className,
  label: name,
  value,
  readOnly,
  missing,
  placeholder,
  onCommit,
}: {
  property: string;
  className: string;
  label: string;
  value: YamlValue | undefined;
  readOnly: boolean;
  missing: boolean;
  placeholder: string;
  onCommit: (value: string) => void;
}) {
  // A line break is not part of the value, as in a one-line field.
  const oneLine = (text: string) => text.replace(/[\r\n]/g, '');
  return (
    <textarea
      data-property={property}
      className={className}
      aria-label={name}
      data-missing={missing || undefined}
      rows={1}
      value={oneLine(display(value))}
      placeholder={placeholder}
      readOnly={readOnly}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
      }}
      onChange={(event) => onCommit(oneLine(event.target.value))}
    />
  );
}

function Value({
  name,
  kind,
  value,
  definition,
  options,
  readOnly,
  onSet,
}: {
  name: string;
  kind: Kind;
  value: YamlValue | undefined;
  definition: PropertyDefinition | undefined;
  options: string[] | undefined;
  readOnly: boolean;
  onSet: (value: YamlValue) => void;
}): ReactNode {
  const listId = useId();
  if ((kind === 'select' || kind === 'type') && options?.length) {
    const current = typeof value === 'string' ? value : display(value);
    const known = options.includes(current);
    return (
      <select
        aria-label={name}
        value={current}
        disabled={readOnly}
        onChange={(event) => onSet(event.target.value)}
      >
        {!current && <option value="">{t('選択してください', 'Choose')}</option>}
        {current && !known && (
          <option value={current}>
            {t(`${current}（宣言にない値）`, `${current} (not declared)`)}
          </option>
        )}
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  if (kind === 'multi-select')
    return (
      <Chips
        name={name}
        value={
          Array.isArray(value) ? value.map(display) : isEmptyValue(value) ? [] : [display(value)]
        }
        suggestions={definition?.options}
        listId={listId}
        readOnly={readOnly}
        onSet={onSet}
      />
    );
  if (kind === 'datetime')
    return (
      <input
        type="datetime-local"
        aria-label={name}
        value={toLocalInput(value)}
        readOnly={readOnly}
        onChange={(event) =>
          onSet(event.target.value ? localTimestamp(new Date(event.target.value)) : '')
        }
      />
    );
  if (kind === 'actor-time')
    return (
      <span className="properties-static">
        {isEmptyValue(value) && definition?.auto === 'last-change' ? (
          t('未記録', 'Not recorded')
        ) : isStamp(value) ? (
          <Stamp value={value} />
        ) : (
          display(value)
        )}
      </span>
    );
  if (
    kind === 'text' ||
    kind === 'link' ||
    (kind === 'select' && !options?.length) ||
    kind === 'type'
  )
    return (
      <input
        aria-label={name}
        value={display(value)}
        readOnly={readOnly}
        onChange={(event) => onSet(event.target.value)}
      />
    );
  // Sources, relations, verification and anything nested: shown here, edited as YAML.
  const items = Array.isArray(value) ? value : isEmptyValue(value) ? [] : [value];
  return items.length ? (
    <ul className="properties-list">
      {items.map((item, index) => (
        <li key={index}>{isStamp(item) ? <Stamp value={item} /> : display(item)}</li>
      ))}
    </ul>
  ) : (
    <span className="properties-static empty">{NONE}</span>
  );
}

/**
 * A page's relations, picked rather than typed (ADR 015 stage 2, ADR 060): the
 * name from the relations the declaration lets a page of this type state, and
 * the target from the pages of the types that relation points at, or a URL. A
 * name or a target the declaration does not allow stays as written and is
 * marked, never dropped.
 */
function Relations({
  value,
  declaration,
  type,
  scopeId,
  path,
  readOnly,
  onSet,
}: {
  value: YamlValue | undefined;
  declaration: PropertyDeclaration;
  type: string | undefined;
  scopeId: string;
  path: string;
  readOnly: boolean;
  onSet: (value: YamlValue) => void;
}) {
  const listId = useId();
  const entries: YamlValue[] = Array.isArray(value)
    ? value
    : value === undefined || isEmptyValue(value)
      ? []
      : [value];
  const allowed = relationsFrom(declaration, type);
  // A relation being added is kept here until it has a name and a target.
  const [draft, setDraft] = useState<{ rel: string; target: string }>();
  // The pages are read when the field is first used, not for every page opened.
  const [wanted, setWanted] = useState(false);
  const pages = useResource(() => window.irori.ontologyPages(scopeId), [scopeId], {
    enabled: wanted && !readOnly,
  });
  const choices = (rel: string) => {
    const to = relationTarget(declaration.relations[rel]?.to);
    if (to === 'url') return undefined;
    return (pages.data ?? [])
      .filter(
        (page) => page.path !== path && (to === 'page' || (!!page.type && to.includes(page.type))),
      )
      .map((page) => ({
        link: linkTo(path, page.path),
        label: [page.title?.trim() || page.path.split('/').at(-1), page.type]
          .filter(Boolean)
          .join(' · '),
      }));
  };
  const row = (
    key: string,
    entry: { rel: string; target: string },
    change: (next: { rel: string; target: string }) => void,
    remove: () => void,
  ) => {
    const known = allowed.includes(entry.rel);
    const options = choices(entry.rel);
    const url = relationTarget(declaration.relations[entry.rel]?.to) === 'url';
    return (
      <li key={key} className="properties-relation">
        <select
          aria-label={t('関係', 'Relation')}
          value={entry.rel}
          disabled={readOnly}
          onChange={(event) => change({ ...entry, rel: event.target.value })}
        >
          {!entry.rel && <option value="">{t('選択してください', 'Choose')}</option>}
          {entry.rel && !known && (
            <option value={entry.rel}>
              {Object.prototype.hasOwnProperty.call(declaration.relations, entry.rel)
                ? t(`${entry.rel}（この種類からは使えません）`, `${entry.rel} (not from this type)`)
                : t(`${entry.rel}（宣言にない値）`, `${entry.rel} (not declared)`)}
            </option>
          )}
          {allowed.map((name) => (
            <option key={name} value={name} title={declaration.relations[name]?.description}>
              {name}
            </option>
          ))}
        </select>
        <input
          aria-label={t('関係の相手', 'Relation target')}
          type={url ? 'url' : 'text'}
          value={entry.target}
          readOnly={readOnly}
          list={options?.length ? `${listId}-${key}` : undefined}
          placeholder={url ? 'https://' : t('ページを選ぶ', 'Choose a page')}
          onFocus={() => setWanted(true)}
          onChange={(event) => change({ ...entry, target: event.target.value })}
        />
        {options?.length ? (
          <datalist id={`${listId}-${key}`}>
            {options.map((option) => (
              <option key={option.link} value={option.link} label={option.label} />
            ))}
          </datalist>
        ) : null}
        {!readOnly && (
          <button
            type="button"
            className="properties-remove"
            aria-label={t('この関係を削除', 'Remove this relation')}
            onClick={remove}
          >
            ×
          </button>
        )}
      </li>
    );
  };
  const text = (item: YamlValue, key: string) =>
    isRecord(item) && typeof item[key] === 'string' ? (item[key] as string) : '';
  return (
    <ul className="properties-relations">
      {entries.map((item, index) =>
        isRecord(item) ? (
          row(
            String(index),
            { rel: text(item, 'rel'), target: text(item, 'target') },
            // Keys the entry carries besides these two stay with it.
            (next) =>
              onSet(entries.map((other, at) => (at === index ? { ...item, ...next } : other))),
            () => onSet(entries.filter((_, at) => at !== index)),
          )
        ) : (
          <li key={index} className="properties-static">
            {display(item)}
          </li>
        ),
      )}
      {draft &&
        row(
          'new',
          draft,
          (next) => {
            // Written once it says something: a name and a target.
            if (next.rel && next.target.trim()) {
              setDraft(undefined);
              onSet([...entries, { rel: next.rel, target: next.target.trim() }]);
            } else setDraft(next);
          },
          () => setDraft(undefined),
        )}
      {!readOnly && !draft && (
        <li>
          <button
            type="button"
            className="properties-add-relation"
            disabled={!allowed.length}
            title={
              allowed.length
                ? undefined
                : t(
                    'この種類のページから使える関係は宣言されていません。',
                    'No relation is declared for a page of this type.',
                  )
            }
            onClick={() => {
              setWanted(true);
              setDraft({ rel: allowed[0] ?? '', target: '' });
            }}
          >
            {t('＋ 関係を追加', '+ Add a relation')}
          </button>
        </li>
      )}
    </ul>
  );
}

const isRecord = (value: unknown): value is Record<string, YamlValue> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function Chips({
  name,
  value,
  suggestions,
  listId,
  readOnly,
  onSet,
}: {
  name: string;
  value: string[];
  suggestions: string[] | undefined;
  listId: string;
  readOnly: boolean;
  onSet: (value: YamlValue) => void;
}) {
  const [draft, setDraft] = useState('');
  function add() {
    const item = draft.trim();
    setDraft('');
    if (item && !value.includes(item)) onSet([...value, item]);
  }
  function key(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      add();
    } else if (event.key === 'Backspace' && !draft && value.length) onSet(value.slice(0, -1));
  }
  return (
    <span className="properties-chips">
      {value.map((item) => (
        <span key={item} className="properties-chip" title={item}>
          <span className="properties-chip-text">{item}</span>
          {!readOnly && (
            <button
              type="button"
              aria-label={t(`${item} を外す`, `Remove ${item}`)}
              onClick={() => onSet(value.filter((other) => other !== item))}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {!readOnly && (
        <input
          aria-label={name}
          value={draft}
          list={suggestions?.length ? listId : undefined}
          placeholder={value.length ? '' : t('入力して Enter', 'Type and press Enter')}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={key}
          onBlur={add}
        />
      )}
      {suggestions?.length ? (
        <datalist id={listId}>
          {suggestions.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      ) : null}
    </span>
  );
}
