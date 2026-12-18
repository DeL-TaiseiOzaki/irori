import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { setLanguage } from '../src/core/i18n';
import type { RemoteSession, SessionState } from '../src/core/session';
import type { AgentEvent } from '../src/core/shared';
import { SessionProvider } from '../src/ui/session';
import { ToastProvider } from '../src/ui/toast';
import Conversation from '../src/app/computer/[id]/conversation/[scope]/[conversation]';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
// The screen's header is drawn by the navigator; here its right side is drawn in place.
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'device', scope: 'vault', conversation: 'conversation' }),
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => ReactNode } }) =>
      options?.headerRight?.() ?? null,
  },
}));

const event = (fields: Partial<AgentEvent> & Pick<AgentEvent, 'type' | 'text'>): AgentEvent =>
  ({
    runId: 'run-1',
    agent: 'codex',
    scopeId: 'vault',
    conversationId: 'conversation',
    ...fields,
  }) as AgentEvent;

/** A session as the screen sees it, with what it was asked to do recorded. */
class FakeSession {
  state: SessionState = {
    connection: 'connected',
    unpaired: false,
    language: 'ja',
    activity: { runs: [], requests: [] },
    rows: {},
  };
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getSnapshot = () => this.state;
  set(change: Partial<SessionState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
  start() {}
  pause() {}
  close() {}
  reconnect() {}
  vaultName = () => 'Vault';
  conversationTitle = () => undefined;
  agentName = (id: string) => id;
  open = jest.fn(async (scopeId: string, conversationId: string) => {
    this.set({
      conversation: {
        scopeId,
        conversationId,
        loading: false,
        title: 'Fix the build',
        running: true,
        earlier: 12,
        events: [
          event({ id: 'u1', role: 'user', type: 'text', text: 'Please fix it' }),
          event({ id: 'a1', type: 'text', text: 'Looking.\n```sh\nnpm test\n```' }),
          event({
            id: 't1',
            type: 'tool',
            text: 'Read',
            details: JSON.stringify({ file_path: 'src/app.ts' }),
            call: 'c1',
          }),
          event({
            id: 't2',
            type: 'tool',
            text: 'Read',
            details: 'export {}',
            call: 'c1',
            result: true,
          }),
          event({ id: 'p1', type: 'permission', text: 'Run npm test', requestId: 'request-1' }),
        ],
        requests: [
          event({ id: 'p1', type: 'permission', text: 'Run npm test', requestId: 'request-1' }),
        ],
      },
    });
  });
  leave = jest.fn((_conversationId: string) => {});
  send = jest.fn(async (_input: { scopeId: string; conversationId?: string; prompt: string }) => ({
    conversationId: 'conversation',
    queued: true,
  }));
  respond = jest.fn(async (_requestId: string, _allow: boolean, _answers?: unknown) => {});
  cancel = jest.fn(async (_scopeId: string, _conversationId: string) => {});
}

describe('the conversation screen', () => {
  beforeEach(() => setLanguage('ja'));
  afterEach(() => {
    jest.clearAllMocks();
  });

  test('shows the transcript and the request, and acts on the run', async () => {
    const session = new FakeSession();
    const view = await render(
      <ToastProvider>
        <SessionProvider session={session as unknown as RemoteSession}>
          <Conversation />
        </SessionProvider>
      </ToastProvider>,
    );
    expect(session.open).toHaveBeenCalledWith('vault', 'conversation');
    await waitFor(() => expect(screen.getByText('Please fix it')).toBeTruthy());
    expect(screen.getByText('Looking.')).toBeTruthy();
    expect(screen.getByText('npm test')).toBeTruthy();
    expect(screen.getByText('それより前の 12 件はパソコンで見られます。')).toBeTruthy();
    // A tool's result joins its call, folded until asked for.
    expect(screen.queryByText('export {}')).toBeNull();
    await fireEvent.press(screen.getByText('src/app.ts'));
    expect(screen.getByText('export {}')).toBeTruthy();

    await fireEvent.press(screen.getByText('今回のみ許可'));
    expect(session.respond).toHaveBeenCalledWith('request-1', true, undefined);

    await fireEvent.press(screen.getByText('停止'));
    expect(session.cancel).toHaveBeenCalledWith('vault', 'conversation');

    await fireEvent.changeText(screen.getByLabelText('エージェントへの指示'), 'Then deploy');
    await fireEvent.press(screen.getByLabelText('送信'));
    expect(session.send).toHaveBeenCalledWith({
      scopeId: 'vault',
      conversationId: 'conversation',
      prompt: 'Then deploy',
    });
    // The run continues, so the instruction waits; the field is ready for the next one.
    await waitFor(() =>
      expect(screen.getByText('実行中のため、終わったあとに送ります。')).toBeTruthy(),
    );
    expect(screen.getByLabelText('エージェントへの指示').props.value).toBe('');

    await view.unmount();
    expect(session.leave).toHaveBeenCalledWith('conversation');
  });

  test('says when the desktop turned remote control off', async () => {
    const session = new FakeSession();
    session.state = { ...session.state, connection: 'off' };
    await render(
      <ToastProvider>
        <SessionProvider session={session as unknown as RemoteSession}>
          <Conversation />
        </SessionProvider>
      </ToastProvider>,
    );
    expect(
      screen.getByText('デスクトップでリモート操作がオフになりました。オンになると再接続します。'),
    ).toBeTruthy();
  });
});
