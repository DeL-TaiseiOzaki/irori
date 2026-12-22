import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../domain/i18n';
import { errorText } from './ErrorMessage';
import './viewers.css';

const host = window.irori;

/** How long typing rests before the page is drawn again. */
const settle = 300;

/**
 * A web page drawn as a browser would, beside its source (ADR 098). The host serves the
 * text — the editor's, saved or not — and the files it refers to in its vault to a frame
 * sandboxed to an opaque origin: its scripts run, but nothing reaches the network, the
 * window or irori's bridge. A web link opens in the browser after the person's click.
 */
export function HtmlPreview({
  scopeId,
  path,
  text,
  onEdit,
  onExternal,
  onLink,
}: {
  scopeId: string;
  path: string;
  text: string;
  /** Shows the source to edit; absent where the file cannot be edited. */
  onEdit?: () => void;
  onExternal(): void;
  onLink(url: string): void;
}) {
  const slot = useId();
  const frame = useRef<HTMLIFrameElement>(null);
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    // The first drawing comes at once; later ones wait for the typing to rest.
    const timer = setTimeout(
      () =>
        void host.htmlPreview(scopeId, path, text, slot).then(
          (next) => live && (setAddress(next), setError('')),
          (reason) => live && setError(errorText(reason)),
        ),
      address ? settle : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [scopeId, path, text, slot]);
  useEffect(() => () => void host.closeHtmlPreview(slot).catch(() => {}), [slot]);
  useEffect(() => {
    const message = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data as { irori?: unknown; href?: unknown } | null;
      if (data?.irori !== 'preview-link' || typeof data.href !== 'string') return;
      // A script can post this without a click; only one the person just made opens a link.
      if (!/^https?:/i.test(data.href) || !navigator.userActivation?.isActive) return;
      onLink(data.href);
    };
    window.addEventListener('message', message);
    return () => window.removeEventListener('message', message);
  }, [onLink]);
  return (
    <section className="html-preview" aria-label={t('HTML プレビュー', 'HTML preview')}>
      <div className="viewer-bar">
        <span className="viewer-kind">HTML</span>
        <span className="viewer-info" role="status">
          {t(
            'スクリプトはこのプレビュー内でのみ実行され、ネットワークには接続しません',
            'Scripts run only inside this preview, without network access',
          )}
        </span>
        {onEdit && (
          <button className="viewer-external" onClick={onEdit}>
            {t('ソースを編集', 'Edit source')}
          </button>
        )}
        <button className="viewer-external" onClick={onExternal}>
          {t('外部アプリで開く', 'Open in an external app')}
        </button>
      </div>
      {error ? (
        <div className="viewer-failure" role="alert">
          <p>{error}</p>
        </div>
      ) : (
        address && (
          <iframe
            ref={frame}
            className="html-preview-frame"
            title={path}
            src={address}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
          />
        )
      )}
    </section>
  );
}
