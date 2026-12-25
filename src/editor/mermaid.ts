import type { MermaidConfig } from 'mermaid';
import { t } from '../domain/i18n';

/** Mermaid is large, so it loads the first time a note or a reply shows a diagram. */
let loading: Promise<typeof import('mermaid').default> | undefined;
let diagrams = 0;

/** The diagram colours follow irori's theme, read when each diagram is drawn. */
function config(): MermaidConfig {
  // The page is light in every theme but the dark one.
  const dark = document.documentElement.dataset.theme === 'dark';
  return {
    startOnLoad: false,
    // Labels stay text, scripts and clicks are dropped (Mermaid's strict level).
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'neutral',
    fontFamily: getComputedStyle(document.body).fontFamily,
  };
}

async function draw(content: string) {
  loading ??= import('mermaid').then((module) => module.default);
  const mermaid = await loading;
  mermaid.initialize(config());
  const id = `irori-mermaid-${++diagrams}`;
  return { id, svg: (await mermaid.render(id, content)).svg };
}

/** A diagram as SVG, drawn once Mermaid has loaded; it fails with what is wrong with `content`. */
export async function drawDiagram(content: string): Promise<string> {
  return (await draw(content)).svg;
}

type Apply = (value: null | string | HTMLElement) => void;

/** The diagrams notes show, by the id each SVG carries: a change of theme draws them again. */
const shown = new Map<string, { content: string; apply: Apply }>();
let watching = false;

/** What each block asked for last: a drawing that ends after a later one is not shown. */
const latest = new WeakMap<Apply, string>();

const onPage = (id: string) => !!document.getElementById(id);

function remember(id: string, content: string, apply: Apply) {
  if (shown.size >= 64) for (const old of [...shown.keys()]) if (!onPage(old)) shown.delete(old);
  shown.set(id, { content, apply });
  if (watching) return;
  watching = true;
  new MutationObserver(() => {
    const drawn = [...shown];
    shown.clear();
    for (const [old, { content, apply }] of drawn) if (onPage(old)) mermaidPreview(content, apply);
  }).observe(document.documentElement, { attributeFilter: ['data-theme'] });
}

/**
 * A fenced `mermaid` block's preview: its diagram, or what is wrong with it. Crepe
 * sanitizes what is handed back.
 */
export function mermaidPreview(content: string, apply: Apply): void {
  latest.set(apply, content);
  if (!content.trim()) return apply(null);
  const theme = document.documentElement.dataset.theme;
  void draw(content)
    .then(({ id, svg }) => {
      // Words written meanwhile have their own drawing; a theme chosen meanwhile needs another.
      if (latest.get(apply) !== content) return;
      if (document.documentElement.dataset.theme !== theme) return mermaidPreview(content, apply);
      apply(svg);
      remember(id, content, apply);
    })
    .catch((error: unknown) => {
      const problem = document.createElement('p');
      problem.className = 'mermaid-error';
      problem.textContent = t(
        `図を描けません: ${error instanceof Error ? error.message : String(error)}`,
        `Cannot draw the diagram: ${error instanceof Error ? error.message : String(error)}`,
      );
      apply(problem);
    });
}
