import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useEffect, useId, useRef, useState } from 'react';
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
import type { Category, RenamedLayer, Space, VaultSettingsChange } from '../domain/types';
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
import type { VaultModels } from '../domain/agent-effort';
import { chooseVaultModels, currentVaultModels } from './device-settings';
import { VaultAgentDefaults } from './VaultAgentDefaults';
import { Dialog } from './Dialog';
import { LayerChoice } from './LayerChoice';
import { useFieldProblems } from './FieldProblem';
import { useVaultNotes, type NoteField } from './VaultNotes';
import { Icon } from './Icon';
import { ErrorMessage, errorText } from './ErrorMessage';
import { useAction } from './useAction';
import { useResource } from './useResource';
import { Button, IconButton } from './controls';

const host = window.irori;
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
}: {
  label: string;
  value: string;
  choices?: readonly Category[];
  placeholder?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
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
        onChange={(event) => onChange(event.target.value)}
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
}: {
  space: Space;
  /** `trashed` when its folder went to the trash too. */
  onRemoved: (trashed: boolean) => void;
  onClose: () => void;
  beforeRemove?: () => Promise<boolean>;
}) {
  const [trash, setTrash] = useState(false);
  const { busy, error, run } = useAction();
  // A vault on an SSH host only leaves this device's list; its folder there is never touched.
  const remote = space.host;
  // What happens unless the folder is asked to go too: the vault leaves the list.
  const label = t(`${space.name} を一覧から外す`, `Take ${space.name} off the list`);
  const trashed = !remote && trash;
  async function remove() {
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
        {remote ? (
          <p>
            {t(
              `この端末の一覧とワークスペースから外します。SSH ホスト「${remote.name}」のフォルダとそのファイルは、そのまま残ります。`,
              `It leaves this device's list and its workspaces. The folder on the SSH host ${remote.name} and its files stay as they are.`,
            )}
          </p>
        ) : (
          <RemoveLocal trash={trash} busy={busy} onTrash={setTrash} />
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
              trashed ? t('ゴミ箱に移す', 'Move to trash') : t('一覧から外す', 'Take off the list')
            }
            disabled={busy}
          />
        </div>
      </form>
    </Dialog>
  );
}

/** What removing a vault of this computer does, and the choice to trash its folder too. */
function RemoveLocal({
  trash,
  busy,
  onTrash,
}: {
  trash: boolean;
  busy: boolean;
  onTrash: (trash: boolean) => void;
}) {
  return (
    <>
      <p>
        {t(
          'この端末の一覧と、すべてのワークスペースから外します。フォルダとそのファイルは、ゴミ箱に移すことを選ばない限りそのまま残り、もう一度追加すると同じ vault として戻ります。',
          'It leaves this device’s list and every workspace. The folder and its files stay as they are unless you also move it to the trash, and adding the folder again brings the same vault back.',
        )}
      </p>
      <p className="hint">
        {t(
          'どちらの場合も、この vault の会話・下書き・検索インデックスなどの記録は irori のデータフォルダに残ります。',
          'Either way, this vault’s conversations, drafts, search index and other records stay in irori’s data folder.',
        )}
      </p>
      <CheckboxInput
        label={t('フォルダもゴミ箱に移す', 'Also move the folder to the trash')}
        value={trash}
        isDisabled={busy}
        onChange={onTrash}
      />
    </>
  );
}

export type VaultSettingsPart = 'notes' | 'models';

const layerIcons = { Knowledge_Base: 'book', contents: 'cloud' } as const;

/**
 * A brain's name, category, icon and colour, which of the Knowledge and Contents
 * layers it has (ADR 070), and the names of those layers and their folders. They are kept in the KB's
 * `.irori/scope.json`, so everyone who opens the brain sees the same tile.
 */
export function BrainSettings({
  space,
  initialPart,
  spaces,
  onSaved,
  onClose,
  beforeRename,
  onRemoved,
  running = false,
}: {
  space: Space;
  initialPart?: VaultSettingsPart;
  /** The workspace's brains, for the rail preview. */
  spaces: Space[];
  /** `renamed` holds the layer folders the save renamed, in order. */
  onSaved: (space: Space, renamed: RenamedLayer[]) => void;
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
  const current = brainAppearance(space);
  const [name, setName] = useState(space.name);
  const [vaultModels, setVaultModels] = useState<VaultModels>({});
  const [category, setCategory] = useState(space.category ? categoryName(space.category) : '');
  const [kind, setKind] = useState<IconKind>(current.mark.kind);
  const [glyph, setGlyph] = useState<BrainGlyph>(
    current.mark.kind === 'glyph' ? current.mark.glyph : 'book',
  );
  // The derived initial, offered when letters are chosen.
  const initial = brainAppearance({ scopeId: space.scopeId, name: space.name }).mark;
  const [text, setText] = useState(
    current.mark.kind === 'text' ? current.mark.text : initial.kind === 'text' ? initial.text : '',
  );
  const [picked, setPicked] = useState<{ bytes: Uint8Array; url: string }>();
  const [color, setColor] = useState<BrainColor>(current.color);
  // Whether the person chose an icon; an untouched one stays derived rather than written down.
  const [touched, setTouched] = useState({ icon: false });
  const [labels, setLabels] = useState(() => ({
    Knowledge_Base: space.labels?.Knowledge_Base ?? '',
    contents: space.labels?.contents ?? '',
  }));
  const [folders, setFolders] = useState(() => ({
    Knowledge_Base: knowledgeFolder(space) || defaultKnowledgeFolder,
    contents: baseName(layerFolder(space, 'contents')),
  }));
  // The layers the vault has (ADR 070); one left out keeps its name and folder as they are.
  const [chosen, setChosen] = useState<NamedLayer[]>(() => vaultLayers(space));
  const has = (layer: NamedLayer) => chosen.includes(layer);
  const notes = useVaultNotes(space, has('Knowledge_Base'));
  // The vault's root as the knowledge folder (ADR 035).
  const [knowledgeAtRoot, setKnowledgeAtRoot] = useState(!knowledgeFolder(space));
  // The vault's own files in Contents beside a named Knowledge folder (ADR 071).
  // Without Knowledge they are Contents anyway; with its folder at the root they cannot be.
  const [ownChosen, setOwnChosen] = useState(space.rootLayer === 'contents');
  const ownChoice = has('Knowledge_Base') && has('contents') && !knowledgeAtRoot;
  const ownInContents = has('contents') && (!has('Knowledge_Base') || (ownChoice && ownChosen));
  const chosenFolder = (layer: NamedLayer) =>
    layer === 'Knowledge_Base' && knowledgeAtRoot ? rootKnowledgeFolder : folders[layer].trim();
  const folderProblems = Object.fromEntries(
    namedLayers.map((layer) => [
      layer,
      (has(layer) &&
        chosenFolder(layer) !== rootKnowledgeFolder &&
        layerFolderProblem(chosenFolder(layer))) ||
        '',
    ]),
  ) as Record<NamedLayer, string>;
  const { busy: saving, error, setError, run } = useAction();
  const [removing, setRemoving] = useState(false);
  const textProblem =
    kind === 'text' && (!text.trim() || graphemes(text.trim()) > 2)
      ? t('1〜2 文字にしてください。', 'Use one or two characters.')
      : '';
  const imageProblem =
    kind === 'image' && !picked && !(current.mark.kind === 'image' && !touched.icon)
      ? t(
          'PNG・JPEG・GIF・WebP の画像を選択してください。',
          'Choose a PNG, JPEG, GIF or WebP image.',
        )
      : '';
  const problems = {
    name: name.trim() ? '' : t('名前を入力してください。', 'Enter a name.'),
    ...folderProblems,
    text: textProblem,
    image: imageProblem,
  };
  const fields = useFieldProblems<'name' | 'text' | 'image' | NamedLayer | NoteField>(
    { ...problems, ...notes.problems },
    { busy: saving, opened: notes.read ? (Object.keys(notes.problems) as NoteField[]) : undefined },
  );
  const named = fields.check('name');
  const letters = fields.check('text');
  const chosenImage = fields.check('image');
  const icon: BrainLook['icon'] = !touched.icon
    ? space.appearance?.icon
    : kind === 'glyph'
      ? { kind: 'glyph', glyph }
      : kind === 'text'
        ? { kind: 'text', text: text.trim() || '?' }
        : current.mark.kind === 'image'
          ? current.mark
          : undefined;
  const draft: Space = {
    ...space,
    labels,
    // The kind and the mark's lamps follow the layers as they are chosen (ADR 078).
    layers: declaredLayers(chosen),
    name: name.trim() || space.name,
    appearance: {
      icon: kind === 'image' && picked ? undefined : icon,
      color,
    },
  };
  const image = kind === 'image' ? picked?.url : undefined;
  const chooseIcon = (next: () => void) => {
    next();
    setTouched((value) => ({ ...value, icon: true }));
  };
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
    chooseIcon(() => setPicked({ bytes, url }));
  }
  // What the declaration keeps: the choice, where there is one to make.
  const wantsOwn = ownChoice && ownChosen;
  async function save() {
    if (saving) return;
    // What the notes' file holds wrong stops the sheet only once it is edited here.
    if (!fields.pass({ ...problems, ...(notes.change && notes.problems) })) return;
    await run(async () => {
      const renames = namedLayers.filter(
        (layer) =>
          has(layer) && chosenFolder(layer) !== shownFolder(baseName(layerFolder(space, layer))),
      );
      if (renames.length && beforeRename && !(await beforeRename()))
        throw Error(
          t(
            '開いているノートを保存できないため、フォルダの名前を変えられません。',
            'The open note could not be saved, so the folder cannot be renamed.',
          ),
        );
      // The agents' models are this device's, not the vault's: saved first, and put back when
      // the vault refuses the rest.
      const models = Object.keys(vaultModels);
      const before = currentVaultModels();
      if (models.length) await chooseVaultModels(vaultModels);
      const putBack = async () => {
        if (!models.length) return;
        await chooseVaultModels(
          Object.fromEntries(models.map((key) => [key, { fixed: before[key]?.fixed ?? null }])),
        );
      };
      const change: VaultSettingsChange = {
        name: name.trim(),
        category: categoryValue(category) ?? null,
        // The colour shown is written down; an untouched icon stays derived from the name.
        appearance: { icon: image ? undefined : icon, color },
        ...(image && { icon: picked!.bytes }),
        labels: {
          Knowledge_Base: labels.Knowledge_Base || null,
          contents: labels.contents || null,
        },
        // Sent only when chosen anew: a run in the vault keeps the layers it was told.
        ...(chosen.join() !== vaultLayers(space).join() && { layers: chosen }),
        ...(wantsOwn !== (space.rootLayer === 'contents') && {
          rootLayer: wantsOwn ? 'contents' : null,
        }),
        ...(renames.length && {
          folders: Object.fromEntries(renames.map((layer) => [layer, chosenFolder(layer)])),
        }),
        notes: notes.change,
      };
      const saved = await host.saveVaultSettings(space.scopeId, change).catch(async (reason) => {
        await putBack();
        throw reason;
      });
      if ('refused' in saved) {
        await putBack();
        return fields.refuse(saved.field, saved.refused);
      }
      onSaved(saved.space, saved.renamed);
    });
  }
  const others = spaces.filter((item) => item.scopeId !== space.scopeId).slice(0, 3);
  const sheet = (
    <Dialog
      label={t(`${kindWord(space)} の設定`, `${kindWord(space)} settings`)}
      className="modal-dialog brain-sheet-dialog"
      busy={saving}
      onClose={onClose}
    >
      <form
        className="brain-sheet on-stage"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        onChangeCapture={() => setError('')}
      >
        <header className="brain-sheet-header">
          <BrainTile space={draft} image={image} size={26} ring="stage" />
          <h2>{t(`${kindWord(draft)} の設定`, `${kindName(draft)} settings`)}</h2>
          <IconButton
            type="button"
            label={t('閉じる', 'Close')}
            icon={<Icon name="close" size={16} />}
            disabled={saving}
            onClick={onClose}
          />
        </header>
        <div className="brain-sheet-body" ref={body}>
          <section className="brain-sheet-identity">
            <div className="brain-sheet-hero">
              <BrainTile space={draft} image={image} size={112} ring="stage" />
            </div>
            <div className="brain-sheet-fields">
              <label>
                {t('名前', 'Name')}
                <input
                  aria-label={t('名前', 'Name')}
                  value={name}
                  maxLength={120}
                  onChange={(event) => setName(event.target.value)}
                  {...named.attributes}
                />
                {named.note}
              </label>
              <div className="brain-sheet-row">
                <span>{t('分類', 'Category')}</span>
                <CategoryField
                  label={t('分類', 'Category')}
                  value={category}
                  choices={categoryChoices(spaces)}
                  placeholder={t('なし', 'None')}
                  onChange={setCategory}
                />
                <span className="brain-sheet-path mono" title={space.root}>
                  <bdi dir="ltr">{space.root}</bdi>
                </span>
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
                <BrainTile space={draft} image={image} size={32} ring="active" />
                {others.slice(1).map((item) => (
                  <BrainTile key={item.scopeId} space={item} size={32} />
                ))}
              </div>
            </div>
            <div>
              <span>{t('マッピング', 'Mapping')}</span>
              <div className="preview-map">
                <BrainTile space={draft} image={image} size={44} />
                <strong>{draft.name}</strong>
              </div>
            </div>
            <div>
              <span>{t('ノート', 'Note')}</span>
              <div className="preview-note">
                <BrainTile space={draft} image={image} size={20} ring="stage" />
                {draft.name}
                <Icon name="chevron" size={12} />
                <Icon name="book" size={14} />
                {layerLabel(draft, 'Knowledge_Base')}
              </div>
            </div>
          </section>
          <section className="brain-sheet-layers">
            <h3>{t('層', 'Layers')}</h3>
            {running && (
              <p className="brain-sheet-note" role="status">
                {t('実行中のため層と削除はロックされています', 'Locked while an agent runs')}
              </p>
            )}
            <LayerChoice value={chosen} disabled={running} onChange={setChosen} />
            <div className="brain-sheet-layer-preview" aria-hidden="true">
              <span className="layer-chip active">
                <Icon name="schema" size={12} />
                Schema
              </span>
              <span className={`layer-chip ${has('Knowledge_Base') ? 'active' : 'off'}`}>
                <Icon name="book" size={12} />
                {layerLabel(draft, 'Knowledge_Base')}
              </span>
              <span className={`layer-chip ${has('contents') ? 'active' : 'off'}`}>
                <Icon name="cloud" size={12} />
                {layerLabel(draft, 'contents')}
              </span>
            </div>
            <div className="brain-sheet-layer-grid">
              <span />
              <span className="brain-sheet-layer-head">{t('表示名', 'Shown as')}</span>
              <span className="brain-sheet-layer-head">{t('フォルダ', 'Folder')}</span>
              {namedLayers.map((layer) => (
                <div
                  key={layer}
                  className="brain-sheet-layer"
                  role="group"
                  aria-label={defaultLayerLabel(layer)}
                >
                  <Icon name={layerIcons[layer]} size={15} className={`layer-icon ${layer}`} />
                  <input
                    value={labels[layer]}
                    maxLength={40}
                    disabled={!has(layer)}
                    placeholder={defaultLayerLabel(layer)}
                    aria-label={t(
                      `${defaultLayerLabel(layer)} の表示名`,
                      `${defaultLayerLabel(layer)} shown as`,
                    )}
                    onChange={(event) =>
                      setLabels((value) => ({ ...value, [layer]: event.target.value }))
                    }
                  />
                  <input
                    className="mono"
                    value={
                      layer === 'Knowledge_Base' && knowledgeAtRoot
                        ? rootKnowledgeFolder
                        : folders[layer]
                    }
                    disabled={
                      running || !has(layer) || (layer === 'Knowledge_Base' && knowledgeAtRoot)
                    }
                    maxLength={64}
                    aria-label={t(
                      `${defaultLayerLabel(layer)} のフォルダ`,
                      `${defaultLayerLabel(layer)} folder`,
                    )}
                    spellCheck={false}
                    onChange={(event) =>
                      setFolders((value) => ({ ...value, [layer]: event.target.value }))
                    }
                    {...fields.check(layer).attributes}
                  />
                  {fields.check(layer).note}
                  {layer === 'Knowledge_Base' && (
                    <CheckboxInput
                      className="brain-sheet-layer-root"
                      label={t(`${kindWord(draft)} のルート`, `The ${kindWord(draft)}'s root`)}
                      value={knowledgeAtRoot}
                      isDisabled={running || !has(layer)}
                      onChange={(atRoot) => {
                        fields.changed(layer);
                        setKnowledgeAtRoot(atRoot);
                      }}
                    />
                  )}
                  {layer === 'contents' && (
                    <CheckboxInput
                      className="brain-sheet-layer-root"
                      label={t(
                        `${kindWord(draft)} 直下のファイルも`,
                        `The ${kindWord(draft)}'s own files too`,
                      )}
                      value={ownInContents}
                      isDisabled={running || !ownChoice}
                      onChange={setOwnChosen}
                    />
                  )}
                </div>
              ))}
            </div>
          </section>
          {notes.section(fields.check)}
          <WorkFolderSection space={space} />
          <VaultAgentDefaults space={space} draft={vaultModels} onChange={setVaultModels} />
          <section className="brain-sheet-icons">
            <div className="brain-sheet-row">
              <h3>{t('アイコン', 'Icon')}</h3>
              <Segments
                label={t('アイコンの種類', 'Icon kind')}
                name="brain-icon-kind"
                value={kind}
                options={[
                  { value: 'glyph', label: t('記号', 'Symbol') },
                  { value: 'text', label: t('文字', 'Letters') },
                  { value: 'image', label: t('画像', 'Image') },
                ]}
                onChange={(value) => chooseIcon(() => setKind(value))}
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
                        onChange={() => chooseIcon(() => setGlyph(value))}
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
                  value={text}
                  maxLength={16}
                  onChange={(event) => chooseIcon(() => setText(event.target.value))}
                  {...letters.attributes}
                />
                {letters.note}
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
          </section>
          <section className="brain-sheet-colors">
            <h3>{t('色', 'Color')}</h3>
            <fieldset className="swatches">
              <legend className="sr-only">{t('色', 'Color')}</legend>
              {brainColors.map((value) => (
                <label key={value} data-checked={value === color}>
                  <input
                    type="radio"
                    name="brain-color"
                    value={value}
                    checked={value === color}
                    onChange={() => setColor(value)}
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
          </section>
        </div>
        <footer className="brain-sheet-footer">
          {onRemoved && (
            <Button
              type="button"
              className="danger"
              variant="ghost"
              size="md"
              label={t('一覧から外す', 'Take off the list')}
              icon={<Icon name={space.host ? 'close' : 'trash'} size={14} />}
              disabled={saving || running}
              onClick={() => setRemoving(true)}
            />
          )}
          {/* What stopped the save and is no one field's, beside the button that asked. */}
          <div className="brain-sheet-refusal">{error && <ErrorMessage text={error} />}</div>
          <Button
            type="button"
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={saving}
            onClick={onClose}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={saving ? t('保存中…', 'Saving…') : t('保存', 'Save')}
            icon={<Icon name="check" size={14} />}
            disabled={saving}
          />
        </footer>
      </form>
    </Dialog>
  );
  // The removal asks over the sheet, which stays as it was: cancelling returns to the
  // button that asked, and the sheet still returns to what opened it.
  return (
    <>
      {sheet}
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

/**
 * Where the vault's agents keep scratch files, intermediate results and trial
 * scripts on this device: `work` in the vault's contents unless another folder is
 * chosen. A change applies at once, as a connection's does. A vault on an SSH host
 * shows the folder its agents use there; it is chosen on that host, not here.
 */
function WorkFolderSection({ space }: { space: Space }) {
  const [revision, setRevision] = useState(0);
  const folder = useResource(() => host.workFolder(space.scopeId), [space.scopeId], {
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
          'エージェントの一時作業用です。irori が作成したセッション別の作業フォルダだけを、最終利用から 7 日後に自動削除します。',
          'For temporary agent files. After 7 days of inactivity, irori automatically deletes only the session folders it created.',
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
