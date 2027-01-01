import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { themes } from '../src/domain/types';
import {
  droppedWindowBounds,
  stripUnder,
  titleBarHeight,
  windowChrome,
  windowTitle,
} from '../src/domain/window-frame';

const tokens = await readFile(new URL('../src/app/tokens.css', import.meta.url), 'utf8');
const astryx = await readFile(new URL('../src/app/astryx-tokens.css', import.meta.url), 'utf8');
const shell = await readFile(new URL('../src/app/shell.css', import.meta.url), 'utf8');

/**
 * The value of a custom property in the first rule whose selector list contains `selector`,
 * following a `var()` that names one of Astryx's tokens to the value it holds.
 */
function token(selector: string, name: string) {
  const start = tokens.indexOf(selector);
  assert.ok(start >= 0, `${selector} is in tokens.css`);
  const block = tokens.slice(start, tokens.indexOf('}', start));
  const value = new RegExp(`${name}:\\s*([^;]+);`).exec(block)?.[1].trim();
  assert.ok(value, `${selector} sets ${name}`);
  const named = /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
  if (!named) return value;
  const held = new RegExp(`\\n\\s*${named}:\\s*([^;]+);`).exec(astryx)?.[1].trim();
  assert.ok(held, `astryx-tokens.css sets ${named}`);
  return held;
}

// The host draws the controls before any style is read, so it writes the values out; here they
// are held to the style sheets the title bar takes its own from.
test("the system's window controls have the title bar's colours in each theme, and its height", () => {
  for (const [theme, sets] of [
    ['light', 'light'],
    ['hearth', 'hearth'],
    // Dark keeps hearth's chrome and changes only the stage; a system choice is hearth or dark.
    ['dark', 'hearth'],
    ['system', 'hearth'],
  ] as const)
    assert.deepEqual(
      windowChrome(theme),
      {
        background: token(`:root[data-theme='${sets}']`, '--bg'),
        symbol: token(`:root[data-theme='${sets}']`, '--tx-2'),
      },
      theme,
    );
  assert.doesNotMatch(
    tokens.slice(tokens.indexOf(":root[data-theme='dark']")),
    /\n\s*--bg:/,
    'dark does not set its own chrome background',
  );
  for (const theme of themes)
    assert.match(
      windowChrome(theme).background,
      /^#[0-9a-f]{6}$/,
      `${theme}, as Electron takes it`,
    );
  // The hairline below the bar is its own; the controls lie above it.
  const bar = /\.titlebar \{([^}]*)\}/.exec(shell)?.[1] ?? '';
  assert.match(bar, new RegExp(`height: ${titleBarHeight + 1}px;`));
  assert.match(bar, /border-bottom: 1px solid/);
});

test('a window a tab was dragged out to stands under the pointer, inside the screen', () => {
  // A screen whose menu bar takes its top 25 pixels.
  const area = { x: 0, y: 25, width: 2560, height: 1375 };
  const size = { width: 1440, height: 940 };
  // Its first tab, in the title bar, is where the tab was let go.
  const placed = droppedWindowBounds({ x: 400, y: 300 }, size, area);
  assert.deepEqual(placed, { x: 290, y: 300 - titleBarHeight / 2, ...size });
  // Near the screen's edges it moves back in, whole.
  assert.deepEqual(droppedWindowBounds({ x: 2550, y: 1390 }, size, area), {
    x: 1120,
    y: 460,
    ...size,
  });
  assert.deepEqual(droppedWindowBounds({ x: 5, y: 0 }, size, area), { x: 0, y: 25, ...size });
  // A screen left of the main one has negative coordinates; a window larger than it shrinks.
  const left = { x: -1280, y: 0, width: 1280, height: 800 };
  assert.deepEqual(droppedWindowBounds({ x: -600, y: 200 }, size, left), {
    x: -1280,
    y: 0,
    width: 1280,
    height: 800,
  });
});

test('a tab let go on the title bar of the window seen there joins it', () => {
  const first = { window: 'first', bounds: { x: 0, y: 0, width: 980, height: 680 } };
  const second = { window: 'second', bounds: { x: 300, y: 344, width: 980, height: 680 } };
  const onSecondBar = { x: 800, y: 344 + titleBarHeight / 2 };
  // The second window is in front where the two overlap: its title bar is seen there.
  assert.equal(stripUnder(onSecondBar, [second, first], 'first'), 'second');
  // Behind the first window, its title bar cannot be seen and is not joined.
  assert.equal(stripUnder(onSecondBar, [first, second], 'second'), undefined);
  assert.equal(stripUnder(onSecondBar, [first, second], 'first'), undefined);
  // A window's page below its title bar, its own title bar, or no window at all: none.
  assert.equal(stripUnder({ x: 800, y: 344 + 60 }, [second, first], 'first'), undefined);
  assert.equal(stripUnder({ x: 400, y: 10 }, [second, first], 'first'), undefined);
  assert.equal(stripUnder({ x: 1279, y: 10 }, [second, first], 'first'), undefined);
  assert.equal(stripUnder({ x: 400, y: 10 }, [second, first], 'second'), 'first');
  // The hairline under the title bar still counts; the right edge does not.
  assert.equal(stripUnder({ x: 10, y: titleBarHeight }, [first], 'second'), 'first');
  assert.equal(stripUnder({ x: 980, y: 10 }, [first], 'second'), undefined);
});

test("the host's dialogs look like the system's own on every platform", async () => {
  const host = await readFile(new URL('../src/host/main.ts', import.meta.url), 'utf8');
  /** Each dialog's options, from the call to the brace that closes them. */
  const calls = (name: string) =>
    host
      .split(`dialog.${name}(`)
      .slice(1)
      .map((rest) => {
        let depth = 0;
        for (let at = rest.indexOf('{'); at < rest.length; at++) {
          if (rest[at] === '{') depth++;
          if (rest[at] === '}' && --depth === 0) return rest.slice(0, at + 1);
        }
        return rest;
      });
  // Windows draws buttons not named OK, Cancel and the like as command links without `noLink`.
  const asked = calls('showMessageBox').filter((options) => options.includes('buttons:'));
  assert.ok(asked.length > 0);
  for (const options of asked) assert.match(options, /noLink: true/);
  // A macOS folder picker offers New Folder only when it is asked to.
  const pickers = calls('showOpenDialog').filter((options) => options.includes('openDirectory'));
  assert.ok(pickers.length > 0);
  for (const options of pickers) assert.match(options, /'createDirectory'/);
});

test("a window's title names the workspace it shows, so the system's window lists tell windows apart", () => {
  assert.equal(windowTitle('Research'), 'Research — irori');
  // The start screen shows no workspace.
  assert.equal(windowTitle(), 'irori');
});
