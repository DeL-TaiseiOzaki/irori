import { Plugin } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';

/**
 * Tab belongs to the note's text: it indents, and in a table goes to the next cell. After
 * Esc it leaves the note instead, for two seconds or until another key, as CodeMirror has
 * it in the code editor. An Esc that closes a menu does not come here.
 */
export const tabFocus = $prose(() => {
  let until = 0;
  return new Plugin({
    props: {
      handleDOMEvents: {
        keydown: (view, event) => {
          if (event.key === 'Tab') {
            if (event.timeStamp >= until) return false;
            // The browser goes on from where the focus is: from the note's end here, past the
            // controls among its text and the block handle after it, which leaves with the
            // focus. In a row of columns only from a stop that is still there.
            if (!event.shiftKey) {
              const end = document.createElement('span');
              end.tabIndex = 0;
              view.dom.parentElement!.append(end);
              // Taken out while the browser is still moving the focus, it can take the focus along.
              end.addEventListener('blur', () => setTimeout(() => end.remove()));
              end.focus({ preventScroll: true });
            }
            return true;
          }
          if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key))
            until = event.key === 'Escape' && !event.isComposing ? event.timeStamp + 2000 : 0;
          return false;
        },
      },
    },
  });
});
