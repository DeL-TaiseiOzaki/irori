import { useEffect, useRef, useState } from 'react';
import { t } from '../../domain/i18n';
import { drawDiagram } from '../../editor/mermaid';
import { Icon } from '../Icon';
import { copyText } from './copy-text';
import type { CodeRun } from './highlight';

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const label = copied ? t('コピーしました', 'Copied') : t('コードをコピー', 'Copy code');
  return (
    <button
      type="button"
      className="reply-code-copy"
      aria-label={label}
      title={label}
      onClick={() => {
        if (!copyText(text)) return;
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1600);
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} size={13} />
    </button>
  );
}

/** A patch's lines, by what each does. */
const patchLine = (line: string) =>
  /^(\+\+\+|---|diff |index )/.test(line)
    ? 'patch-file'
    : line.startsWith('+')
      ? 'patch-add'
      : line.startsWith('-')
        ? 'patch-del'
        : line.startsWith('@@')
          ? 'patch-hunk'
          : '';

function Code({ code, language }: { code: string; language: string }) {
  const [runs, setRuns] = useState<{ code: string; runs?: CodeRun[] }>();
  const patch = /^(diff|patch)$/i.test(language);
  useEffect(() => {
    if (!language || patch) return;
    let live = true;
    void import('./highlight')
      .then((module) => module.highlighted(code, language))
      .then((found) => live && setRuns({ code, runs: found }))
      // Code without its marks is still the code.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [code, language, patch]);
  if (patch)
    return (
      <code className="patch">
        {code.split('\n').map((line, index) => (
          <span key={index} className={patchLine(line) || undefined}>
            {line || ' '}
          </span>
        ))}
      </code>
    );
  // Code still arriving keeps the marks of what has been read, and its new end is plain.
  const read = runs?.runs && code.startsWith(runs.code) ? runs : undefined;
  return (
    <code>
      {read?.runs!.map((run, index) =>
        run.kind ? (
          <span key={index} className={run.kind}>
            {run.text}
          </span>
        ) : (
          run.text
        ),
      )}
      {read ? code.slice(read.code.length) : code}
    </code>
  );
}

/** Mermaid writes its SVG as HTML does; a picture's has to be well-formed XML. */
function asPicture(drawn: string) {
  const svg = new DOMParser().parseFromString(drawn, 'text/html').querySelector('svg')!;
  const width = svg.viewBox.baseVal?.width;
  return {
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`,
    ...(width && { width: Math.ceil(width) }),
  };
}

/** A fenced Mermaid diagram, drawn as a picture: in one, an SVG runs and loads nothing. */
function Diagram({ code, onFail }: { code: string; onFail: () => void }) {
  const [svg, setSvg] = useState<{ url: string; width?: number }>();
  // A diagram is a picture in the colours of the theme it was drawn in, so it is drawn again.
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme);
  useEffect(() => {
    const watch = new MutationObserver(() => setTheme(document.documentElement.dataset.theme));
    watch.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    let live = true;
    drawDiagram(code)
      .then((drawn) => live && setSvg(asPicture(drawn)))
      .catch(() => live && onFail());
    return () => {
      live = false;
    };
  }, [code, theme]);
  return svg ? (
    <div className="reply-diagram">
      <img
        src={svg.url}
        // A wide one keeps its words legible and scrolls instead of shrinking further.
        style={svg.width ? { width: svg.width, minWidth: svg.width * 0.65 } : undefined}
        alt={t('図', 'Diagram')}
        onError={onFail}
      />
    </div>
  ) : (
    <p className="reply-diagram-wait">{t('図を描いています…', 'Drawing the diagram…')}</p>
  );
}

/**
 * A block of code: its language, a button that copies it, and the code marked as
 * the editor marks it. A Mermaid block shows its diagram once it has all arrived,
 * and its code when that cannot be drawn or when asked.
 */
export function CodeBlock({ code, info, live }: { code: string; info: string; live: boolean }) {
  // `ts:src/main.ts`, as many write it, names the file too.
  const [language, ...file] = info.split(':');
  const [asCode, setAsCode] = useState(false);
  const [failed, setFailed] = useState(false);
  const diagram = language.toLowerCase() === 'mermaid' && !live && !failed;
  useEffect(() => setFailed(false), [code]);
  return (
    <div className={`reply-code${info ? '' : ' unnamed'}`}>
      <div className="reply-code-bar">
        <span className="reply-code-name">{file.join(':') || language}</span>
        {diagram && (
          <button type="button" className="reply-code-view" onClick={() => setAsCode(!asCode)}>
            {asCode ? t('図', 'Diagram') : t('コード', 'Code')}
          </button>
        )}
        <CopyButton text={code} />
      </div>
      {diagram && !asCode ? (
        <Diagram code={code} onFail={() => setFailed(true)} />
      ) : (
        <pre>
          <Code code={code} language={language} />
        </pre>
      )}
    </div>
  );
}
