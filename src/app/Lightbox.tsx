import { useEffect, useRef, useState } from 'react';
import { t } from '../domain/i18n';
import { IconButton } from './controls';
import { Icon } from './Icon';
import './lightbox.css';

export interface Picture {
  src: string;
  name: string;
  /** Opens it outside irori, or, with `place`, on the stage. */
  open?: () => void;
  /** Its path, when it is a file of a vault. */
  place?: string;
}

/**
 * A picture of a conversation large over the window (ADR 105): Escape or a press beside it
 * closes, ← and → go between those it came with.
 */
export function Lightbox({
  pictures,
  start,
  onClose,
}: {
  pictures: Picture[];
  start: number;
  onClose: () => void;
}) {
  const [at, setAt] = useState(start);
  const dialog = useRef<HTMLDialogElement>(null);
  // The dialog itself takes the focus: the arrows work at once, and no button looks chosen.
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.focus();
  }, []);
  const picture = pictures[Math.min(at, pictures.length - 1)];
  const several = pictures.length > 1;
  const step = (by: number) => setAt((now) => (now + by + pictures.length) % pictures.length);
  return (
    <dialog
      ref={dialog}
      className="lightbox"
      tabIndex={-1}
      aria-label={picture.name}
      onClose={onClose}
      onClick={(event) => {
        if (!(event.target as Element).closest('img, button, footer')) dialog.current?.close();
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') step(-1);
        else if (event.key === 'ArrowRight') step(1);
        else return;
        event.preventDefault();
      }}
    >
      <div className="lightbox-stage">
        {several && (
          <IconButton
            variant="secondary"
            label={t('前の画像', 'Previous picture')}
            icon={<Icon name="chevronLeft" size={18} />}
            onClick={() => step(-1)}
          />
        )}
        <img src={picture.src} alt={picture.name} />
        {several && (
          <IconButton
            variant="secondary"
            label={t('次の画像', 'Next picture')}
            icon={<Icon name="chevron" size={18} />}
            onClick={() => step(1)}
          />
        )}
      </div>
      <footer>
        <span title={picture.name}>{picture.name}</span>
        {several && (
          <small aria-live="polite">
            {at + 1} / {pictures.length}
          </small>
        )}
        {picture.open && (
          <IconButton
            label={
              picture.place
                ? t(`${picture.place} を開く`, `Open ${picture.place}`)
                : t('外部で開く', 'Open outside irori')
            }
            icon={<Icon name={picture.place ? 'arrow' : 'external'} size={15} />}
            onClick={() => {
              // The stage lies under the viewer.
              if (picture.place) dialog.current?.close();
              picture.open!();
            }}
          />
        )}
        <IconButton
          label={t('閉じる', 'Close')}
          title={t('閉じる (Esc)', 'Close (Esc)')}
          icon={<Icon name="close" size={16} />}
          onClick={() => dialog.current?.close()}
        />
      </footer>
    </dialog>
  );
}
