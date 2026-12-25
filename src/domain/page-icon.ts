import { splitPage, frontmatterHead, parseProperties, setProperty, tidyYaml } from './properties';

/*
 * A page's icon is one emoji in its frontmatter's `icon` (ADR 104). Anything else
 * there is the person's own: it is not drawn and not rewritten.
 */

let segments: Intl.Segmenter | undefined;
const pictured = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

/** The icon a value of the `icon` key names: one emoji, or none. */
export function pageIcon(value: unknown): string | undefined {
  // The longest emoji, a family with skin tones, stays well under this.
  if (typeof value !== 'string' || value.length > 32 || !pictured.test(value)) return undefined;
  const [first, second] = (segments ??= new Intl.Segmenter()).segment(value);
  return first && !second ? value : undefined;
}

/** The YAML with its icon set or, without one, taken out; no other line changes. */
export function withIcon(yaml: string, icon: string | undefined): string {
  const has = 'icon' in parseProperties(yaml).values;
  // A new key goes after the last line that says something, before blank lines the person left.
  if (icon && !has) {
    const [, body, blank] = /^([\s\S]*?)((?:\r?\n)*)$/.exec(yaml)!;
    const line = tidyYaml(setProperty('', ['icon'], icon));
    return `${body}${body ? '\n' : ''}${line}${blank}`;
  }
  if (!has) return yaml;
  const next = setProperty(yaml, ['icon'], icon);
  return !icon && !yaml.endsWith('\n') ? next.replace(/\n$/, '') : next;
}

/** A whole page's text with its icon set or taken out; a frontmatter left empty goes. */
export function setPageIcon(text: string, icon: string | undefined): string {
  const page = splitPage(text);
  const yaml = withIcon(page.yaml ?? '', icon);
  if (yaml === (page.yaml ?? '')) return text;
  return yaml.trim()
    ? frontmatterHead(yaml, page.newline, page.bom) + page.body
    : page.bom + page.body;
}
