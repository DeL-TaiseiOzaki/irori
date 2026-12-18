/**
 * @jest-environment node
 */

import { expect, test } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// What Google Play accepts for a store listing (mobile/store/PLAY.md).
const store = path.join(__dirname, '../store');
const limits = { 'title.txt': 30, 'short_description.txt': 80, 'full_description.txt': 4000 };

test('each listing fits Google Play’s limits', () => {
  const locales = readdirSync(path.join(store, 'listing'));
  expect(locales.sort()).toEqual(['en-US', 'ja-JP']);
  for (const locale of locales) {
    for (const [file, limit] of Object.entries(limits)) {
      const text = readFileSync(path.join(store, 'listing', locale, file), 'utf8').replace(
        /\n$/,
        '',
      );
      expect(text.trim()).toBe(text);
      expect(text.length).toBeGreaterThan(0);
      expect([locale, file, [...text].length <= limit]).toEqual([locale, file, true]);
    }
  }
});

function png(file: string) {
  const data = readFileSync(path.join(store, 'graphics', file));
  expect(data.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), colorType: data[25] };
}

test('the graphics have the sizes Google Play asks for', () => {
  // A 32-bit icon and an opaque feature graphic; colour type 2 is RGB, 6 is RGBA.
  expect(png('icon-512.png')).toEqual({ width: 512, height: 512, colorType: 6 });
  for (const locale of ['ja-JP', 'en-US']) {
    expect(png(`feature-graphic-${locale}.png`)).toEqual({
      width: 1024,
      height: 500,
      colorType: 2,
    });
  }
});
