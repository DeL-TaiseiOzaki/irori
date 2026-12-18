import { describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { setLanguage } from '../src/core/i18n';
import type { AgentEvent } from '../src/core/shared';
import { RequestCard } from '../src/ui/request-card';

const base = {
  runId: 'run-1',
  agent: 'codex',
  scopeId: 'vault',
  conversationId: 'conversation',
  requestId: 'request-1',
} as const;

describe('a request card', () => {
  test('allows a permission once, or denies it', async () => {
    setLanguage('en');
    const respond = jest.fn<(allow: boolean, answers?: unknown) => Promise<void>>(async () => {});
    const event = {
      ...base,
      type: 'permission',
      text: 'Run npm test',
      details: 'npm test',
    } as AgentEvent;
    await render(<RequestCard event={event} onRespond={respond} />);
    expect(screen.getByText('Run npm test')).toBeTruthy();
    // The operation's details stay folded until asked for.
    expect(screen.queryByText('npm test')).toBeNull();
    await fireEvent.press(screen.getByText('▸ Operation details'));
    expect(screen.getByText('npm test')).toBeTruthy();
    await fireEvent.press(screen.getByText('Allow this time'));
    await waitFor(() => expect(respond).toHaveBeenCalledWith(true, undefined));
  });

  test('answers questions as the desktop form does', async () => {
    setLanguage('ja');
    const respond = jest.fn<(allow: boolean, answers?: unknown) => Promise<void>>(async () => {});
    const event = {
      ...base,
      type: 'question',
      text: '進め方を選んでください',
      questions: [
        {
          id: 'plan',
          header: '方針',
          title: 'どれにしますか',
          options: [{ label: '小さく', description: '一つずつ' }, { label: '大きく' }],
          other: true,
        },
        {
          id: 'checks',
          title: '確認するもの',
          options: [{ label: 'build' }, { label: 'test' }],
          multiple: true,
        },
        { id: 'note', title: 'メモ' },
      ],
    } as AgentEvent;
    await render(<RequestCard event={event} onRespond={respond} />);
    expect(screen.getByText('方針 · どれにしますか')).toBeTruthy();
    await fireEvent.press(screen.getByText('小さく'));
    // Writing in "other" replaces the single choice, as the desktop's radio buttons do.
    await fireEvent.changeText(screen.getByPlaceholderText('その他の回答'), '自分で決める');
    await fireEvent.press(screen.getByText('build'));
    await fireEvent.press(screen.getByText('test'));
    await fireEvent.press(screen.getByText('build'));
    await fireEvent.changeText(screen.getByPlaceholderText('回答'), '急ぎません');
    await fireEvent.press(screen.getByText('回答する'));
    await waitFor(() =>
      expect(respond).toHaveBeenCalledWith(true, {
        plan: '自分で決める',
        checks: ['test'],
        note: '急ぎません',
      }),
    );
  });

  test('declining a question sends no answers', async () => {
    setLanguage('ja');
    const respond = jest.fn<(allow: boolean, answers?: unknown) => Promise<void>>(async () => {});
    const event = {
      ...base,
      type: 'question',
      text: '質問',
      questions: [{ id: 'q', title: '名前', secret: true }],
    } as AgentEvent;
    await render(<RequestCard event={event} onRespond={respond} />);
    await fireEvent.press(screen.getByText('回答しない'));
    await waitFor(() => expect(respond).toHaveBeenCalledWith(false, undefined));
  });
});
