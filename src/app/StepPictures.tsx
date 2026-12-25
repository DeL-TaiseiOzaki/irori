import { useRef, useState } from 'react';
import type { AttachmentRef } from '../domain/attachments';
import { attachmentImageType } from '../domain/attachments';
import { t } from '../domain/i18n';
import { baseName } from '../domain/paths';
import { imageMimeType } from '../domain/viewers';
import { useAttachmentImages } from './Attachments';
import { Lightbox } from './Lightbox';
import { usePathTarget } from './path-links';
import { useNear, usePictureUrl, useShown } from './reply/use-shown';
import './step-pictures.css';

interface Picture {
  key: string;
  name: string;
  /** Still being read while undefined. */
  src?: string;
  open?: () => void;
}

/** A step's small pictures; a press shows one large. */
function Thumbnails({ pictures }: { pictures: Picture[] }) {
  const [large, setLarge] = useState<string>();
  const shown = pictures.filter((picture) => picture.src);
  return (
    <>
      <ul className="step-pictures" aria-label={t('このステップの画像', "This step's pictures")}>
        {pictures.map((picture) => (
          <li key={picture.key}>
            {picture.src ? (
              <button
                type="button"
                title={picture.name}
                aria-label={t(`${picture.name} を大きく表示`, `Show ${picture.name} large`)}
                onClick={() => setLarge(picture.key)}
              >
                <img src={picture.src} alt={picture.name} />
              </button>
            ) : (
              <span className="step-picture-wait" />
            )}
          </li>
        ))}
      </ul>
      {large && (
        <Lightbox
          pictures={shown.map(({ src, name, open }) => ({ src: src!, name, open }))}
          start={shown.findIndex((picture) => picture.key === large)}
          onClose={() => setLarge(undefined)}
        />
      )}
    </>
  );
}

/** The pictures kept with the conversation, which are in no file (ADR 105). */
export function KeptPictures({
  attachments,
  scopeId,
  name,
}: {
  attachments: AttachmentRef[];
  /** Whose run it was: an SSH host keeps the pictures of its own. */
  scopeId?: string;
  /** What the step was about, to tell one from another. */
  name: string;
}) {
  const refs = attachments.filter((ref) => attachmentImageType(ref.name));
  const images = useAttachmentImages(refs, scopeId);
  const pictures = refs
    .filter((ref) => images[ref.id] !== null)
    .map((ref) => ({ key: ref.id, name, src: images[ref.id] ?? undefined }));
  return pictures.length ? <Thumbnails pictures={pictures} /> : null;
}

/** The picture file a step read, drawn from the file once it comes near the view. */
export function FilePicture({ path }: { path: string }) {
  const place = useRef<HTMLDivElement>(null);
  const near = useNear(place);
  const link = usePathTarget(path, 'file');
  const found = useShown(link, near, true);
  const url = usePictureUrl(found, imageMimeType(path));
  if (!link || url === null || found?.state === 'none' || found?.state === 'waiting') return null;
  return (
    <div ref={place}>
      <Thumbnails
        pictures={[
          {
            key: path,
            name: baseName(path),
            src: url,
            ...(found?.state === 'found' && {
              open: () => link.open({ scopeId: found.scopeId, path: found.path }),
            }),
          },
        ]}
      />
    </div>
  );
}
