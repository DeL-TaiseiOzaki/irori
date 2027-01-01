import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { WindowClosings } from '../src/host/window-closings';

/** irori with windows of these names, each gone only a while after it is told to close. */
function iroriWith(names: string[], answers: { leave?: boolean; end?: boolean } = {}) {
  const asked: string[] = [];
  const windows = new Set<Window>();
  let ended = false;
  class Window extends EventEmitter {
    private gone = false;
    constructor(readonly name: string) {
      super();
      windows.add(this);
    }
    isDestroyed = () => this.gone;
    close() {
      if (!ended && !closings.leaving(this)) return void closings.close(this);
      setTimeout(() => {
        this.gone = true;
        windows.delete(this);
        this.emit('closed');
      }, 20);
    }
  }
  const open = () => [...windows].map(({ name }) => name).join(' ');
  const closings = new WindowClosings<Window>({
    windows,
    ended: () => ended,
    leave: async ({ name }) => {
      asked.push(`${name} of ${open()}`);
      return answers.leave ?? true;
    },
    end: async () => {
      asked.push(`irori with ${open()}`);
      if (!(answers.end ?? true)) return;
      ended = true;
      for (const window of windows) window.close();
    },
  });
  for (const name of names) new Window(name);
  return {
    asked,
    open,
    closeAll: () => {
      for (const window of windows) window.close();
    },
    // A turn of its own, after those of the windows.
    quit: () => closings.quit(),
  };
}

test('of windows told to close at once the last is asked as the last, and going back leaves it open', async () => {
  for (const [names, asked, left] of [
    [['a'], ['irori with a'], 'a'],
    [['a', 'b'], ['a of a b', 'irori with b'], 'b'],
    [['a', 'b', 'c'], ['a of a b c', 'b of b c', 'irori with c'], 'c'],
  ] as const) {
    const irori = iroriWith([...names], { end: false });
    irori.closeAll();
    await irori.quit();
    // The quit after them asks again, of the window that is still there.
    assert.deepEqual(irori.asked, [...asked, `irori with ${left}`]);
    assert.equal(irori.open(), left);
  }
});

test('irori that has stopped asks about none of the windows it closes', async () => {
  const irori = iroriWith(['a', 'b']);
  const quitting = irori.quit();
  irori.closeAll();
  await quitting;
  await irori.quit();
  assert.deepEqual(irori.asked, ['irori with a b']);
});

test('a window that stays when told to close with others is not the last', async () => {
  const irori = iroriWith(['a', 'b'], { leave: false });
  irori.closeAll();
  await irori.quit();
  assert.deepEqual(irori.asked, ['a of a b', 'b of a b', 'irori with a b']);
});
