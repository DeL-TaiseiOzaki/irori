import '../../../src/app/astryx-tokens.css';
import '../../../src/app/tokens.css';
import '../../../src/app/agent-panel.css';
import '../../../src/app/viewers.css';
import './view.css';
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import type { FileView } from '../../../src/domain/file-views';
import { setLanguage, t } from '../../../src/domain/i18n';
import type { FromFileView, ToFileView } from '../../../src/remote-control/file-view';
import type { PageFile } from './page-files';

/*
 * Shows one file a conversation made (ADR 111), in the phone's page and in the Android app: with
 * the window's own viewers where there is one. It has the file from the client that holds it, and
 * asks for nothing.
 */

const PdfView = lazy(() => import('../../../src/app/viewers/PdfView'));
const WordView = lazy(() => import('../../../src/app/viewers/WordView'));
const SlidesView = lazy(() => import('../../../src/app/viewers/SlidesView'));
const SheetView = lazy(() => import('../../../src/app/viewers/SheetView'));
const ImageView = lazy(() => import('../../../src/app/viewers/ImageView'));
const CsvPreview = lazy(() =>
  import('../../../src/app/CsvPreview').then((module) => ({ default: module.CsvPreview })),
);
const CodeBlock = lazy(() =>
  import('../../../src/app/reply/CodeBlock').then((module) => ({ default: module.CodeBlock })),
);
const NoteView = lazy(() => import('./NoteView'));
const PageView = lazy(() => import('./PageView'));

const native = (window as { ReactNativeWebView?: { postMessage(text: string): void } })
  .ReactNativeWebView;
function say(message: FromFileView) {
  if (native) native.postMessage(JSON.stringify(message));
  else if (parent !== window) parent.postMessage(message, '*');
}

interface Shown {
  view: FileView;
  path: string;
  files: PageFile[];
}
type Opening = Extract<ToFileView, { irori: 'view-open' }>;

/** Puts the pieces of a file together; calls back once it is whole. */
function receive(whole: (shown: Shown) => void) {
  let opening: Opening | undefined;
  let bytes = new Uint8Array(0);
  let at = 0;
  const finish = () => {
    if (!opening || at < opening.total) return;
    let from = 0;
    const files = opening.parts.map(({ length, ...part }) => ({
      ...part,
      bytes: bytes.slice(from, (from += length)),
    }));
    whole({ view: opening.view, path: opening.path, files });
    opening = undefined;
  };
  addEventListener('message', (event: MessageEvent<ToFileView | undefined>) => {
    // From the page that holds this one, or, in the app, from the app through this window:
    // never from the frame a shown page runs in.
    if (event.source !== (native ? window : parent)) return;
    const message = event.data;
    if (message?.irori === 'view-open') {
      setLanguage(message.language);
      document.documentElement.lang = message.language;
      opening = message;
      bytes = new Uint8Array(message.total);
      at = 0;
      finish();
    } else if (message?.irori === 'view-piece' && opening) {
      const piece = atob(message.data);
      for (let index = 0; index < piece.length; index++)
        bytes[at + index] = piece.charCodeAt(index);
      at += piece.length;
      finish();
    }
  });
}

class Guard extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? (
      <p className="error" role="alert">
        {t(
          `このファイルを表示できませんでした: ${this.state.error.message}`,
          `This file could not be shown: ${this.state.error.message}`,
        )}
      </p>
    ) : (
      this.props.children
    );
  }
}

const steps = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

function App() {
  const [shown, setShown] = useState<Shown>();
  const [zoom, setZoom] = useState(1);
  const [info, setInfo] = useState('');
  const [width, setWidth] = useState(document.documentElement.clientWidth);
  useEffect(() => {
    receive(setShown);
    say({ irori: 'view-ready' });
    const resize = () => setWidth(document.documentElement.clientWidth);
    addEventListener('resize', resize);
    return () => removeEventListener('resize', resize);
  }, []);
  const onLink = useCallback((url: string) => say({ irori: 'view-link', url }), []);
  const rest = useMemo(() => shown?.files.slice(1) ?? [], [shown]);
  if (!shown) return null;
  const { view, path, files } = shown;
  const { bytes } = files[0];
  const text = () => new TextDecoder().decode(bytes);
  const props = { bytes, zoom, width, onInfo: setInfo, onLink };
  const kind = view === 'table' ? 'csv' : view;
  // Words are set for the screen and follow its own text size; the rest is a picture of a page.
  const zooms = view !== 'note' && view !== 'text' && view !== 'table';
  const step = (by: number) => {
    const next = steps.indexOf(zoom) + by;
    if (steps[next]) setZoom(steps[next]);
  };
  return (
    <div className={`file-viewer file-viewer-${kind}`}>
      <div className={`viewer-body viewer-${kind}`}>
        <Guard>
          <Suspense fallback={<p className="hint">{t('開いています…', 'Opening…')}</p>}>
            {view === 'note' ? (
              <NoteView text={text()} images={rest} onLink={onLink} />
            ) : view === 'page' ? (
              <PageView path={path} files={files} zoom={zoom} onLink={onLink} />
            ) : view === 'table' ? (
              <CsvPreview text={text()} />
            ) : view === 'text' ? (
              <div className="note message-markdown">
                <CodeBlock code={text()} info={/\.([\w-]+)$/.exec(path)?.[1] ?? ''} live={false} />
              </div>
            ) : view === 'pdf' ? (
              <PdfView {...props} />
            ) : view === 'word' ? (
              <WordView {...props} />
            ) : view === 'slides' ? (
              <SlidesView {...props} />
            ) : view === 'sheet' ? (
              <SheetView {...props} />
            ) : (
              <ImageView {...props} path={path} />
            )}
          </Suspense>
        </Guard>
      </div>
      {zooms && (
        <div className="view-bar">
          <span role="status">{info}</span>
          <button
            type="button"
            aria-label={t('縮小', 'Zoom out')}
            disabled={zoom === steps[0]}
            onClick={() => step(-1)}
          >
            −
          </button>
          <button
            type="button"
            aria-label={t('拡大', 'Zoom in')}
            disabled={zoom === steps.at(-1)}
            onClick={() => step(1)}
          >
            ＋
          </button>
        </div>
      )}
    </div>
  );
}

const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => (document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light');
theme();
dark.addEventListener('change', theme);
createRoot(document.getElementById('root')!).render(<App />);
