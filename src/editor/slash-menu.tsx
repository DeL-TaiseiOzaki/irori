import type { ReactNode } from 'react';
import type { Ctx } from '@milkdown/kit/ctx';
import type { EditorState, Transaction } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { createTable } from '@milkdown/kit/preset/gfm';
import { imageBlockSchema } from '@milkdown/kit/component/image-block';
import { $prose } from '@milkdown/kit/utils';
import { Icon, type IconName } from '../app/Icon';
import { t } from '../domain/i18n';
import { matching, slashTrigger, type Matchable } from '../domain/slash-match';
import {
  blockPos,
  insertBlock,
  isolateLine,
  showAdded,
  turnInto,
  type TurnKind,
} from './block-commands';
import { calloutAt } from './callout-node';
import { suggestions, type Suggestion } from './suggest';

/*
 * `/` lists what the line can become and what can be put there, as in Notion. The
 * hint beside a kind is the Markdown that makes it as you type.
 */

export interface SlashItem extends Matchable, Suggestion {
  /** Does it, with the typed `/query` already taken out. */
  run: (view: EditorView, ctx: Ctx) => void;
}

const added: Array<() => SlashItem> = [];
/** Another kind of block for the list, listed after the ones here. Returns its removal. */
export function addSlashItem(item: () => SlashItem) {
  added.push(item);
  return () => void added.splice(added.indexOf(item), 1);
}

const dispatch = (view: EditorView, change: (tr: Transaction) => Transaction) => {
  view.dispatch(change(view.state.tr).scrollIntoView());
  view.focus();
};
const turn = (kind: TurnKind) => (view: EditorView) =>
  dispatch(view, (tr) => {
    isolateLine(tr);
    return turnInto(tr, blockPos(tr.selection.$head, true)!, kind);
  });
const insert =
  (make: (view: EditorView, ctx: Ctx) => Parameters<typeof insertBlock>[1], into = true) =>
  (view: EditorView, ctx: Ctx) => {
    const node = make(view, ctx);
    dispatch(view, (tr) => insertBlock(isolateLine(tr), node, into));
    showAdded(view, node);
  };
const write = (text: () => string) => (view: EditorView) =>
  dispatch(view, (tr) => tr.insertText(text()));

const today = () => {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

function items(pages?: (view: EditorView) => void): SlashItem[] {
  const item = (
    key: string,
    group: number,
    name: [string, string],
    words: string[],
    icon: IconName | ReactNode,
    run: SlashItem['run'],
    hint?: string,
    typed?: boolean,
  ): SlashItem => ({
    key,
    group,
    name: t(...name),
    words: [...name, ...words],
    icon: typeof icon === 'string' ? <Icon name={icon as IconName} size={16} /> : icon,
    run,
    hint,
    typed,
  });
  const heading = (level: 1 | 2 | 3 | 4 | 5 | 6) =>
    item(
      `h${level}`,
      0,
      [`見出し${level}`, `Heading ${level}`],
      [`みだし${level}`, `h${level}`, '#'.repeat(level)],
      <span className="slash-heading">H{level}</span>,
      turn(`h${level}`),
      '#'.repeat(level),
      level > 3,
    );
  return [
    item('text', 0, ['本文', 'Text'], ['ほんぶん', 'paragraph', 'テキスト'], 'text', turn('text')),
    heading(1),
    heading(2),
    heading(3),
    heading(4),
    heading(5),
    heading(6),
    item(
      'bullet',
      0,
      ['箇条書き', 'Bulleted list'],
      ['かじょうがき', 'bullet', 'list', 'ul', '-', 'リスト'],
      'bullets',
      turn('bullet'),
      '-',
    ),
    item(
      'ordered',
      0,
      ['番号付き', 'Numbered list'],
      ['ばんごう', 'ordered', 'ol', '1.', 'リスト'],
      'numbers',
      turn('ordered'),
      '1.',
    ),
    item(
      'task',
      0,
      ['タスク', 'To-do list'],
      ['たすく', 'todo', 'task', 'checkbox', '[]', 'チェック'],
      'tasks',
      turn('task'),
      '[]',
    ),
    item(
      'toggle',
      0,
      ['トグル', 'Toggle'],
      ['とぐる', 'details', 'fold', 'おりたたみ'],
      'chevron',
      turn('toggle'),
    ),
    item(
      'callout',
      1,
      ['コールアウト', 'Callout'],
      ['こーるあうと', 'note', 'info', '[!note]', 'ほそく', '補足'],
      'info',
      turn('callout'),
    ),
    item(
      'quote',
      1,
      ['引用', 'Quote'],
      ['いんよう', 'blockquote', '>'],
      'quote',
      turn('quote'),
      '>',
    ),
    item(
      'divider',
      1,
      ['区切り線', 'Divider'],
      ['くぎりせん', 'hr', 'rule', 'line', '---'],
      'minus',
      insert((view) => view.state.schema.nodes.hr.create(), false),
      '---',
    ),
    item(
      'code',
      2,
      ['コード', 'Code'],
      ['こーど', 'code block', '```'],
      'code',
      insert((view) => view.state.schema.nodes.code_block.create()),
      '```',
    ),
    item(
      'math',
      2,
      ['数式', 'Equation'],
      ['すうしき', 'math', 'latex', 'tex', 'formula', '$$'],
      'math',
      insert((view) => view.state.schema.nodes.math_block.create()),
      '$$',
    ),
    item(
      'table',
      2,
      ['表', 'Table'],
      ['ひょう', 'てーぶる', 'テーブル'],
      'table',
      insert((_view, ctx) => createTable(ctx, 3, 3)),
    ),
    item(
      'image',
      2,
      ['画像', 'Image'],
      ['がぞう', 'picture', 'photo', '!['],
      'image',
      insert((_view, ctx) => imageBlockSchema.type(ctx).create(), false),
    ),
    item(
      'mermaid',
      2,
      ['図', 'Diagram'],
      ['ず', 'mermaid', 'まーめいど', 'flowchart', 'chart'],
      'routine',
      insert((view) => {
        const { schema } = view.state;
        const [from, to] = [t('はじめ', 'Start'), t('おわり', 'End')];
        return schema.nodes.code_block.create(
          { language: 'mermaid' },
          schema.text(`flowchart LR\n  A[${from}] --> B[${to}]`),
        );
      }, false),
      'Mermaid',
    ),
    ...(pages
      ? [
          item(
            'html',
            2,
            ['HTML', 'HTML'],
            ['えいちてぃーえむえる', 'htm', 'web', 'うぇぶ'],
            'web',
            (view) => {
              dispatch(view, isolateLine);
              pages(view);
            },
          ),
        ]
      : []),
    item(
      'page',
      3,
      ['ページへのリンク', 'Link to page'],
      ['ぺーじ', 'りんく', 'link', 'page', 'wiki', '[['],
      'file',
      write(() => '[['),
      '[[',
    ),
    item(
      'emoji',
      3,
      ['絵文字', 'Emoji'],
      ['えもじ', ':'],
      'emoji',
      write(() => ':'),
      ':',
    ),
    item(
      'today',
      3,
      ['今日の日付', 'Today’s date'],
      ['きょう', 'ひづけ', 'date', 'today', 'Today'],
      'calendar',
      write(today),
    ),
    ...added.map((make) => ({ group: 4, ...make() })),
  ];
}

/** A line of text: not a toggle's or callout's title, a table's cell or code. */
function allowed({ selection }: EditorState) {
  const { $head } = selection;
  if ($head.parent.type.name !== 'paragraph') return false;
  for (let depth = $head.depth - 1; depth; depth--)
    if ($head.node(depth).type.name === 'table') return false;
  if ($head.depth < 2 || $head.index($head.depth - 1) !== 0) return true;
  const callout = calloutAt($head.node($head.depth - 1), $head.before($head.depth - 1));
  return !callout?.titled || $head.pos > callout.titleEnd;
}

/** The kinds a block can be turned into, named and drawn as the list has them. */
export const turnKinds = () =>
  items().filter(({ key }) =>
    [
      'text',
      'h1',
      'h2',
      'h3',
      'bullet',
      'ordered',
      'task',
      'toggle',
      'callout',
      'quote',
      'code',
    ].includes(key),
  ) as Array<SlashItem & { key: TurnKind }>;

/** `pages` opens the list of page files to draw in the note, where the note is in a vault. */
export function slashMenu(pages?: (view: EditorView) => void) {
  let context: Ctx;
  const list = suggestions<SlashItem>({
    label: t('ブロックを追加', 'Add a block'),
    trigger: slashTrigger,
    allowed,
    items: (query) => matching(items(pages), query),
    choose: (item, view, { from, to }) => {
      const tr = view.state.tr.delete(from, to);
      view.dispatch(tr);
      item.run(view, context);
    },
  });
  return {
    plugin: $prose((ctx) => {
      context = ctx;
      return list.plugin;
    }),
    open: list.open,
  };
}
