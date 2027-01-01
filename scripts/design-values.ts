// Finds colours, spacing, font sizes and radii written out in the renderer instead of named
// by a token (docs/UI-DESIGN.md). `npm run check:design` prints them; tests/design-values.test.ts
// keeps their number at zero. An exception belongs in design-values-allowlist.ts with its reason.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { designValueAllowlist, type AllowedValue } from './design-values-allowlist';

export type ValueKind = 'color' | 'spacing' | 'font-size' | 'radius';

export interface Violation {
  file: string;
  line: number;
  kind: ValueKind;
  text: string;
}

export interface DesignValueReport {
  violations: Violation[];
  /** Allowlist entries that matched nothing: an exception that is no longer needed. */
  unused: AllowedValue[];
}

const SOURCE_DIRS = ['src/app', 'src/editor'];
// The token definitions themselves: Astryx's generated values and irori's roles.
const TOKEN_FILES = new Set(['src/app/astryx-tokens.css', 'src/app/tokens.css']);

const SPACING_PROPERTY =
  /^(?:padding|margin)(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?$|^(?:gap|row-gap|column-gap)$/;
const RADIUS_PROPERTY = /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/;
const COLOR_PROPERTY =
  /^(?:color|background(?:-color|-image)?|border(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?(?:-color)?|outline(?:-color)?|fill|stroke|box-shadow|text-shadow|text-decoration(?:-color)?|caret-color|accent-color|column-rule(?:-color)?|scrollbar-color|filter)$/;

const HEX_COLOR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/;
const FUNCTION_COLOR = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.+-]/;
const NAMED_COLOR =
  /(?<![\w-])(?:white|black|red|blue|green|gray|grey|orange|yellow|purple|pink|silver|navy|teal|maroon|olive|lime|aqua|fuchsia)(?![\w-])/;
const ABSOLUTE_LENGTH = /(?<![\w.-])(-?\d*\.?\d+)(px|rem|pt)\b/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** A value without what a token or an address already settles: var(), url() and env(). */
function withoutReferences(value: string): string {
  let out = '';
  for (let index = 0; index < value.length;) {
    const open = /^(?:var|url|env)\(/.exec(value.slice(index));
    if (!open) {
      out += value[index];
      index += 1;
      continue;
    }
    let depth = 0;
    let end = index;
    for (; end < value.length; end += 1) {
      if (value[end] === '(') depth += 1;
      else if (value[end] === ')' && --depth === 0) break;
    }
    out += ' ';
    index = end + 1;
  }
  return out;
}

/** Lengths in px, rem or pt that a token should name. 0 and a hairline's 1px are not. */
function writtenLengths(value: string): string[] {
  const found: string[] = [];
  for (const match of withoutReferences(value).matchAll(ABSOLUTE_LENGTH)) {
    const amount = Math.abs(Number(match[1]));
    if (amount === 0) continue;
    if (amount === 1 && match[2] === 'px') continue;
    found.push(match[0]);
  }
  return found;
}

function hasColorLiteral(property: string, value: string): boolean {
  const bare = withoutReferences(value);
  if (HEX_COLOR.test(bare) || FUNCTION_COLOR.test(bare)) return true;
  return (COLOR_PROPERTY.test(property) || property.startsWith('--')) && NAMED_COLOR.test(bare);
}

function styleSheetViolations(file: string, source: string): Violation[] {
  const found: Violation[] = [];
  // Comments keep their line breaks so the line numbers hold.
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  const declaration = /(^|[;{}\n])(\s*)(--[\w-]+|[a-z-]+)\s*:\s*([^;{}]+)(?=;|\})/g;
  for (let match; (match = declaration.exec(text));) {
    const property = match[3];
    const value = match[4].trim();
    const line = text.slice(0, match.index + match[1].length + match[2].length).split('\n').length;
    const report = (kind: ValueKind) =>
      found.push({ file, line, kind, text: `${property}: ${value.replace(/\s+/g, ' ')}` });
    if (hasColorLiteral(property, value)) report('color');
    if (SPACING_PROPERTY.test(property) && writtenLengths(value).length > 0) report('spacing');
    if (RADIUS_PROPERTY.test(property) && writtenLengths(value).length > 0) report('radius');
    if (property === 'font-size' && writtenLengths(value).length > 0) report('font-size');
    if (property === 'font' && /(?:^|\s)\d*\.?\d+(?:px|rem|pt)(?=\/|\s)/.test(value)) {
      report('font-size');
    }
  }
  return found;
}

const STYLE_KEY: Record<string, ValueKind> = {
  fontSize: 'font-size',
  borderRadius: 'radius',
  gap: 'spacing',
  rowGap: 'spacing',
  columnGap: 'spacing',
};
const styleKind = (key: string): ValueKind | undefined =>
  STYLE_KEY[key] ?? (/^(?:padding|margin)(?:[A-Z]\w*)?$/.test(key) ? 'spacing' : undefined);

function scriptViolations(file: string, source: string): Violation[] {
  const found: Violation[] = [];
  const lines = source.split('\n');
  lines.forEach((raw, index) => {
    const code = raw.replace(/\/\/.*$/, '');
    const strings = code.match(/(['"`])(?:\\.|(?!\1).)*\1/g) ?? [];
    if (strings.some((text) => HEX_COLOR.test(text) || FUNCTION_COLOR.test(text))) {
      found.push({ file, line: index + 1, kind: 'color', text: raw.trim() });
    }
    // An inline style or a style object: fontSize: 12, padding: '4px 8px', …
    for (const match of code.matchAll(
      /\b([a-zA-Z]+)\s*:\s*(\d+(?:\.\d+)?\b(?!\s*[*/%])|(['"`])[^'"`]*\d(?:px|rem|pt)[^'"`]*\3)/g,
    )) {
      const kind = styleKind(match[1]);
      if (!kind) continue;
      const amount = Number(match[2]);
      if (amount === 0 || amount === 1) continue;
      found.push({ file, line: index + 1, kind, text: raw.trim() });
    }
  });
  return found;
}

export function designValues(root: string): DesignValueReport {
  const files = SOURCE_DIRS.flatMap((dir) => walk(path.join(root, dir)))
    .map((full) => path.relative(root, full).split(path.sep).join('/'))
    .filter((file) => !TOKEN_FILES.has(file))
    .sort();
  const all: Violation[] = [];
  for (const file of files) {
    if (file.endsWith('.css')) {
      all.push(...styleSheetViolations(file, readFileSync(path.join(root, file), 'utf8')));
    } else if (/\.tsx?$/.test(file) && !/\.d\.ts$/.test(file)) {
      all.push(...scriptViolations(file, readFileSync(path.join(root, file), 'utf8')));
    }
  }
  const used = new Set<AllowedValue>();
  const violations = all.filter((violation) => {
    const allowed = designValueAllowlist.find(
      (entry) =>
        entry.file === violation.file &&
        (entry.kind === undefined || entry.kind === violation.kind) &&
        (entry.text === undefined || violation.text.includes(entry.text)),
    );
    if (allowed) used.add(allowed);
    return !allowed;
  });
  return { violations, unused: designValueAllowlist.filter((entry) => !used.has(entry)) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { violations, unused } = designValues(root);
  for (const { file, line, kind, text } of violations) {
    console.log(`${file}:${line}  ${kind}  ${text}`);
  }
  for (const entry of unused) {
    console.log(
      `design-values-allowlist.ts: nothing matches ${entry.file}${entry.text ? ` "${entry.text}"` : ''}`,
    );
  }
  const byKind = new Map<string, number>();
  for (const { kind } of violations) byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
  const summary = [...byKind].map(([kind, count]) => `${kind} ${count}`).join(', ');
  console.log(
    violations.length + unused.length === 0
      ? 'Design values: every colour, spacing, font size and radius is a token or a listed exception.'
      : `Design values: ${violations.length} written out (${summary || 'none'}), ${unused.length} unused exceptions.`,
  );
  process.exitCode = violations.length + unused.length === 0 ? 0 : 1;
}
