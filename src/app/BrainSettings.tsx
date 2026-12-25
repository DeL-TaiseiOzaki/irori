import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react';
import {
  brainAppearance,
  brainColorName,
  brainColors,
  brainGlyphs,
  categoryChoices,
  categoryName,
  categoryValue,
  graphemes,
  type BrainColor,
  type BrainGlyph,
  type BrainLook,
} from '../domain/brains';
import type { Category, RenamedLayer, Space } from '../domain/types';
import { presetCategories } from '../domain/types';
import {
  declaredLayers,
  defaultKnowledgeFolder,
  defaultLayerLabel,
  kindName,
  kindWord,
  knowledgeFolder,
  layerFolder,
  layerFolderProblem,
  layerLabel,
  namedLayers,
  rootKnowledgeFolder,
  shownFolder,
  vaultLayers,
  type NamedLayer,
} from '../domain/layers';
import { t } from '../domain/i18n';
import { baseName } from '../domain/paths';
import { BrainTile, glyphs } from './BrainTile';
import { VaultAgentDefaults } from './VaultAgentDefaults';
import { Dialog } from './Dialog';
import { LayerChoice } from './LayerChoice';
import { useFieldProblems } from './FieldProblem';
import { VaultNotes } from './VaultNotes';
import { useTypedFields, useVaultApply } from './VaultApply';
import { Icon } from './Icon';
import { ErrorMessage, errorText } from './ErrorMessage';
import { useAction } from './useAction';
import { useResource } from './useResource';
import { Button, IconButton } from './controls';

const host = window.irori;
/**
 * The layer folders typed or ticked and not moved yet, by vault: they wait for their button
 * also after the sheet was closed, until irori ends.
 */
const waiting = new Map<string, { typed: Record<string, string>; root?: boolean }>();
type IconKind = 'glyph' | 'text' | 'image';

// Names read at render time, so they follow the interface language.
function glyphName(glyph: BrainGlyph) {
  return {
    book: t('本', 'Book'),
    flask: t('フラスコ', 'Flask'),
    rocket: t('ロケット', 'Rocket'),
    landmark: t('建物', 'Landmark'),
    feather: t('羽根', 'Feather'),
    compass: t('コンパス', 'Compass'),
    bulb: t('電球', 'Light bulb'),
    globe: t('地球', 'Globe'),
    map: t('地図', 'Map'),
    users: t('人々', 'People'),
    user: t('人', 'Person'),
    building: t('ビル', 'Building'),
    briefcase: t('かばん', 'Briefcase'),
    code: t('コード', 'Code'),
    database: t('データベース', 'Database'),
    shield: t('盾', 'Shield'),
    star: t('星', 'Star'),
    heart: t('ハート', 'Heart'),
    leaf: t('葉', 'Leaf'),
    anchor: t('錨', 'Anchor'),
    target: t('的', 'Target'),
    box: t('箱', 'Box'),
    music: t('音楽', 'Music'),
    mountain: t('山', 'Mountain'),
  }[glyph];
}

function Segments<T extends string>({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="segments">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label key={option.value} data-checked={option.value === value}>
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * A category typed or picked: the presets and the workspace's own categories
 * are offered, and any other name becomes a new one. `categoryValue` reads it.
 */
export function CategoryField({
  label,
  value,
  choices = presetCategories,
  placeholder,
  disabled,
  onChange,
  input,
}: {
  label: string;
  value?: string;
  choices?: readonly Category[];
  placeholder?: string;
  disabled?: boolean;
  onChange?: (value: string) => void;
  /** A field's own value and handlers, in place of `value` and `onChange`. */
  input?: InputHTMLAttributes<HTMLInputElement>;
}) {
  const list = useId();
  return (
    <>
      <input
        className="category-field"
        aria-label={label}
        list={list}
        value={value}
        maxLength={40}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange?.(event.target.value)}
        {...input}
      />
      <datalist id={list}>
        {choices.map((choice) => (
          <option key={choice} value={categoryName(choice)} />
        ))}
      </datalist>
    </>
  );
}

/** Removes a vault from irori, and its folder too when the person asks for that. */
export function RemoveVault({
  space,
  onRemoved,
  onClose,
  beforeRemove,
  closeFirst,
}: {
  space: Space;
  /** `trashed` when its folder went to the trash too. */
  onRemoved: (trashed: boolean) => void;
  onClose: () => void;
  beforeRemove?: () => Promise<boolean>;
  /** It is open in a tab: the tabs close first, and it is removed once they have. */
  closeFirst?: (trashed: boolean) => void;
}) {
  const [trash, setTrash] = useState(false);
  const { busy, error, run } = useAction();
  // A vault on an SSH host only leaves this device's list; its folder there is never touched.
  const remote = space.host;
  // What happens unless the folder is asked to go too: the vault leaves the list.
  const label = t(`${space.name} を一覧から外す`, `Take ${space.name} off the list`);
  const trashed = !remote && trash;
  async function remove() {
    if (closeFirst) return closeFirst(trashed);
    await run(async () => {
      if (beforeRemove && !(await beforeRemove())) return;
      await host.removeSpace(space.scopeId, trashed);
      onRemoved(trashed);
    });
  }
  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          void remove();
        }}
      >
        <h2>{label}</h2>
        <p>
          {remote
            ? t(
                `SSH ホスト「${remote.name}」のフォルダとファイルは残ります。`,
                `The folder and files on ${remote.name} stay.`,
              )
            : t(
                'ゴミ箱に移さない限り、フォルダとファイルは残ります。',
                'The folder and its files stay unless you trash them.',
              )}
        </p>
        {!remote && (
          <CheckboxInput
            label={t('フォルダもゴミ箱に移す', 'Also move the folder to the trash')}
            value={trash}
            isDisabled={busy}
            onChange={setTrash}
          />
        )}
        <p className="hint mono">{space.root}</p>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            // The answer that keeps everything is the one a stray key gives.
            data-autofocus
            onClick={onClose}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={
              closeFirst
                ? trashed
                  ? t('タブを閉じてゴミ箱に移す', 'Close tab and move to trash')
                  : t('タブを閉じて外す', 'Close tab and take off')
                : trashed
                  ? t('ゴミ箱に移す', 'Move to trash')
                  : t('一覧から外す', 'Take off the list')
            }
            disabled={busy}
          />
        </div>
      </form>
    </Dialog>
  );
}

export type VaultSettingsPart = 'notes' | 'models';

const layerIcons = { Knowledge_Base: 'book', contents: 'cloud' } as const;

/**
 * A brain's name, category, icon and colour, which of the Knowledge and Contents
 * layers it has (ADR 070), and the names of those layers and their folders. They are kept in the KB's
 * `.irori/scope.json`, so everyone who opens the brain sees the same tile. Each
 * change applies as it is made; what moves files asks first (ADR 107).
 */
export function BrainSettings({
  space,
  initialPart,
  spaces,
  onSaved,
  onError,
  onClose,
  beforeRename,
  onRemoved,
  running = false,
}: {
  space: Space;
  initialPart?: VaultSettingsPart;
  /** The workspace's brains, for the rail preview. */
  spaces: Space[];
  /** One change was saved; `renamed` holds the layer folders it renamed, in order. */
  onSaved: (space: Space, renamed: RenamedLayer[]) => void;
  /** A change that failed after the sheet was closed. */
  onError: (error: Error) => void;
  onClose: () => void;
  /** Saves the open note before a folder it may be in moves; false stops the save. */
  beforeRename?: () => Promise<boolean>;
  /** The vault left irori; without it, the sheet offers no removal. */
  onRemoved?: (trashed: boolean) => void;
  /**
   * A run works in the vault: its name, look and layer names change, but its layer
   * folders and the vault itself stay where the run finds them (ADR 020 D5).
   */
  running?: boolean;
}) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = body.current;
    if (!initialPart || !list) return;
    const section = () => list.querySelector<HTMLElement>('[data-part="' + initialPart + '"]');
    // Scroll only the body. Moving the outer dialog hides its header.
    const place = () => {
      const target = section();
      if (target)
        list.scrollTop +=
          target.getBoundingClientRect().top - list.getBoundingClientRect().top - 20;
    };
    // Let the dialog take focus before moving to the requested section.
    const frame = requestAnimationFrame(() => {
      section()?.focus({ preventScroll: true });
      place();
    });
    // The parts above it are still reading what they show: the section keeps its place as they
    // grow, until the person moves the body themselves.
    const grown = new ResizeObserver(place);
    const watch = () => {
      for (const child of list.children) grown.observe(child);
    };
    const added = new MutationObserver(watch);
    watch();
    added.observe(list, { childList: true });
    const moved = ['wheel', 'pointerdown', 'keydown', 'input'];
    const stop = () => {
      grown.disconnect();
      added.disconnect();
    };
    for (const type of moved) list.addEventListener(type, stop, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      stop();
      for (const type of moved) list.removeEventListener(type, stop);
    };
  }, [initialPart]);
  const apply = useVaultApply(space, onSaved, onError);
  const text = useTypedFields(waiting.get(space.scopeId)?.typed);
  const current = brainAppearance(space);
  // A choice shows as soon as it is made, and goes back if it could not be saved.
  const [asked, setAsked] = useState<{
    color?: BrainColor;
    glyph?: BrainGlyph;
    layers?: NamedLayer[];
    own?: boolean;
  }>({});
  function choose<Key extends keyof typeof asked>(
    key: Key,
    value: (typeof asked)[Key],
    saved: Promise<boolean>,
  ) {
    setAsked((now) => ({ ...now, [key]: value }));
    void saved.then(() =>
      setAsked((now) => (now[key] === value ? { ...now, [key]: undefined } : now)),
    );
  }
  const color = asked.color ?? current.color;
  const glyph = asked.glyph ?? (current.mark.kind === 'glyph' ? current.mark.glyph : 'book');
  // Which chooser is on show: an image is chosen there before anything changes.
  const [kindChosen, setKind] = useState<IconKind>();
  const kind = kindChosen ?? current.mark.kind;
  // The derived initial, offered when letters are chosen.
  const initial = brainAppearance({ scopeId: space.scopeId, name: space.name }).mark;
  const keptLetters =
    current.mark.kind === 'text' ? current.mark.text : initial.kind === 'text' ? initial.text : '';
  const letters = text.value('letters', keptLetters);
  const [picked, setPicked] = useState<string>();

  const name = text.value('name', space.name);
  const keptCategory = space.category ? categoryName(space.category) : '';
  const labels = {
    Knowledge_Base: text.value('label:Knowledge_Base', space.labels?.Knowledge_Base ?? ''),
    contents: text.value('label:contents', space.labels?.contents ?? ''),
  };
  // The layers the vault has (ADR 070); one left out keeps its name and folder as they are.
  const chosen = asked.layers ?? vaultLayers(space);
  const has = (layer: NamedLayer) => chosen.includes(layer);

  // A folder moves files, so what is typed or ticked waits for its row's button.
  const keptFolder = {
    Knowledge_Base: knowledgeFolder(space) || defaultKnowledgeFolder,
    contents: baseName(layerFolder(space, 'contents')),
  };
  const folders = {
    Knowledge_Base: text.value('folder:Knowledge_Base', keptFolder.Knowledge_Base),
    contents: text.value('folder:contents', keptFolder.contents),
  };
  // The vault's root as the knowledge folder (ADR 035).
  const [rootAsked, setRootAsked] = useState(waiting.get(space.scopeId)?.root);
  useEffect(() => {
    const typed = Object.fromEntries(
      Object.entries(text.typed).filter(([row]) => row.startsWith('folder:')),
    );
    waiting.set(space.scopeId, { typed, root: rootAsked });
  }, [space.scopeId, text.typed, rootAsked]);
  const knowledgeAtRoot = rootAsked ?? !knowledgeFolder(space);
  const target = (layer: NamedLayer) =>
    layer === 'Knowledge_Base' && knowledgeAtRoot ? rootKnowledgeFolder : folders[layer].trim();
  const moves = (layer: NamedLayer) =>
    has(layer) && target(layer) !== shownFolder(baseName(layerFolder(space, layer)));
  const folderProblems = Object.fromEntries(
    namedLayers.map((layer) => [
      layer,
      (has(layer) && target(layer) !== rootKnowledgeFolder && layerFolderProblem(target(layer))) ||
        '',
    ]),
  ) as Record<NamedLayer, string>;
  // The move being confirmed.
  const [moving, setMoving] = useState<NamedLayer>();
  // The vault's own files in Contents beside a named Knowledge folder (ADR 071).
  // Without Knowledge they are Contents anyway; with its folder at the root they cannot be.
  const ownChoice = has('Knowledge_Base') && has('contents') && !!knowledgeFolder(space);
  const ownInContents =
    has('contents') &&
    (!has('Knowledge_Base') || (ownChoice && (asked.own ?? space.rootLayer === 'contents')));
  const [removing, setRemoving] = useState(false);

  const lettersProblem = (value: string) =>
    !value.trim() || graphemes(value.trim()) > 2
      ? t('1〜2 文字にしてください。', 'Use one or two characters.')
      : '';
  const problems = {
    name: name.trim() ? '' : t('名前を入力してください。', 'Enter a name.'),
    ...folderProblems,
    letters: kind === 'text' ? lettersProblem(letters) : '',
    image: '',
  };
  const fields = useFieldProblems<'name' | 'letters' | 'image' | NamedLayer>(problems);
  const named = fields.check('name');
  const lettered = fields.check('letters');
  const chosenImage = fields.check('image');

  const draft: Space = {
    ...space,
    labels,
    // The kind and the mark's lamps follow the layers as they are chosen (ADR 078).
    layers: declaredLayers(chosen),
    name: name.trim() || space.name,
    appearance: {
      icon:
        kind === 'glyph' && (asked.glyph || current.mark.kind === 'glyph')
          ? { kind: 'glyph', glyph }
          : kind === 'text' && text.typed.letters !== undefined
            ? { kind: 'text', text: letters.trim() || '?' }
            : space.appearance?.icon,
      color,
    },
  };

  /** Changes the icon and keeps the colour shown; an untouched icon stays derived from the name. */
  const saveIcon = (icon: BrainLook['icon']) =>
    apply.save('icon', (now) => ({ appearance: { icon, color: brainAppearance(now).color } }));
  function chooseKind(next: IconKind) {
    setKind(next);
    if (next === current.mark.kind) return;
    if (next === 'glyph') void saveIcon({ kind: 'glyph', glyph });
    else if (next === 'text' && !lettersProblem(letters))
      void saveIcon({ kind: 'text', text: letters.trim() });
  }
  async function pick(file: File) {
    if (file.size > 2 * 1024 * 1024)
      return fields.refuse(
        'image',
        t('画像は 2 MiB 以下にしてください。', 'Use an image of 2 MiB or less.'),
      );
    const bytes = new Uint8Array(await file.arrayBuffer());
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    setPicked(url);
    await apply.save('icon', (now) => ({
      appearance: { color: brainAppearance(now).color },
      icon: bytes,
    }));
    setPicked(undefined);
  }
  function chooseLayers(layers: NamedLayer[]) {
    choose(
      'layers',
      layers,
      apply.save('layers', (now) => ({
        layers,
        // The vault's own files are Contents only beside a Knowledge folder with a name.
        ...(now.rootLayer === 'contents' &&
          !(layers.length === 2 && knowledgeFolder(now)) && { rootLayer: null }),
      })),
    );
  }
  async function move(layer: NamedLayer) {
    const folder = target(layer);
    const saved = await apply.save(
      `folder:${layer}`,
      async (now) => {
        if (beforeRename && !(await beforeRename()))
          throw Error(
            t(
              '開いているノートを保存できないため、フォルダの名前を変えられません。',
              'The open note could not be saved, so the folder cannot be renamed.',
            ),
          );
        return {
          folders: { [layer]: folder },
          ...(folder === rootKnowledgeFolder &&
            now.rootLayer === 'contents' && {
              rootLayer: null,
            }),
        };
      },
      (field, words) => void fields.refuse(field as NamedLayer, words),
    );
    if (!saved) return;
    text.drop(`folder:${layer}`);
    if (layer === 'Knowledge_Base') setRootAsked(undefined);
  }
  /** The row's button, and Enter in its field: asks before files move. */
  const askMove = (layer: NamedLayer) => {
    if (!running && moves(layer) && fields.pass({ [layer]: folderProblems[layer] }))
      setMoving(layer);
  };

  const others = spaces.filter((item) => item.scopeId !== space.scopeId).slice(0, 3);
  /** Where the ✓ of a saved row stands: room that is there anyway, so nothing moves. */
  const tick = (row: string) => <span className="saved-slot">{apply.mark(row)}</span>;
  const sheet = (
    <Dialog
      label={t(`${kindWord(space)} の設定`, `${kindWord(space)} settings`)}
      className="modal-dialog brain-sheet-dialog"
      onClose={onClose}
    >
      <div className="brain-sheet on-stage">
        <header className="brain-sheet-header">
          <BrainTile space={draft} image={picked} size={26} ring="stage" />
          <h2>{t(`${kindWord(draft)} の設定`, `${kindName(draft)} settings`)}</h2>
          <IconButton
            type="button"
            label={t('閉じる', 'Close')}
            icon={<Icon name="close" size={16} />}
            onClick={onClose}
          />
        </header>
        <div className="brain-sheet-body" ref={body}>
          {apply.announce}
          <section className="brain-sheet-identity">
            <div className="brain-sheet-hero">
              <BrainTile space={draft} image={picked} size={112} ring="stage" />
            </div>
            <div className="brain-sheet-fields">
              <label>
                <span>
                  {t('名前', 'Name')}
                  {tick('name')}
                </span>
                <input
                  aria-label={t('名前', 'Name')}
                  maxLength={120}
                  {...text.field('name', {
                    kept: space.name,
                    check: named,
                    enter: () => void fields.pass({ name: problems.name }),
                    commit: (value) =>
                      !!value.trim() && apply.save('name', () => ({ name: value.trim() })),
                  })}
                />
                {named.note}
                {apply.problem('name')}
              </label>
              <div className="brain-sheet-row">
                <span>
                  {t('分類', 'Category')}
                  {tick('category')}
                </span>
                <CategoryField
                  label={t('分類', 'Category')}
                  choices={categoryChoices(spaces)}
                  placeholder={t('なし', 'None')}
                  input={text.field('category', {
                    kept: keptCategory,
                    commit: (value) =>
                      apply.save('category', () => ({ category: categoryValue(value) ?? null })),
                  })}
                />
                <span className="brain-sheet-path mono" title={space.root}>
                  <bdi dir="ltr">{space.root}</bdi>
                </span>
                {apply.problem('category')}
              </div>
            </div>
          </section>
          <section className="brain-sheet-previews" aria-label={t('プレビュー', 'Preview')}>
            <div>
              <span>{t('レール', 'Rail')}</span>
              <div className="preview-rail">
                {others.slice(0, 1).map((item) => (
                  <BrainTile key={item.scopeId} space={item} size={32} />
                ))}
                <BrainTile space={draft} image={picked} size={32} ring="active" />
                {others.slice(1).map((item) => (
                  <BrainTile key={item.scopeId} space={item} size={32} />
                ))}
              </div>
            </div>
            <div>
              <span>{t('マッピング', 'Mapping')}</span>
              <div className="preview-map">
                <BrainTile space={draft} image={picked} size={44} />
                <strong>{draft.name}</strong>
              </div>
            </div>
            <div>
              <span>{t('ノート', 'Note')}</span>
              <div className="preview-note">
                <BrainTile space={draft} image={picked} size={20} ring="stage" />
                {draft.name}
                <Icon name="chevron" size={12} />
                <Icon name="book" size={14} />
                {layerLabel(draft, 'Knowledge_Base')}
              </div>
            </div>
          </section>
          <section className="brain-sheet-icons">
            <div className="brain-sheet-row">
              <h3>
                {t('アイコン', 'Icon')}
                {tick('icon')}
              </h3>
              <Segments
                label={t('アイコンの種類', 'Icon kind')}
                name="brain-icon-kind"
                value={kind}
                options={[
                  { value: 'glyph', label: t('記号', 'Symbol') },
                  { value: 'text', label: t('文字', 'Letters') },
                  { value: 'image', label: t('画像', 'Image') },
                ]}
                onChange={chooseKind}
              />
            </div>
            {kind === 'glyph' && (
              <fieldset className="glyph-grid">
                <legend className="sr-only">{t('記号', 'Symbol')}</legend>
                {brainGlyphs.map((value) => {
                  const Glyph = glyphs[value];
                  return (
                    <label key={value} data-checked={value === glyph} title={glyphName(value)}>
                      <input
                        type="radio"
                        name="brain-glyph"
                        value={value}
                        aria-label={glyphName(value)}
                        checked={value === glyph}
                        onChange={() =>
                          choose('glyph', value, saveIcon({ kind: 'glyph', glyph: value }))
                        }
                      />
                      <Glyph width={19} height={19} strokeWidth={1.8} aria-hidden="true" />
                    </label>
                  );
                })}
              </fieldset>
            )}
            {kind === 'text' && (
              <label className="brain-sheet-text">
                {t('表示する文字', 'Characters to show')}
                <input
                  aria-label={t('表示する文字', 'Characters to show')}
                  maxLength={16}
                  {...text.field('letters', {
                    kept: keptLetters,
                    check: lettered,
                    enter: () => void fields.pass({ letters: problems.letters }),
                    commit: (value) =>
                      !lettersProblem(value) && saveIcon({ kind: 'text', text: value.trim() }),
                  })}
                />
                {lettered.note}
              </label>
            )}
            {kind === 'image' && (
              <label className="brain-sheet-image">
                <span className="file-button">
                  <Icon name="folder" size={15} />
                  {t('画像を選ぶ', 'Choose an image')}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  aria-label={t('アイコンの画像', 'Icon image')}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file)
                      void pick(file).catch((error) => fields.refuse('image', errorText(error)));
                  }}
                  {...chosenImage.attributes}
                />
                {chosenImage.note}
              </label>
            )}
            {apply.problem('icon')}
          </section>
          <section className="brain-sheet-colors">
            <h3>
              {t('色', 'Color')}
              {tick('color')}
            </h3>
            <fieldset className="swatches">
              <legend className="sr-only">{t('色', 'Color')}</legend>
              {brainColors.map((value) => (
                <label key={value} data-checked={value === color}>
                  <input
                    type="radio"
                    name="brain-color"
                    value={value}
                    checked={value === color}
                    onChange={() =>
                      choose(
                        'color',
                        value,
                        apply.save('color', (now) => ({
                          appearance: { icon: now.appearance?.icon, color: value },
                        })),
                      )
                    }
                  />
                  <span
                    className="swatch"
                    style={{ background: `var(--t-${value})`, color: `var(--t-${value}-fg)` }}
                  >
                    {value === color && <Icon name="check" size={15} strokeWidth={2.4} />}
                  </span>
                  {brainColorName(value)}
                </label>
              ))}
            </fieldset>
            {apply.problem('color')}
          </section>
          <section className="brain-sheet-layers">
            <h3>
              {t('層', 'Layers')}
              {tick('layers')}
            </h3>
            {running && (
              <p className="brain-sheet-note" role="status">
                {t('実行中のため層と削除はロックされています', 'Locked while an agent runs')}
              </p>
            )}
            <LayerChoice value={chosen} disabled={running} onChange={chooseLayers} />
            {apply.problem('layers')}
            <div className="brain-sheet-layer-grid">
              <span />
              <span className="brain-sheet-layer-head">{t('表示名', 'Shown as')}</span>
              <span className="brain-sheet-layer-head">{t('フォルダ', 'Folder')}</span>
              <span />
              {namedLayers.map((layer) => {
                const row = [`label:${layer}`, `folder:${layer}`];
                if (layer === 'contents') row.push('rootLayer');
                const saved = row.find(apply.saved);
                const folderCheck = fields.check(layer);
                return (
                  <div
                    key={layer}
                    className="brain-sheet-layer"
                    role="group"
                    aria-label={defaultLayerLabel(layer)}
                  >
                    {saved ? (
                      apply.mark(saved)
                    ) : (
                      <Icon name={layerIcons[layer]} size={15} className={`layer-icon ${layer}`} />
                    )}
                    <input
                      maxLength={40}
                      disabled={!has(layer)}
                      placeholder={defaultLayerLabel(layer)}
                      aria-label={t(
                        `${defaultLayerLabel(layer)} の表示名`,
                        `${defaultLayerLabel(layer)} shown as`,
                      )}
                      {...text.field(`label:${layer}`, {
                        kept: space.labels?.[layer] ?? '',
                        commit: (value) =>
                          apply.save(`label:${layer}`, () => ({
                            labels: { [layer]: value.trim() || null },
                          })),
                      })}
                    />
                    <input
                      className="mono"
                      disabled={
                        running || !has(layer) || (layer === 'Knowledge_Base' && knowledgeAtRoot)
                      }
                      maxLength={64}
                      aria-label={t(
                        `${defaultLayerLabel(layer)} のフォルダ`,
                        `${defaultLayerLabel(layer)} folder`,
                      )}
                      spellCheck={false}
                      {...text.field(`folder:${layer}`, {
                        kept: keptFolder[layer],
                        check: folderCheck,
                        enter: () => askMove(layer),
                        back: () => fields.changed(layer),
                      })}
                      {...(layer === 'Knowledge_Base' &&
                        knowledgeAtRoot && { value: rootKnowledgeFolder })}
                    />
                    <span className="brain-sheet-layer-move">
                      {moves(layer) && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          label={t('変更', 'Rename')}
                          disabled={running}
                          onClick={() => askMove(layer)}
                        />
                      )}
                    </span>
                    {folderCheck.note}
                    {apply.problem(`folder:${layer}`)}
                    {apply.problem(`label:${layer}`)}
                    {layer === 'Knowledge_Base' && (
                      <CheckboxInput
                        className="brain-sheet-layer-root"
                        label={t(`${kindWord(draft)} のルート`, `The ${kindWord(draft)}'s root`)}
                        value={knowledgeAtRoot}
                        isDisabled={running || !has(layer)}
                        onChange={(atRoot) => {
                          fields.changed(layer);
                          setRootAsked(atRoot === !knowledgeFolder(space) ? undefined : atRoot);
                        }}
                      />
                    )}
                    {layer === 'contents' && (
                      <>
                        <CheckboxInput
                          className="brain-sheet-layer-root"
                          label={t(
                            `${kindWord(draft)} 直下のファイルも`,
                            `The ${kindWord(draft)}'s own files too`,
                          )}
                          value={ownInContents}
                          isDisabled={running || !ownChoice}
                          onChange={(own) =>
                            choose(
                              'own',
                              own,
                              apply.save('rootLayer', () => ({
                                rootLayer: own ? 'contents' : null,
                              })),
                            )
                          }
                        />
                        {apply.problem('rootLayer')}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
          <VaultNotes space={space} enabled={has('Knowledge_Base')} apply={apply} />
          <WorkFolderSection space={space} />
          <VaultAgentDefaults space={space} apply={apply} />
        </div>
        {onRemoved && (
          <footer className="brain-sheet-footer">
            <Button
              type="button"
              className="danger"
              variant="ghost"
              size="md"
              label={t('一覧から外す', 'Take off the list')}
              icon={<Icon name={space.host ? 'close' : 'trash'} size={14} />}
              disabled={running}
              onClick={() => setRemoving(true)}
            />
          </footer>
        )}
      </div>
    </Dialog>
  );
  // Both questions are asked over the sheet, which stays as it was: cancelling returns to
  // the button that asked, and the sheet still returns to what opened it.
  return (
    <>
      {sheet}
      {moving && (
        <MoveFolder
          from={shownFolder(baseName(layerFolder(space, moving)))}
          to={target(moving)}
          onConfirm={() => move(moving)}
          onClose={() => setMoving(undefined)}
        />
      )}
      {removing && onRemoved && (
        <RemoveVault
          space={space}
          beforeRemove={beforeRename}
          onRemoved={onRemoved}
          onClose={() => setRemoving(false)}
        />
      )}
    </>
  );
}

/** Renaming a layer's folder moves its files: which folder becomes which, and yes or no. */
function MoveFolder({
  from,
  to,
  onConfirm,
  onClose,
}: {
  from: string;
  to: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const label = t('フォルダを変更', 'Rename the folder');
  const shown = (folder: string) =>
    folder === rootKnowledgeFolder ? t('vault のルート', 'Vault root') : `${folder}/`;
  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          void onConfirm().finally(onClose);
        }}
      >
        <h2>{label}</h2>
        <p className="mono">
          {shown(from)} → {shown(to)}
        </p>
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            data-autofocus
            onClick={onClose}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={t('変更する', 'Rename')}
            disabled={busy}
          />
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Where the vault's agents keep scratch files, intermediate results and trial
 * scripts on this device: `work` in the vault's contents unless another folder is
 * chosen. A change applies at once, as a connection's does. A vault on an SSH host
 * shows the folder its agents use there; it is chosen on that host, not here.
 */
function WorkFolderSection({ space }: { space: Space }) {
  const [revision, setRevision] = useState(0);
  // The default one moves with the Contents folder.
  const contents = layerFolder(space, 'contents');
  const folder = useResource(() => host.workFolder(space.scopeId), [space.scopeId, contents], {
    refresh: revision,
  });
  const { busy, error, run } = useAction();
  const change = (operation: () => Promise<unknown>) =>
    run(async () => {
      await operation();
      setRevision((value) => value + 1);
    });
  const current = folder.data;
  return (
    <section className="brain-sheet-work" aria-label={t('作業フォルダ', 'Work folder')}>
      <div className="brain-sheet-row">
        <h3>{t('作業フォルダ', 'Work folder')}</h3>
        <span className="brain-sheet-path mono" title={current?.path}>
          <bdi dir="ltr">{current?.path}</bdi>
        </span>
      </div>
      <small>
        {t(
          'irori が作るセッション別フォルダは、最終利用から 7 日後に削除',
          'Session folders irori makes are deleted 7 days after last use',
        )}
      </small>
      {current?.missing && (
        <small role="alert">
          {t(
            `${current.missing} が見つからないため、既定のフォルダを使っています。`,
            `${current.missing} is not there, so the default folder is used.`,
          )}
        </small>
      )}
      {space.host ? (
        <small>
          {t(
            `SSH ホスト「${space.host.name}」のフォルダです。`,
            `A folder on the SSH host ${space.host.name}.`,
          )}
        </small>
      ) : (
        <div className="brain-sheet-work-actions">
          <Button
            type="button"
            variant="secondary"
            size="md"
            label={t('開く', 'Open')}
            icon={<Icon name="folder" size={15} />}
            disabled={busy || !current}
            onClick={() => void run(() => host.openWorkFolder(space.scopeId))}
          />
          <Button
            type="button"
            variant="secondary"
            size="md"
            label={t('フォルダを選ぶ', 'Choose a folder')}
            disabled={busy}
            onClick={() =>
              void change(async () => {
                const chosen = await host.chooseFolder();
                if (chosen) await host.setWorkFolder(space.scopeId, chosen);
              })
            }
          />
          {current?.chosen && (
            <Button
              type="button"
              variant="secondary"
              size="md"
              label={t('既定に戻す', 'Use the default')}
              disabled={busy}
              onClick={() => void change(() => host.setWorkFolder(space.scopeId, null))}
            />
          )}
        </div>
      )}
      {(error || folder.error) && <ErrorMessage text={error || folder.error!} />}
    </section>
  );
}
