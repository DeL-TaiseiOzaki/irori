import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../../src/domain/i18n';
import type { PageFile } from './page-files';

/** The width a phone's browser gives a page that does not say it fits a phone. */
const desktopWidth = 980;

interface Size {
  /** It says it fits a phone. */
  fits: boolean;
  /** How wide it came out, and in a window how wide. */
  width: number;
  at: number;
  turns: boolean;
}

/**
 * A web page, running in a frame of its own with what came with it. Like a phone's browser, it
 * draws a page made for a wide window whole and small. A deck turned with the arrow keys gets
 * buttons for them.
 */
export default function PageView({
  path,
  files,
  zoom,
  onLink,
}: {
  path: string;
  files: PageFile[];
  zoom: number;
  onLink(url: string): void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [size, setSize] = useState<Size>();
  useLayoutEffect(() => {
    const measure = () =>
      setBox({ width: holder.current!.clientWidth, height: holder.current!.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(holder.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    let sent = false;
    const hear = (event: MessageEvent) => {
      const page = frame.current?.contentWindow;
      if (!page || event.source !== page) return;
      const data = event.data as ({ irori?: string; url?: string } & Partial<Size>) | undefined;
      if (data?.irori === 'page-ready' && !sent) {
        sent = true;
        page.postMessage({ irori: 'page-open', path, files }, '*');
      } else if (data?.irori === 'page-link') onLink(String(data.url));
      else if (data?.irori === 'page-size')
        setSize({
          fits: !!data.fits,
          width: Number(data.width) || 0,
          at: Number(data.at) || 0,
          turns: !!data.turns,
        });
    };
    addEventListener('message', hear);
    frame.current!.src = 'page.html';
    return () => removeEventListener('message', hear);
  }, [path, files]);
  // As wide as the phone until it has said otherwise, so that one that fits is measured there.
  const least = size && !size.fits ? Math.max(box.width, desktopWidth) : box.width;
  // The widest it has been: drawn wider, a page may ask for less and would swing between.
  const widest = useRef({ box: 0, width: 0 });
  if (widest.current.box !== box.width) widest.current = { box: box.width, width: 0 };
  if (size && size.width > size.at + 8)
    widest.current.width = Math.max(widest.current.width, size.width);
  const width = Math.min(Math.max(least, widest.current.width), 4 * box.width || least);
  const scale = (box.width / width || 1) * zoom;
  const turn = (key: string) =>
    frame.current?.contentWindow?.postMessage({ irori: 'page-key', key }, '*');
  return (
    <>
      <div ref={holder} className="page-holder">
        <div style={{ width: width * scale, height: box.height, overflow: 'hidden' }}>
          <iframe
            ref={frame}
            title={path}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            style={{
              width,
              height: box.height / scale,
              transform: `scale(${scale})`,
            }}
          />
        </div>
      </div>
      {size?.turns && (
        <div className="page-turns">
          <button type="button" onClick={() => turn('ArrowLeft')}>
            {t('‹ 前へ', '‹ Back')}
          </button>
          <button type="button" onClick={() => turn('ArrowRight')}>
            {t('次へ ›', 'Next ›')}
          </button>
        </div>
      )}
    </>
  );
}
