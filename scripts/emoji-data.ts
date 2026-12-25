// Writes src/app/emoji-data.json: every emoji a page's icon and a note's `:` offer, with its
// Japanese and English names and the words it is found by, from emojibase-data (MIT), whose
// names are Unicode CLDR's. The package is not a dependency: unpack its tarball anywhere and
// run `tsx scripts/emoji-data.ts <folder of the unpacked package>` to move to a newer one.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface Entry {
  hexcode: string;
  unicode: string;
  label: string;
  tags?: string[];
  group?: number;
  order?: number;
}

const from = process.argv[2];
if (!from) throw Error('Give the folder of an unpacked emojibase-data package');
const read = async <T>(file: string) =>
  JSON.parse(await readFile(path.join(from, file), 'utf8')) as T;

const [ja, en, shortcodes, groups] = await Promise.all([
  read<Entry[]>('ja/compact.json'),
  read<Entry[]>('en/compact.json'),
  read<Record<string, string | string[]>>('en/shortcodes/github.json'),
  read<{ groups: { key: string; order: number }[] }>('en/messages.json'),
]);
const english = new Map(en.map((entry) => [entry.hexcode, entry]));
const data = groups.groups
  // Skin tones and hair are parts of other emoji.
  .filter((group) => group.key !== 'component')
  .map((group) => ({
    group: group.key,
    emoji: ja
      .filter((entry) => entry.group === group.order)
      .sort((a, b) => a.order! - b.order!)
      .map((entry) => {
        const other = english.get(entry.hexcode);
        const names = [entry.label, other?.label ?? ''];
        const words = [
          ...(entry.tags ?? []),
          ...(other?.tags ?? []),
          ...[shortcodes[entry.hexcode] ?? []].flat(),
        ].filter((word) => !names.includes(word));
        return [entry.unicode, ...names, [...new Set(words)].join(' ')];
      }),
  }));

const output = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src/app/emoji-data.json',
);
// One emoji to a line, so that a newer Unicode shows as the lines it adds.
await writeFile(
  output,
  `[${data
    .map(
      ({ group, emoji }) =>
        `\n{"group":${JSON.stringify(group)},"emoji":[\n${emoji.map((entry) => JSON.stringify(entry)).join(',\n')}\n]}`,
    )
    .join(',')}\n]\n`,
);
