import {
  memo,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type DragEvent,
  type RefObject,
} from 'react';
import {
  attachmentByteLimit,
  attachmentImageType,
  attachmentLimit,
  attachmentName,
  attachmentSize,
  type AttachmentRef,
} from '../domain/attachments';
import { t } from '../domain/i18n';
import { Icon } from './Icon';
import { IconButton } from './controls';
import { Lightbox } from './Lightbox';

const host = window.irori;

/** The words sent with files and nothing else, so the message says what it is for. */
export const attachedOnly = () =>
  t('添付したファイルを見てください。', 'Please look at the attached files.');

/** A file in the composer: on its way to irori's data directory, or kept there. */
export interface StagedAttachment {
  key: string;
  name: string;
  size: number;
  /** The image itself, for its thumbnail. */
  preview?: string;
  /** Set once irori keeps the file; the instruction sends this. */
  ref?: AttachmentRef;
}

function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
/** A pasted image has no name of its own; it gets one from its type. */
function fileName(file: File) {
  if (file.name) return file.name;
  const extension = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'bin';
  return `${t('貼り付け', 'pasted')}-${new Date().toISOString().replace(/[:.]/g, '-')}.${extension}`;
}

// The files of each composer's next instruction, by the composer's key, for as long as
// the window is open: a column hidden and shown again, or another vault shown in it and
// this one again, finds them with its words (#944).
const kept = new Map<string, StagedAttachment[]>();
const keptListeners = new Set<() => void>();
const noFiles: StagedAttachment[] = [];
let attached = 0;
let composers = 0;
function keep(key: string, items: StagedAttachment[]) {
  if (items.length) kept.set(key, items);
  else kept.delete(key);
  for (const listener of keptListeners) listener();
}
function watchKept(listener: () => void) {
  keptListeners.add(listener);
  return () => {
    keptListeners.delete(listener);
  };
}
/** Two composers exchange their files, as their drafts do when a column takes another's place. */
export function swapAttachments(a: string, b: string) {
  const [first, second] = [kept.get(a) ?? noFiles, kept.get(b) ?? noFiles];
  keep(a, second);
  keep(b, first);
}

/** Gives a composer the files a message already sent, for an edit of it: they stay its conversation's. */
export function restoreAttachments(key: string, refs: AttachmentRef[] = []) {
  keep(
    key,
    refs.map((ref) => ({ key: `attachment-${++attached}`, name: ref.name, size: ref.size, ref })),
  );
}

/**
 * The files attached to the next instruction. Each is kept by irori as soon as it
 * is added, so sending names files already in place; one removed before sending
 * is forgotten. With `key`, the list outlives the composer while the window is open.
 */
export function useAttachments(onError: (error: unknown) => void, key?: string) {
  // A composer without a key keeps its files while it is shown.
  const [own] = useState(() => `composer-${++composers}`);
  const store = key ?? own;
  useEffect(() => (key ? undefined : () => keep(own, noFiles)), [key, own]);
  const items = useSyncExternalStore(watchKept, () => kept.get(store) ?? noFiles);
  const setItems = (change: (list: StagedAttachment[]) => StagedAttachment[]) =>
    keep(store, change(kept.get(store) ?? noFiles));
  async function add(files: File[]) {
    const room = attachmentLimit - (kept.get(store) ?? noFiles).length;
    if (files.length > room)
      onError(
        t(
          `添付は 1 回に ${attachmentLimit} 個までです。`,
          `Up to ${attachmentLimit} files can be attached at once.`,
        ),
      );
    for (const file of files.slice(0, Math.max(room, 0))) {
      if (file.size > attachmentByteLimit) {
        onError(
          t(
            `${file.name} は 25 MiB を超えるため添付できません。`,
            `${file.name} is over 25 MiB and cannot be attached.`,
          ),
        );
        continue;
      }
      const key = `attachment-${++attached}`;
      const original = fileName(file);
      const name = attachmentName(original);
      const preview = attachmentImageType(name)
        ? await dataUrl(file).catch(() => undefined)
        : undefined;
      setItems((list) => [...list, { key, name, size: file.size, preview }]);
      try {
        const ref = await host.stageAttachment(original, new Uint8Array(await file.arrayBuffer()));
        // Removed while it was on its way: it is forgotten at once.
        if (!(kept.get(store) ?? noFiles).some((item) => item.key === key))
          void host.discardAttachment(ref.id).catch(() => {});
        else setItems((list) => list.map((item) => (item.key === key ? { ...item, ref } : item)));
      } catch (error) {
        setItems((list) => list.filter((item) => item.key !== key));
        onError(error);
      }
    }
  }
  function remove(key: string) {
    const item = (kept.get(store) ?? noFiles).find((entry) => entry.key === key);
    setItems((list) => list.filter((entry) => entry.key !== key));
    if (item?.ref) void host.discardAttachment(item.ref.id).catch(onError);
  }
  /** After sending: the files now belong to the conversation. */
  function clear() {
    setItems(() => noFiles);
  }
  const files = (list: FileList | null | undefined) => [...(list ?? [])];
  return {
    items,
    refs: items.flatMap((item) => (item.ref ? [item.ref] : [])),
    /** A file is still on its way to irori. */
    pending: items.some((item) => !item.ref),
    add,
    remove,
    clear,
    onPaste(event: ClipboardEvent) {
      const pasted = files(event.clipboardData?.files);
      if (!pasted.length) return;
      event.preventDefault();
      void add(pasted);
    },
    onDragOver(event: DragEvent) {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    },
    onDrop(event: DragEvent) {
      const dropped = files(event.dataTransfer?.files);
      if (!dropped.length) return;
      event.preventDefault();
      void add(dropped);
    },
  };
}
export type Attachments = ReturnType<typeof useAttachments>;

/** The paperclip: picks files to attach. */
export function AttachButton({
  attachments,
  disabled,
}: {
  attachments: Attachments;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const label = t('ファイルを添付', 'Attach files');
  return (
    <>
      <IconButton
        type="button"
        className="composer-tool"
        label={label}
        icon={<Icon name="attach" size={15} />}
        disabled={disabled || attachments.items.length >= attachmentLimit}
        onClick={() => input.current?.click()}
      />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = '';
          void attachments.add(picked);
        }}
      />
    </>
  );
}

/** Where irori can start the system's dictation: macOS and Windows. */
const dictationOffered =
  typeof navigator !== 'undefined' && /Mac|Win/.test(navigator.platform || navigator.userAgent);

/**
 * The microphone: puts the caret in the message box and starts the operating
 * system's dictation there (macOS 音声入力, Windows voice typing). The system
 * listens and types; irori records nothing.
 */
export function DictateButton({
  field,
  disabled,
  onError,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
  onError: (error: unknown) => void;
}) {
  if (!dictationOffered) return null;
  const label = t('音声入力', 'Dictate');
  return (
    <IconButton
      type="button"
      className="composer-tool"
      label={label}
      icon={<Icon name="mic" size={15} />}
      title={t('音声入力（OS の音声入力を使います）', "Dictate (uses the system's dictation)")}
      disabled={disabled}
      onClick={() => {
        const box = field.current;
        if (!box) return;
        box.focus();
        box.setSelectionRange(box.value.length, box.value.length);
        void host
          .dictate()
          .then((started) => {
            if (!started)
              onError(
                t(
                  '音声入力を起動できませんでした。OS の設定で音声入力を有効にしてください。',
                  "Could not start dictation. Turn on the system's dictation in its settings.",
                ),
              );
          })
          .catch(onError);
      }}
    />
  );
}

/** The files attached to the next instruction, above the message box. */
export function ComposerAttachments({ attachments }: { attachments: Attachments }) {
  if (!attachments.items.length) return null;
  return (
    <ul
      className="attachment-list composer-attachments"
      aria-label={t('添付ファイル', 'Attached files')}
    >
      {attachments.items.map((item) => (
        <li key={item.key} className={`attachment ${item.ref ? '' : 'pending'}`}>
          {item.preview ? (
            <img src={item.preview} alt="" className="attachment-thumb" />
          ) : (
            <Icon name="file" size={14} />
          )}
          <span className="attachment-name" title={item.name}>
            {item.name}
          </span>
          <small>{item.ref ? attachmentSize(item.size) : t('準備中…', 'Preparing…')}</small>
          <button
            type="button"
            aria-label={t(`${item.name} を外す`, `Remove ${item.name}`)}
            onClick={() => attachments.remove(item.key)}
          >
            <Icon name="close" size={11} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Images kept in irori's data directory, or on the SSH host of the vault named: null for
 * one no longer there.
 */
export function useAttachmentImages(refs: AttachmentRef[], scopeId?: string) {
  const [images, setImages] = useState<Record<string, string | null>>({});
  const key = refs.map((ref) => ref.id).join();
  useEffect(() => {
    let live = true;
    for (const ref of refs)
      void host
        .attachmentImage(ref.id, scopeId)
        .then((bytes) =>
          bytes
            ? dataUrl(
                new Blob([bytes as Uint8Array<ArrayBuffer>], {
                  type: attachmentImageType(ref.name),
                }),
              )
            : null,
        )
        .catch(() => null)
        .then((src) => live && setImages((known) => ({ ...known, [ref.id]: src })));
    return () => {
      live = false;
    };
  }, [key]);
  return images;
}

/** The pictures a message carried, side by side; a press shows one large. */
function SentPictures({
  pictures,
  images,
  onError,
}: {
  pictures: AttachmentRef[];
  images: Record<string, string | null>;
  onError: (error: unknown) => void;
}) {
  const [large, setLarge] = useState<string>();
  const shown = pictures.filter((ref) => images[ref.id]);
  return (
    <>
      <ul className="sent-pictures" aria-label={t('添付した画像', 'Attached pictures')}>
        {pictures.map((ref) => (
          <li key={ref.id}>
            {images[ref.id] ? (
              <button
                type="button"
                title={ref.name}
                aria-label={t(`${ref.name} を大きく表示`, `Show ${ref.name} large`)}
                onClick={() => setLarge(ref.id)}
              >
                <img src={images[ref.id]!} alt={ref.name} />
              </button>
            ) : (
              <span className="sent-picture-wait" />
            )}
          </li>
        ))}
      </ul>
      {large && (
        <Lightbox
          pictures={shown.map((ref) => ({
            src: images[ref.id]!,
            name: ref.name,
            open: () => void host.openAttachment(ref.id, true).catch(onError),
          }))}
          start={shown.findIndex((ref) => ref.id === large)}
          onClose={() => setLarge(undefined)}
        />
      )}
    </>
  );
}

const SentAttachment = memo(function SentAttachment({
  attachment,
  onError,
}: {
  attachment: AttachmentRef;
  onError: (error: unknown) => void;
}) {
  // Any file no longer on this device says so, as a missing image does (#1000).
  const [here, setHere] = useState<boolean>();
  useEffect(() => {
    let live = true;
    void host.attachmentHere(attachment.id).then(
      (value) => live && setHere(value),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [attachment.id]);
  return (
    <li className="attachment">
      <button
        type="button"
        title={attachment.name}
        aria-label={t(`${attachment.name} を開く`, `Open ${attachment.name}`)}
        onClick={() => void host.openAttachment(attachment.id).catch(onError)}
      >
        <Icon name="file" size={14} />
        <span className="attachment-name">{attachment.name}</span>
        <small>
          {here === false
            ? t('この端末にありません', 'Not on this device')
            : attachmentSize(attachment.size)}
        </small>
      </button>
    </li>
  );
});

/** The files a sent message carried, with it in the log; a file that does not open says why. */
export function MessageAttachments({
  attachments,
  onError,
}: {
  attachments?: AttachmentRef[];
  onError: (error: unknown) => void;
}) {
  const pictures = (attachments ?? []).filter((ref) => attachmentImageType(ref.name));
  const images = useAttachmentImages(pictures);
  if (!attachments?.length) return null;
  // A picture that cannot be read is named as any other file is.
  const drawn = pictures.filter((ref) => images[ref.id] !== null);
  const files = attachments.filter((ref) => !drawn.includes(ref));
  return (
    <>
      {drawn.length > 0 && <SentPictures pictures={drawn} images={images} onError={onError} />}
      {files.length > 0 && (
        <ul className="attachment-list" aria-label={t('添付ファイル', 'Attached files')}>
          {files.map((attachment) => (
            <SentAttachment key={attachment.id} attachment={attachment} onError={onError} />
          ))}
        </ul>
      )}
    </>
  );
}
