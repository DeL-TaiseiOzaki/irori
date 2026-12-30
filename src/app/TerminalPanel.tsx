import { useEffect, useRef, useState } from 'react';
import { ContextMenu } from '@astryxdesign/core/ContextMenu';
import { DropdownMenuDivider, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import { Kbd } from '@astryxdesign/core/Kbd';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { Space, TerminalEvent, TerminalSession, TerminalShell } from '../domain/types';
import { Icon } from './Icon';
import { t } from '../domain/i18n';
import { errorText } from './ErrorMessage';
import { hostEvents } from './host-events';
import { currentTerminalShell } from './device-settings';
import { terminalClipboardKey } from '../domain/terminal-keys';

const host = window.irori;
const mac = /Mac/i.test(navigator.platform || navigator.userAgent);

/**
 * Puts the terminal's selection on the system's clipboard. The copy runs in the person's
 * key press or click, where xterm's own copy handler writes the selection; the selection
 * then clears, so the next Ctrl+C interrupts again.
 */
function copySelection(term: Terminal) {
  if (!term.hasSelection()) return;
  term.focus();
  document.execCommand('copy');
  term.clearSelection();
}

/** Pastes the system's clipboard into the shell, through xterm's paste (bracketed when asked). */
function paste(term: Terminal, report: (error: unknown) => void) {
  term.focus();
  void host.pasteText().catch(report);
}

function token(name: string, fallback: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function terminalTheme() {
  return {
    background: token('--term', '#0a0b0d'),
    foreground: token('--term-tx', '#d5dad7'),
    cursor: token('--term-tx', '#d5dad7'),
    selectionBackground: '#3a4046',
  };
}

export default function TerminalPanel({
  space,
  onClose,
}: {
  /**
   * The vault, or the irori agent, whose folder the shell starts in. For a vault on
   * an SSH host the shell is the host's, reached by `ssh` (ADR 061).
   */
  space: Pick<Space, 'scopeId' | 'name' | 'host'>;
  onClose: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | undefined>(undefined);
  const session = useRef<TerminalSession | undefined>(undefined);
  const [shells, setShells] = useState<TerminalShell[]>([]);
  const [selected, setSelected] = useState('');
  const [generation, setGeneration] = useState(0);
  const [running, setRunning] = useState(false);
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState('');
  // Whether there was a selection to copy when the menu opened.
  const [selection, setSelection] = useState(false);
  const report = (error: unknown) => setError(errorText(error));

  useEffect(() => {
    let disposed = false;
    let early: TerminalEvent[] | undefined = [];
    // The shell can exit while a resize or output acknowledgement is in flight.
    const reportLive = (error: unknown) => {
      if (!disposed && session.current) report(error);
    };
    const term = new Terminal({
      fontFamily: "'Geist Mono', 'Cascadia Mono', Menlo, Consolas, monospace",
      fontSize: 13,
      cursorBlink: true,
      scrollback: 3000,
      allowProposedApi: false,
      theme: terminalTheme(),
    });
    // xterm paints on a canvas and cannot read CSS variables, so the tokens are
    // resolved here and reapplied when the operating system theme changes.
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const repaint = () => {
      term.options.theme = terminalTheme();
    };
    scheme.addEventListener('change', repaint);
    const themeChoice = new MutationObserver(repaint);
    themeChoice.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container.current!);
    terminal.current = term;
    // The system's copy and paste keys copy and paste here rather than reaching the shell
    // (see `terminalClipboardKey`); every other key goes to xterm as before.
    term.attachCustomKeyEventHandler((event) => {
      const action = terminalClipboardKey(event, term.hasSelection(), mac);
      if (!action) return true;
      if (event.type === 'keydown') {
        event.preventDefault();
        if (action === 'copy') copySelection(term);
        else paste(term, report);
      }
      return false;
    });
    // xterm handles escape sequences and paste. No terminal output enters HTML or URL handlers.
    const receive = (event: TerminalEvent) => {
      if (disposed || event.id !== session.current?.id) return;
      if (event.type === 'data') {
        term.write(event.data, () => {
          if (session.current?.id === event.id)
            void host.acknowledgeTerminal(event.id, event.data.length).catch(reportLive);
        });
      } else {
        setRunning(false);
        term.writeln(
          t(`\r\n[プロセスが終了しました: ${event.code}]`, `\r\n[Process exited: ${event.code}]`),
        );
        session.current = undefined;
      }
    };
    const unsubscribe = hostEvents.onEvent((message) => {
      if (message.type !== 'terminal') return;
      if (early) early.push(message.event);
      else receive(message.event);
    });
    const input = term.onData((data) => {
      if (session.current) void host.writeTerminal(session.current.id, data).catch(report);
    });
    const resize = () => {
      if (disposed || !container.current?.clientWidth) return;
      fit.fit();
      if (session.current)
        void host.resizeTerminal(session.current.id, term.cols, term.rows).catch(reportLive);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container.current!);
    setError('');
    setStarting(true);
    void (async () => {
      // On an SSH host the host's own login shell starts; there is nothing to choose here.
      const options = space.host
        ? [{ id: 'ssh', name: `ssh ${space.host.name}` }]
        : await host.terminalShells();
      if (disposed) return;
      setShells(options);
      // A stored id may name a shell since removed. Only use a current option.
      const preferred = selected || currentTerminalShell();
      const shell = options.find((item) => item.id === preferred) ?? options[0];
      if (!shell)
        throw Error(t('使用できるシェルが見つかりません。', 'No usable shell was found.'));
      setSelected(shell.id);
      fit.fit();
      const current = await host.openTerminal(space.scopeId, shell.id, term.cols, term.rows);
      if (disposed) {
        await host.closeTerminal(current.id);
        return;
      }
      session.current = current;
      setRunning(true);
      early.forEach(receive);
      early = undefined;
      term.focus();
    })()
      .catch((error) => {
        if (!disposed) report(error);
      })
      .finally(() => {
        if (!disposed) setStarting(false);
      });
    return () => {
      disposed = true;
      scheme.removeEventListener('change', repaint);
      themeChoice.disconnect();
      unsubscribe();
      observer.disconnect();
      input.dispose();
      terminal.current = undefined;
      term.dispose();
      if (session.current) void host.closeTerminal(session.current.id).catch(report);
      session.current = undefined;
    };
    // A shell selection takes effect only on the explicit Open action after exit.
  }, [space.scopeId, generation]);

  async function stop() {
    if (session.current) await host.closeTerminal(session.current.id).catch(report);
    session.current = undefined;
    setRunning(false);
  }
  return (
    <section
      className="terminal-panel"
      aria-label={t(`${space.name} のターミナル`, `${space.name} terminal`)}
    >
      <div className="terminal-toolbar">
        <strong>
          <Icon name="terminal" /> <span>{space.name}</span>
        </strong>
        {space.host ? (
          <span
            className="terminal-remote"
            title={t(
              `SSH ホスト「${space.host.name}」のログインシェル`,
              `The login shell of the SSH host ${space.host.name}`,
            )}
          >
            <Icon name="server" size={12} /> ssh {space.host.name}
          </span>
        ) : (
          <select
            aria-label={t('ターミナルのシェル', 'Terminal shell')}
            value={selected}
            disabled={running || starting}
            onChange={(event) => setSelected(event.target.value)}
          >
            {shells.map((shell) => (
              <option key={shell.id} value={shell.id}>
                {shell.name}
              </option>
            ))}
          </select>
        )}
        <span
          className="terminal-state"
          data-state={starting ? 'starting' : running ? 'running' : 'exited'}
        >
          {starting
            ? t('起動中…', 'Starting…')
            : running
              ? t('実行中', 'Running')
              : t('終了', 'Exited')}
        </span>
        {running ? (
          <button onClick={() => void stop()}>{t('プロセスを終了', 'End process')}</button>
        ) : (
          <button
            disabled={starting || !selected}
            onClick={() => setGeneration((value) => value + 1)}
          >
            {t('開く', 'Open')}
          </button>
        )}
        <button
          title={t('終了して閉じる', 'End and close')}
          aria-label={t('終了して閉じる', 'End and close')}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ContextMenu
        triggerAs="div"
        data-terminal-menu=""
        label={t('ターミナルの操作', 'Terminal actions')}
        onOpenChange={(open) => {
          if (open) setSelection(!!terminal.current?.hasSelection());
        }}
        menuContent={
          <>
            <DropdownMenuItem
              icon={<Icon name="copy" size={15} />}
              label={t('コピー', 'Copy')}
              endContent={<Kbd className="menu-key" keys="mod+c" />}
              isDisabled={!selection}
              onClick={() => terminal.current && copySelection(terminal.current)}
            />
            <DropdownMenuItem
              icon={<Icon name="paste" size={15} />}
              label={t('貼り付け', 'Paste')}
              endContent={<Kbd className="menu-key" keys="mod+v" />}
              isDisabled={!running}
              onClick={() => terminal.current && paste(terminal.current, report)}
            />
            <DropdownMenuDivider />
            <DropdownMenuItem
              icon={<Icon name="selectAll" size={15} />}
              label={t('すべて選択', 'Select all')}
              onClick={() => {
                terminal.current?.selectAll();
                terminal.current?.focus();
              }}
            />
          </>
        }
      >
        <div className="terminal-screen" ref={container} />
      </ContextMenu>
    </section>
  );
}
