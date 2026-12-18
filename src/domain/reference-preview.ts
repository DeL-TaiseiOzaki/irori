import type { Document } from './types';
import { splitPage } from './properties';
import { clipStart } from './clip-text';

/** A bounded, plain-text projection: never render Markdown, HTML or remote assets. */
export function referencePreview(doc: Pick<Document, 'path' | 'text' | 'viewer'>) {
  const title = doc.path.split('/').at(-1) ?? doc.path;
  if (doc.viewer) return { title, excerpt: '', unavailable: true, truncated: false };
  const limit = 12_000;
  const source = clipStart(doc.text, limit);
  const page = splitPage(source);
  // Share the editor's exact frontmatter boundaries. Do not mistake ---suffix
  // for a closing delimiter or show a partially scanned property block.
  const body = page.head ? page.body : /^\uFEFF?---\r?\n/.test(source) ? '' : source;
  const text = body.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  let fence: { marker: string; size: number } | undefined;
  let heading: string | undefined;
  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = { marker: marker[0], size: marker.length };
      else if (marker[0] === fence.marker && marker.length >= fence.size) fence = undefined;
      continue;
    }
    if (!fence && /^#{1,6}\s+\S/.test(line)) {
      heading = line;
      break;
    }
  }
  const headingText = heading
    ?.replace(/^#{1,6}\s+/, '')
    .replace(/\s+#+\s*$/, '')
    .trim();
  const excerpt = lines
    .filter((line) => line !== heading)
    .join('\n')
    .trim();
  return {
    title: headingText || title,
    excerpt: clipStart(excerpt, 640),
    unavailable: false,
    truncated: doc.text.length > limit || excerpt.length > 640,
  };
}
