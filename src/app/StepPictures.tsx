import { useRef, useState } from 'react';
import type { AttachmentRef } from '../domain/attachments';
import { attachmentImageType } from '../domain/attachments';
import { t } from '../domain/i18n';
import { imageMimeType } from '../domain/viewers';
import { useAttachmentImages } from './Attachments';
import { Lightbox, type Picture as LargePicture } from './Lightbox';
import { usePathTarget } from './path-links';
import { useNear, usePictureUrl, useShown } from './reply/use-shown';
import './step-pictures.css';

interface Picture {
  key: string;
  name: string;
  /** Still being read while undefined. */
  src?: string;
  open?: () => void;
  place?: string;
}

/** The picture each thumbnail of the log shows, to gather a run's by its thumbnails. */
const onShow = new WeakMap<Element, LargePicture>();

/** A step's small pictures; a press shows one large, with the others of its run around it. */
function Thumbnails({ pictures, run }: { pictures: Picture[]; run: string }) {
  const [large, setLarge] = useState<{ pictures: LargePicture[]; start: number }>();
  const show = (pressed: HTMLElement) => {
    const log = pressed.closest('[role="log"]') ?? document;
    const all = [...log.querySelectorAll(`button[data-run="${CSS.escape(run)}"]`)];
    setLarge({
      pictures: all.map((button) => onShow.get(button)!),
      start: all.indexOf(pressed),
    });
  };
  return (
    <>
      <ul className="step-pictures" aria-label={t('このステップの画像', "This step's pictures")}>
        {pictures.map((picture) => (
          <li key={picture.key}>
            {picture.src ? (
              <button
                type="button"
                data-run={run}
                ref={(button) => {
                  if (!button) return;
                  const { src, name, open, place } = picture;
                  onShow.set(button, { src: src!, name, open, place });
                }}
                title={picture.name}
                aria-label={t(`${picture.name} を大きく表示`, `Show ${picture.name} large`)}
                onClick={(event) => show(event.currentTarget)}
              >
                <img src={picture.src} alt={picture.name} />
              </button>
            ) : (
              <span className="step-picture-wait" />
            )}
          </li>
        ))}
      </ul>
      {large && <Lightbox {...large} onClose={() => setLarge(undefined)} />}
    </>
  );
}

/** The pictures kept with the conversation, which are in no file (ADR 105). */
export function KeptPictures({
  attachments,
  scopeId,
  name,
  run,
}: {
  attachments: AttachmentRef[];
  /** Whose run it was: an SSH host keeps the pictures of its own. */
  scopeId?: string;
  /** The step's words, to tell one from another. */
  name: string;
  run: string;
}) {
  const refs = attachments.filter((ref) => attachmentImageType(ref.name));
  const images = useAttachmentImages(refs, scopeId);
  const pictures = refs
    .filter((ref) => images[ref.id] !== null)
    .map((ref) => ({ key: ref.id, name, src: images[ref.id] ?? undefined }));
  return pictures.length ? <Thumbnails pictures={pictures} run={run} /> : null;
}

/** The picture file a step read, drawn from the file once it comes near the view. */
export function FilePicture({ path, name, run }: { path: string; name: string; run: string }) {
  const place = useRef<HTMLDivElement>(null);
  const near = useNear(place);
  const link = usePathTarget(path, 'file');
  const found = useShown(link, near, true);
  const url = usePictureUrl(found, imageMimeType(path));
  if (!link || url === null || found?.state === 'none' || found?.state === 'waiting') return null;
  return (
    <div ref={place}>
      <Thumbnails
        run={run}
        pictures={[
          {
            key: path,
            name,
            src: url,
            ...(found?.state === 'found' && {
              open: () => link.open({ scopeId: found.scopeId, path: found.path }),
              place: found.path,
            }),
          },
        ]}
      />
    </div>
  );
}
