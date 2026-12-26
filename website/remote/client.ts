import { readPairingFragment, type PairingCode } from '../../src/domain/remote-envelope';
import { appendConversationEvents, mergeHeldEvents } from '../../src/domain/event-merge';
import { eventTarget } from '../../src/domain/event-target';
import { elapsedLabel, pendingLabel, tileInitial } from './list-labels';
import { clipStart } from '../../src/domain/clip-text';
import { fileView, hiddenPath } from '../../src/domain/file-views';
import type {
  RemoteActivity,
  RemoteConversation,
  RemoteEvent,
  RemoteFile,
  RemoteHello,
} from '../../src/domain/remote-control';
import type { ConversationSummary } from '../../src/domain/conversation';
import type { AgentAnswers, AgentEvent, AgentId, Question } from '../../src/domain/types';
import {
  pairDevice,
  RemoteCallError,
  RemoteClient,
  type RemoteCredential,
} from '../../src/remote-control/protocol';
import { replyParts } from '../../src/remote-control/rich-text';
import {
  fileViewPath,
  sendFile,
  viewedLink,
  type FromFileView,
  type ToFileView,
} from '../../src/remote-control/file-view';

/*
 * The page a paired phone opens (ADR 092), served by the website and connected to
 * the desktop through the relay (ADR 096). It follows the desktop's vault agents
 * and steers them: what waits for an answer, what runs, each vault's
 * conversations, one conversation live with its requests and an instruction box.
 * Everything an agent wrote is shown as text, never as markup.
 */

/** The pairing this browser keeps: the device's credential and the desktop's room. */
type Pairing = RemoteCredential & { base: string };
const storageKey = 'irori.remote.v2';
const roomUrl = /^wss?:\/\/[^/\s]+\/v1\/device\/[A-Za-z0-9_-]{22}$/;
const root = document.getElementById('app')!;
let language: 'ja' | 'en' = navigator.language.toLowerCase().startsWith('ja') ? 'ja' : 'en';
const L = (ja: string, en: string) => (language === 'ja' ? ja : en);

// ---------------------------------------------------------------------------
// DOM

type Child = Node | string | false | null | undefined;
type Props = Record<string, string | boolean | number | EventListener | undefined>;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (typeof value === 'function') node.addEventListener(name.slice(2), value);
    else if (name === 'class') node.className = String(value);
    else if (value === true) node.setAttribute(name, '');
    else node.setAttribute(name, String(value));
  }
  for (const child of children.flat())
    if (child !== false && child !== null && child !== undefined)
      node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  return node;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(message: string, kind: 'error' | 'info' = 'error') {
  document.querySelector('.toast')?.remove();
  const node = h(
    'div',
    { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    message,
  );
  document.body.append(node);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.remove(), 5000);
}
/** What a failure says to the person: the connection's in the page's words, the desktop's in its. */
function messageOf(error: unknown) {
  if (error instanceof RemoteCallError)
    switch (error.code) {
      case 'NETWORK':
        return L(
          'irori のリレーに接続できません。インターネット接続を確認してください。',
          'Can’t reach irori’s relay. Check the internet connection.',
        );
      case 'OFFLINE':
        return L(
          'パソコンの irori がつながっていません。irori が閉じているか、パソコンがスリープ中か、リモート操作がオフです。',
          'irori on the computer isn’t connected: it is closed, the computer is asleep, or remote control is off.',
        );
      case 'BUSY':
        return L(
          'リレーへの送信が多すぎます。少し待ってからもう一度試してください。',
          'Too much was sent to the relay. Wait a moment and try again.',
        );
      case 'PAIRING_EXPIRED':
        return L(
          'このペアリングコードは使えません。irori の設定で新しい QR コードを表示してください。',
          "This pairing code can't be used. Show a new QR code in irori's settings.",
        );
      case 'UNSUPPORTED_OPERATION':
        return L(
          'パソコンの irori を更新すると、この操作を使えます。',
          'Update irori on the computer to do this.',
        );
    }
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// State

interface View {
  owner: string;
  conversationId: string;
  loading: boolean;
  held: AgentEvent[];
  data?: RemoteConversation;
  events: AgentEvent[];
  requests: Map<string, AgentEvent>;
  running: boolean;
  log?: HTMLElement;
  earlier?: HTMLElement;
  /** The composer's field, whose words outlast the screen being drawn again. */
  field?: HTMLTextAreaElement;
  rendered: { key: string; text: string; node: HTMLElement | null }[];
  /** Each tool call's step, by run and call, for the reports that join it later. */
  calls: Map<string, HTMLElement>;
  requestBox?: HTMLElement;
  stop?: HTMLButtonElement;
}

const state = {
  credential: undefined as Pairing | undefined,
  client: undefined as RemoteClient | undefined,
  hello: undefined as RemoteHello | undefined,
  activity: { runs: [], requests: [] } as RemoteActivity,
  connected: false,
  closed: undefined as 'off' | undefined,
  /** The desktop is not connected to the relay: irori is closed, asleep, or remote control is off. */
  offline: false,
  /** By owner: a vault, or the irori agent of a workspace. */
  rows: new Map<string, ConversationSummary[]>(),
  view: undefined as View | undefined,
  abort: undefined as AbortController | undefined,
  wake: undefined as (() => void) | undefined,
  lastFrame: 0,
};

function loadCredential(): Pairing | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Pairing | null;
    return saved?.deviceId && saved.key && roomUrl.test(saved.base ?? '') ? saved : undefined;
  } catch {
    return undefined;
  }
}
function saveCredential(credential: Pairing | undefined) {
  try {
    if (credential) localStorage.setItem(storageKey, JSON.stringify(credential));
    else localStorage.removeItem(storageKey);
  } catch {
    // Private browsing may refuse storage: the pairing lasts until the page closes.
  }
}

// ---------------------------------------------------------------------------
// Routes: #/ (home), #/v/<owner>, #/c/<owner>/<conversation>, #/n/<owner> (new),
// #/f/<owner>/<conversation> (its files), and with /<vault>/<path> one of them
//
// An owner is whose conversations they are: a vault's id, or the irori agent's id and
// the workspace's, as `<scope>.<workspace>`.

type Route =
  | { name: 'home' }
  | { name: 'vault'; owner: string }
  | { name: 'conversation'; owner: string; conversationId: string }
  | { name: 'new'; owner: string }
  | { name: 'files'; owner: string; conversationId: string }
  | {
      name: 'file';
      owner: string;
      conversationId: string;
      file: { scopeId: string; path: string };
    };
const uuid = '[0-9a-f-]{36}';
const ownerPattern = `${uuid}(?:\\.${uuid})?`;
function route(): Route {
  const hash = location.hash;
  let found = new RegExp(`^#/c/(${ownerPattern})/(${uuid})$`).exec(hash);
  if (found) return { name: 'conversation', owner: found[1], conversationId: found[2] };
  found = new RegExp(`^#/v/(${ownerPattern})$`).exec(hash);
  if (found) return { name: 'vault', owner: found[1] };
  found = new RegExp(`^#/n/(${ownerPattern})$`).exec(hash);
  if (found) return { name: 'new', owner: found[1] };
  found = new RegExp(`^#/f/(${ownerPattern})/(${uuid})(?:/(${uuid})/(.+))?$`).exec(hash);
  if (found) {
    const [, owner, conversationId, scopeId, written] = found;
    if (!scopeId) return { name: 'files', owner, conversationId };
    try {
      const file = { scopeId, path: decodeURIComponent(written) };
      return { name: 'file', owner, conversationId, file };
    } catch {
      return { name: 'files', owner, conversationId };
    }
  }
  return { name: 'home' };
}
const ownerOf = (item: { scopeId: string; workspaceId?: string }) =>
  item.workspaceId ? `${item.scopeId}.${item.workspaceId}` : item.scopeId;
/** The fields of a call that name the owner. */
function ownerInput(owner: string) {
  const [scopeId, workspaceId] = owner.split('.');
  return { scopeId, ...(workspaceId && { workspaceId }) };
}
const filesHash = (owner: string, conversationId: string) => `#/f/${owner}/${conversationId}`;
const fileHash = (owner: string, conversationId: string, file: { scopeId: string; path: string }) =>
  `${filesHash(owner, conversationId)}/${file.scopeId}/${encodeURIComponent(file.path)}`;
const go = (hash: string) => {
  if (location.hash === hash) void show();
  else location.hash = hash;
};
function ownerName(owner: string) {
  const { scopeId, workspaceId } = ownerInput(owner);
  if (workspaceId || scopeId === state.hello?.iroriAgent?.scopeId) {
    const name = state.hello?.workspaces?.find((item) => item.id === workspaceId)?.name;
    return name ? `${name} · irori agent` : 'irori agent';
  }
  return (
    state.hello?.vaults.find((vault) => vault.scopeId === scopeId)?.name ?? L('vault', 'Vault')
  );
}
const conversationTitle = (owner: string, conversationId?: string) =>
  state.rows.get(owner)?.find((row) => row.id === conversationId)?.title;

// ---------------------------------------------------------------------------
// Frame

function frame(
  title: string,
  options: { back?: string; action?: Child | Child[]; footer?: HTMLElement } = {},
  ...body: Child[]
) {
  const status = state.connected
    ? { class: 'online', label: L('接続済み', 'Connected') }
    : state.closed === 'off' || state.offline
      ? { class: 'offline', label: L('オフライン', 'Offline') }
      : { class: 'waiting', label: L('再接続中', 'Reconnecting') };
  const parts: Child[] = [
    h(
      'header',
      { class: 'bar' },
      options.back
        ? h(
            'a',
            { class: 'back', href: options.back, 'aria-label': L('戻る', 'Back') },
            h('span', { 'aria-hidden': 'true' }, '‹'),
          )
        : h('span', { class: 'brand', 'aria-hidden': 'true' }),
      // A title cut at two lines is shown whole with a tap; touch has no tooltip.
      h(
        'h1',
        {
          onclick: (event: Event) => (event.currentTarget as HTMLElement).classList.toggle('whole'),
        },
        title,
      ),
      ...[options.action].flat(),
      h(
        'span',
        { class: `link ${status.class}`, role: 'status', title: status.label },
        h('span', { class: 'dot', 'aria-hidden': 'true' }),
        h('span', { class: 'link-label' }, status.label),
      ),
    ),
    !state.connected && state.offline && state.closed !== 'off'
      ? h(
          'p',
          { class: 'banner' },
          L(
            'パソコンの irori につながっていません。irori が閉じているか、スリープ中か、リモート操作がオフです。つながると再接続します。',
            'irori on the computer is not connected: it is closed, asleep, or remote control is off. This page reconnects when it is back.',
          ),
        )
      : !state.connected && state.closed === 'off'
        ? h(
            'p',
            { class: 'banner' },
            L(
              'デスクトップでリモート操作がオフになりました。オンになると再接続します。',
              'Remote control was turned off on the desktop. This page reconnects when it is on again.',
            ),
          )
        : null,
    h('main', {}, ...body),
    options.footer,
  ];
  root.replaceChildren(...parts.filter((part): part is Node => part instanceof Node));
}

function section(title: string, ...children: Child[]) {
  return h('section', { class: 'group', 'aria-label': title }, h('h2', {}, title), ...children);
}

// ---------------------------------------------------------------------------
// Pairing

function guessName() {
  const agent = navigator.userAgent;
  if (/iPad/.test(agent)) return 'iPad';
  if (/iPhone/.test(agent)) return 'iPhone';
  if (/Android/.test(agent)) return 'Android';
  if (/Macintosh/.test(agent)) return 'Mac';
  if (/Windows/.test(agent)) return 'Windows';
  return L('このデバイス', 'This device');
}

function showPairing(pairing?: PairingCode, notice?: string) {
  if (!pairing) {
    root.replaceChildren(
      h(
        'main',
        { class: 'pair' },
        h('span', { class: 'brand large', 'aria-hidden': 'true' }),
        h('h1', {}, L('irori リモート操作', 'irori remote control')),
        notice ? h('p', { class: 'banner' }, notice) : null,
        h(
          'p',
          {},
          L(
            'パソコンの irori で 設定 → リモート操作 → デバイスをペアリング を開き、表示された QR コードをこのデバイスのカメラで読み取ってください。',
            'On your computer, open irori’s Settings → Remote control → Pair a device, then scan the QR code it shows with this device’s camera.',
          ),
        ),
      ),
    );
    return;
  }
  const name = h('input', {
    id: 'device-name',
    type: 'text',
    value: guessName(),
    maxlength: 60,
    autocomplete: 'off',
    required: true,
  });
  const button = h('button', { class: 'primary', type: 'submit' }, L('ペアリング', 'Pair'));
  const form = h(
    'form',
    {
      class: 'pair-form',
      'aria-label': L('ペアリング', 'Pairing'),
      onsubmit: (event: Event) => {
        event.preventDefault();
        button.disabled = true;
        void pairDevice(pairing, name.value.trim() || guessName())
          .then((credential) => {
            saveCredential(credential);
            history.replaceState(null, '', '#/');
            start(credential);
          })
          .catch((error) => {
            button.disabled = false;
            toast(messageOf(error));
          });
      },
    },
    h('label', { for: 'device-name' }, L('このデバイスの名前', 'This device’s name')),
    name,
    button,
  );
  root.replaceChildren(
    h(
      'main',
      { class: 'pair' },
      h('span', { class: 'brand large', 'aria-hidden': 'true' }),
      h('h1', {}, L('irori とペアリング', 'Pair with irori')),
      h(
        'p',
        {},
        L(
          'QR コードを表示したパソコンの irori を、このデバイスから操作できるようにします。名前はパソコンの設定に表示されます。',
          'This device will be able to control irori on the computer that showed the QR code. The name is shown in irori’s settings.',
        ),
      ),
      form,
    ),
  );
  name.focus();
}

function unpaired(notice: string) {
  state.abort?.abort();
  state.client?.close();
  state.client = undefined;
  state.credential = undefined;
  saveCredential(undefined);
  showPairing(undefined, notice);
}

// ---------------------------------------------------------------------------
// Events from the desktop

function follow() {
  void (async () => {
    let delay = 1000;
    while (state.client) {
      const client = state.client;
      const abort = new AbortController();
      state.abort = abort;
      try {
        await client.events(onRemoteEvent, abort.signal);
        delay = 1000;
      } catch (error) {
        const offline = error instanceof RemoteCallError && error.code === 'OFFLINE';
        if (offline !== state.offline) {
          state.offline = offline;
          if (!state.connected) void show();
        }
        if (error instanceof RemoteCallError && error.code === 'UNAUTHORIZED')
          return unpaired(
            L(
              'このデバイスのペアリングは解除されました。もう一度ペアリングしてください。',
              'This device is no longer paired. Pair it again.',
            ),
          );
      }
      if (state.client !== client) return;
      if (state.connected) {
        state.connected = false;
        void show();
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        state.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      state.wake = undefined;
      delay = Math.min(delay * 2, 15000);
    }
  })();
}

function onRemoteEvent(event: RemoteEvent) {
  state.lastFrame = Date.now();
  switch (event.type) {
    case 'ready': {
      state.connected = true;
      state.offline = false;
      state.closed = undefined;
      state.activity = event.activity;
      void refresh();
      return;
    }
    case 'closed':
      if (event.reason === 'revoked')
        return unpaired(
          L(
            'このデバイスのペアリングはパソコンで解除されました。',
            'This device was removed in irori’s settings.',
          ),
        );
      state.closed = 'off';
      state.connected = false;
      void show();
      return;
    case 'agent':
      return onAgent(event.event, event.workspaceId);
    case 'ping':
      return;
  }
}

let homeTimer: ReturnType<typeof setTimeout> | undefined;
let listTimer: ReturnType<typeof setTimeout> | undefined;
function onAgent(event: AgentEvent, workspaceId?: string) {
  const activity = state.activity;
  if (event.resolved) {
    activity.requests = activity.requests.filter((item) => item.requestId !== event.resolved);
  } else if (event.type === 'done') {
    activity.runs = activity.runs.filter((run) => run.runId !== event.runId);
    activity.requests = activity.requests.filter((item) => item.runId !== event.runId);
  } else if (event.scopeId && !event.delegate) {
    if (!activity.runs.some((run) => run.runId === event.runId))
      activity.runs.push({
        runId: event.runId,
        scopeId: event.scopeId,
        ...(workspaceId && { workspaceId }),
        conversationId: event.conversationId,
        agent: event.agent,
      });
    if ((event.type === 'permission' || event.type === 'question') && event.requestId)
      activity.requests.push({
        requestId: event.requestId,
        runId: event.runId,
        scopeId: event.scopeId,
        ...(workspaceId && { workspaceId }),
        conversationId: event.conversationId,
        type: event.type,
        text: clipStart(event.text, 500),
      });
  }
  const view = state.view;
  if (view && event.conversationId === view.conversationId) {
    if (view.loading) view.held.push(event);
    else apply(view, [event]);
  }
  const current = route();
  if (current.name === 'home') {
    clearTimeout(homeTimer);
    homeTimer = setTimeout(() => void showHome(), 150);
  }
  if (
    current.name === 'vault' &&
    event.scopeId &&
    current.owner === ownerOf({ scopeId: event.scopeId, workspaceId }) &&
    (event.type === 'done' || event.role === 'user')
  ) {
    clearTimeout(listTimer);
    listTimer = setTimeout(() => void showVault(current.owner), 300);
  }
}

// ---------------------------------------------------------------------------
// Screens

async function refresh() {
  if (!state.client) return;
  try {
    const hello = await state.client.call('hello', {});
    state.hello = hello;
    state.activity = hello.activity;
    language = hello.desktop.language;
    document.documentElement.lang = language;
  } catch (error) {
    if (error instanceof RemoteCallError && error.code === 'UNAUTHORIZED')
      return unpaired(L('このデバイスはペアリングされていません。', 'This device is not paired.'));
    toast(messageOf(error));
  }
  await show();
}

async function show() {
  const current = route();
  if (current.name !== 'conversation') state.view = undefined;
  if (current.name === 'vault') return showVault(current.owner);
  if (current.name === 'new') return showNew(current.owner);
  if (current.name === 'conversation')
    return showConversation(current.owner, current.conversationId);
  if (current.name === 'files') return showFiles(current.owner, current.conversationId);
  if (current.name === 'file') return showFile(current.owner, current.conversationId, current.file);
  return showHome();
}

interface OwnerRow {
  owner: string;
  name: string;
  meta?: string;
}
/** The workspaces, each with its irori agent and its vaults, then the vaults in none. */
function places(hello: RemoteHello): { name: string; rows: OwnerRow[] }[] {
  const row = (vault: RemoteHello['vaults'][number], meta?: string): OwnerRow => ({
    owner: vault.scopeId,
    name: vault.name,
    ...((meta || vault.host) && {
      meta: [meta, vault.host && `SSH: ${vault.host}`].filter(Boolean).join(' · '),
    }),
  });
  // A desktop from before workspaces names them on each vault alone.
  if (!hello.workspaces)
    return [
      { name: 'vault', rows: hello.vaults.map((item) => row(item, item.workspaces.join(' · '))) },
    ];
  const placed = new Set(hello.workspaces.flatMap((item) => item.scopeIds));
  const rest = hello.vaults.filter((vault) => !placed.has(vault.scopeId));
  return [
    ...hello.workspaces.map((workspace) => ({
      name: workspace.name,
      rows: [
        ...(hello.iroriAgent && workspace.iroriAgentReady
          ? [
              {
                owner: ownerOf({ scopeId: hello.iroriAgent.scopeId, workspaceId: workspace.id }),
                name: 'irori agent',
                meta: L('ワークスペース全体を担当', 'Works across the workspace'),
              },
            ]
          : []),
        ...workspace.scopeIds.flatMap((id) =>
          hello.vaults.filter((vault) => vault.scopeId === id).map((vault) => row(vault)),
        ),
      ],
    })),
    ...(rest.length
      ? [
          {
            name: L('ワークスペース外の vault', 'Other vaults'),
            rows: rest.map((vault) => row(vault)),
          },
        ]
      : []),
  ].filter((place) => place.rows.length);
}

function ownerRow({ owner, name, meta }: OwnerRow) {
  const active = state.activity.runs.filter((run) => ownerOf(run) === owner).length;
  return h(
    'li',
    {},
    h(
      'a',
      { class: 'row', href: `#/v/${owner}` },
      h('span', { class: 'tile', 'aria-hidden': 'true' }, tileInitial(name)),
      h(
        'span',
        { class: 'row-main' },
        h('span', { class: 'row-title' }, name),
        meta ? h('span', { class: 'row-meta' }, meta) : null,
      ),
      active ? h('span', { class: 'badge' }, L(`${active} 件実行中`, `${active} running`)) : null,
      h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'),
    ),
  );
}

function showHome() {
  const hello = state.hello;
  const { requests, runs } = state.activity;
  const open = (item: { scopeId: string; workspaceId?: string; conversationId?: string }) =>
    item.conversationId ? `#/c/${ownerOf(item)}/${item.conversationId}` : `#/v/${ownerOf(item)}`;
  frame(
    hello?.desktop.name ?? state.credential?.desktop ?? 'irori',
    {},
    requests.length
      ? section(
          L('回答を待っています', 'Waiting for you'),
          h(
            'ul',
            { class: 'cards' },
            requests.map((request) =>
              h(
                'li',
                {},
                h(
                  'a',
                  { class: 'card attention', href: open(request) },
                  h(
                    'span',
                    { class: 'eyebrow' },
                    `${ownerName(ownerOf(request))} · ${
                      request.type === 'question' ? L('質問', 'Question') : L('許可', 'Permission')
                    }`,
                  ),
                  h('span', { class: 'card-text' }, request.text || L('確認', 'Request')),
                ),
              ),
            ),
          ),
        )
      : null,
    runs.length
      ? section(
          L('実行中', 'Running'),
          h(
            'ul',
            { class: 'rows' },
            runs.map((run) =>
              h(
                'li',
                {},
                h(
                  'a',
                  { class: 'row', href: open(run) },
                  h('span', { class: 'spinner', 'aria-hidden': 'true' }),
                  h(
                    'span',
                    { class: 'row-main' },
                    h(
                      'span',
                      { class: 'row-title' },
                      conversationTitle(ownerOf(run), run.conversationId) ??
                        L('会話', 'Conversation'),
                    ),
                    h('span', { class: 'row-meta' }, ownerName(ownerOf(run))),
                  ),
                ),
              ),
            ),
          ),
        )
      : null,
    ...(hello
      ? hello.vaults.length || hello.workspaces?.length
        ? places(hello).map((place) =>
            section(place.name, h('ul', { class: 'rows' }, place.rows.map(ownerRow))),
          )
        : [
            section(
              'vault',
              h(
                'p',
                { class: 'empty' },
                L('このパソコンの vault はありません。', 'No vaults on this computer.'),
              ),
            ),
          ]
      : [section('vault', h('p', { class: 'empty' }, L('読み込んでいます…', 'Loading…')))]),
  );
  loadRunTitles();
}

const titleLoads = new Set<string>();
/** The rows of a vault whose running conversation the home screen cannot name yet. */
function loadRunTitles() {
  for (const run of state.activity.runs) {
    const owner = ownerOf(run);
    if (!run.conversationId || state.rows.has(owner) || titleLoads.has(owner)) continue;
    titleLoads.add(owner);
    loadRows(owner)
      .then(() => route().name === 'home' && showHome())
      .catch(() => {})
      .finally(() => titleLoads.delete(owner));
  }
}

async function loadRows(owner: string) {
  const { rows } = await state.client!.call('conversations', ownerInput(owner));
  state.rows.set(owner, rows);
  return rows;
}

async function showVault(owner: string) {
  const newButton = h('a', { class: 'action', href: `#/n/${owner}` }, L('新しい会話', 'New'));
  const cached = state.rows.get(owner);
  const render = (rows?: ConversationSummary[]) => {
    if (route().name !== 'vault') return;
    const shown = rows?.filter((row) => !row.archived);
    frame(
      ownerName(owner),
      { back: '#/', action: newButton },
      !shown
        ? h('p', { class: 'empty' }, L('読み込んでいます…', 'Loading…'))
        : shown.length
          ? h(
              'ul',
              { class: 'rows' },
              shown.map((row) =>
                h(
                  'li',
                  {},
                  h(
                    'a',
                    { class: 'row', href: `#/c/${owner}/${row.id}` },
                    row.running
                      ? h('span', { class: 'spinner', 'aria-hidden': 'true' })
                      : h('span', { class: 'idle', 'aria-hidden': 'true' }),
                    h(
                      'span',
                      { class: 'row-main' },
                      h('span', { class: 'row-title' }, row.pinned ? `📌 ${row.title}` : row.title),
                      h(
                        'span',
                        { class: 'row-meta' },
                        [
                          agentLabel(row.agent),
                          elapsedLabel(row.updatedAt, L),
                          pendingLabel(row.queued, L),
                        ]
                          .filter(Boolean)
                          .join(' · '),
                      ),
                    ),
                    h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'),
                  ),
                ),
              ),
            )
          : h('p', { class: 'empty' }, L('会話はまだありません。', 'No conversations yet.')),
    );
  };
  render(cached);
  try {
    render(await loadRows(owner));
  } catch (error) {
    toast(messageOf(error));
  }
}

const agentLabel = (id: AgentId) =>
  state.hello?.agents.find((agent) => agent.id === id)?.name ?? id;

function composerFor(
  placeholder: string,
  send: (text: string) => Promise<void>,
  extra?: HTMLElement,
) {
  const field = h('textarea', {
    rows: 1,
    placeholder,
    'aria-label': L('エージェントへの指示', 'Instruction to the agent'),
  });
  const button = h(
    'button',
    { class: 'send', type: 'submit', 'aria-label': L('送信', 'Send') },
    h('span', { 'aria-hidden': 'true' }, '↑'),
  );
  let sending = false;
  const update = () => {
    button.disabled = sending || !field.value.trim();
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 180)}px`;
  };
  button.disabled = true;
  field.addEventListener('input', update);
  const form = h(
    'form',
    {
      class: 'composer',
      onsubmit: (event: Event) => {
        event.preventDefault();
        const text = field.value;
        if (!text.trim() || sending) return;
        sending = true;
        button.disabled = true;
        void send(text)
          .then(() => {
            if (field.value === text) field.value = '';
          })
          .catch((error) => toast(messageOf(error)))
          .finally(() => {
            sending = false;
            update();
          });
      },
    },
    extra ?? null,
    h('div', { class: 'composer-box' }, field, button),
  );
  return { form, field };
}

function showNew(owner: string) {
  // Which CLIs an SSH host has is not known here: the host says so as the run starts.
  const far = state.hello?.vaults.some((vault) => vault.scopeId === owner && vault.host);
  const agents = state.hello?.agents.filter((agent) => far || agent.available) ?? [];
  const recent = state.rows.get(owner)?.[0]?.agent;
  const picker = h(
    'select',
    { 'aria-label': 'CLI', class: 'agent-picker' },
    agents.map((agent) =>
      h('option', { value: agent.id, selected: agent.id === recent }, agent.name),
    ),
  );
  const { form, field } = composerFor(
    L('最初の指示を書く…', 'Write the first instruction…'),
    async (prompt) => {
      const result = await state.client!.call('send', {
        ...ownerInput(owner),
        agent: picker.value as AgentId,
        prompt,
      });
      state.rows.delete(owner);
      location.replace(`#/c/${owner}/${result.conversationId}`);
    },
    h('div', { class: 'composer-options' }, h('span', {}, 'CLI'), picker),
  );
  frame(
    L('新しい会話', 'New conversation'),
    { back: `#/v/${owner}`, footer: form },
    agents.length
      ? h(
          'p',
          { class: 'hint' },
          ownerInput(owner).workspaceId
            ? L(
                `${ownerName(owner)} と新しい会話を始めます。パソコンと同じく、許可を確認せずにフルアクセスで実行され、このワークスペースの vault に作業を渡せます。`,
                `Starts a new conversation with ${ownerName(owner)}. As on the computer it runs in full access without asking for permission, and can hand work to this workspace’s vaults.`,
              )
            : L(
                `${ownerName(owner)} の vault agent と新しい会話を始めます。標準のアクセスで実行され、許可の確認はこの画面に届きます。`,
                `Starts a new conversation with ${ownerName(owner)}’s vault agent. It runs in the standard access, and its permission requests come here.`,
              ),
        )
      : h(
          'p',
          { class: 'empty' },
          L('このパソコンで使える CLI がありません。', 'No CLI is available on this computer.'),
        ),
  );
  field.focus();
}

// ---------------------------------------------------------------------------
// A conversation

const keyOf = (event: AgentEvent, index: number) => event.id ?? `${event.runId}:${index}`;

/** Text with fenced code blocks kept apart; everything stays text. */
function richText(text: string) {
  return replyParts(text).map((part) =>
    part.code ? h('pre', { class: 'code' }, h('code', {}, part.text)) : h('p', {}, part.text),
  );
}

/**
 * A tool call as one step, like the window's: what it did and what to, with its
 * details. A result reported apart joins its call's step; other later reports of
 * the call (a CLI's progress) show nothing of their own.
 */
function toolNode(view: View, event: AgentEvent): HTMLElement | null {
  const call = event.call && `${event.runId}:${event.call}`;
  const step = call ? view.calls.get(call) : undefined;
  if (step?.isConnected) {
    if (event.result && event.details) {
      step.querySelector('.tool-result')?.remove();
      step.append(
        h(
          'div',
          { class: 'tool-result' },
          h('small', {}, L('結果', 'Result')),
          h('pre', {}, event.details),
        ),
      );
    }
    return null;
  }
  const target = eventTarget(event.details);
  const title = () => [
    h('span', { class: 'tool-verb' }, event.text || L('ツール', 'Tool')),
    target ? h('span', { class: 'tool-target' }, target) : null,
  ];
  const node = event.details
    ? h('details', { class: 'tool' }, h('summary', {}, ...title()), h('pre', {}, event.details))
    : h('div', { class: 'tool' }, ...title());
  if (call && !event.result) view.calls.set(call, node);
  return node;
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
/** How many of a run's files are shown at its end; the rest are in the conversation's list. */
const madeShown = 3;

/** What a run made that a phone can open, documents before source. */
function madeFiles(view: View, event: AgentEvent) {
  const made = (event.changes ?? []).filter(
    (file) => file.kind !== 'deleted' && !hiddenPath(file.path) && fileView(file.path),
  );
  if (!made.length) return null;
  const rank = (file: { path: string }) => (fileView(file.path) === 'text' ? 1 : 0);
  const sorted = [...made].sort((a, b) => rank(a) - rank(b));
  return h(
    'ul',
    { class: 'made', 'aria-label': L('作ったファイル', 'Files made') },
    ...sorted
      .slice(0, madeShown)
      .map((file) =>
        h(
          'li',
          {},
          h(
            'a',
            { class: 'made-file', href: fileHash(view.owner, view.conversationId, file) },
            h('span', { class: 'made-name' }, baseName(file.path)),
            h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'),
          ),
        ),
      ),
    sorted.length > madeShown
      ? h(
          'li',
          {},
          h(
            'a',
            { class: 'made-file more', href: filesHash(view.owner, view.conversationId) },
            L(`ほか ${sorted.length - madeShown} 件`, `${sorted.length - madeShown} more`),
          ),
        )
      : null,
  );
}

function eventNode(view: View, event: AgentEvent): HTMLElement | null {
  if (event.role === 'user') return h('div', { class: 'msg user' }, event.text);
  switch (event.type) {
    case 'text':
      return h('div', { class: 'msg agent' }, ...richText(event.text));
    case 'tool':
      return toolNode(view, event);
    case 'permission':
    case 'question':
      return h(
        'div',
        { class: 'status' },
        `${event.type === 'question' ? '?' : '🔒'} ${event.text}`,
      );
    case 'error':
      return h('div', { class: 'error-line', role: 'alert' }, event.text);
    case 'done':
      return h(
        'div',
        { class: 'end' },
        madeFiles(view, event),
        h(
          'div',
          { class: `done ${event.outcome ?? ''}` },
          event.outcome === 'completed'
            ? L('完了', 'Completed')
            : event.outcome === 'cancelled'
              ? L('停止しました', 'Stopped')
              : L('失敗しました', 'Failed'),
        ),
      );
    default:
      return event.text.trim() ? h('div', { class: 'status' }, event.text) : null;
  }
}

function apply(view: View, events: AgentEvent[]) {
  for (const event of events) {
    if (event.resolved) view.requests.delete(event.resolved);
    else if ((event.type === 'permission' || event.type === 'question') && event.requestId)
      view.requests.set(event.requestId, event);
    if (event.type === 'done') {
      view.running = false;
      for (const [id, request] of view.requests)
        if (request.runId === event.runId) view.requests.delete(id);
    } else if (!event.resolved) view.running = true;
  }
  view.events = appendConversationEvents(
    view.events,
    events.filter((event) => !event.resolved),
  ).slice(-400);
  schedule(view);
}

let frameRequested = false;
function schedule(view: View) {
  if (frameRequested) return;
  frameRequested = true;
  requestAnimationFrame(() => {
    frameRequested = false;
    if (state.view === view) paint(view);
  });
}

/** Updates the transcript in place: unchanged events keep their nodes, a growing reply its own. */
function paint(view: View) {
  const log = view.log;
  if (!log) return;
  const scroller = document.scrollingElement ?? document.documentElement;
  const atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
  const events = view.events;
  let old = view.rendered;
  // The window slid: the oldest events left the front.
  const first = events[0] && keyOf(events[0], 0);
  const shifted = old.findIndex((item) => item.key === first);
  if (shifted > 0) {
    for (const stale of old.slice(0, shifted)) stale.node?.remove();
    old = old.slice(shifted);
  }
  let at = 0;
  while (
    at < old.length &&
    at < events.length &&
    old[at].key === keyOf(events[at], at) &&
    old[at].text === events[at].text
  )
    at++;
  for (const stale of old.slice(at)) stale.node?.remove();
  const next = old.slice(0, at);
  for (let index = at; index < events.length; index++) {
    const node = eventNode(view, events[index]);
    if (node) log.append(node);
    next.push({ key: keyOf(events[index], index), text: events[index].text, node });
  }
  view.rendered = next;
  paintRequests(view);
  if (view.stop) view.stop.hidden = !view.running;
  if (atEnd) scroller.scrollTop = scroller.scrollHeight;
}

function answersOf(questions: Question[], form: HTMLFormElement): AgentAnswers {
  const data = new FormData(form);
  return Object.fromEntries(
    questions.map((q, index) => {
      const chosen = data.getAll(`q${index}`).map(String);
      const own = String(data.get(`own${index}`) ?? '').trim();
      const other = chosen.includes('\u0000other');
      const picked = chosen.filter((value) => value !== '\u0000other');
      const words = !q.options?.length || other ? own : '';
      if (q.multiple) {
        const lines = q.options?.length ? (words ? [words] : []) : words.split('\n');
        return [q.id, [...picked, ...lines].filter((value) => value.trim())];
      }
      return [q.id, words || picked[0] || ''];
    }),
  );
}

const ownHint = (q: { options?: unknown[] }) =>
  q.options?.length ? L('その他の回答', 'Other answer') : L('回答', 'Answer');

function requestCard(view: View, event: AgentEvent) {
  const questions = event.questions;
  const respond = async (allow: boolean, answers?: AgentAnswers) => {
    for (const button of card.querySelectorAll('button')) button.disabled = true;
    try {
      await state.client!.call('respond', {
        requestId: event.requestId!,
        allow,
        ...(answers && { answers }),
      });
      view.requests.delete(event.requestId!);
      paintRequests(view);
    } catch (error) {
      toast(messageOf(error));
      for (const button of card.querySelectorAll('button')) button.disabled = false;
    }
  };
  const fields = (questions ?? []).map((q, index) =>
    h(
      'fieldset',
      { class: 'question-field' },
      h('legend', {}, q.header ? `${q.header} · ${q.title}` : q.title),
      ...(q.options ?? []).map((option) =>
        h(
          'label',
          { class: 'choice' },
          h('input', {
            type: q.multiple ? 'checkbox' : 'radio',
            name: `q${index}`,
            value: option.label,
          }),
          h(
            'span',
            {},
            h('strong', {}, option.label),
            option.description ? h('small', {}, option.description) : null,
          ),
        ),
      ),
      q.other && q.options?.length
        ? h(
            'label',
            { class: 'choice' },
            h('input', {
              type: q.multiple ? 'checkbox' : 'radio',
              name: `q${index}`,
              value: '\u0000other',
            }),
            h('span', {}, h('strong', {}, L('その他', 'Other'))),
          )
        : null,
      !q.options?.length || q.other
        ? q.multiline
          ? h('textarea', {
              name: `own${index}`,
              rows: 3,
              'aria-label': q.title,
              placeholder: ownHint(q),
            })
          : h('input', {
              name: `own${index}`,
              type: q.secret ? 'password' : 'text',
              autocomplete: 'off',
              'aria-label': q.title,
              placeholder: ownHint(q),
            })
        : null,
    ),
  );
  const card: HTMLFormElement = h(
    'form',
    {
      class: `request ${questions ? 'question' : 'permission'}`,
      'aria-label': questions
        ? L('エージェントからの質問', 'Question from the agent')
        : L('許可の要求', 'Permission request'),
      onsubmit: (submitted: Event) => {
        submitted.preventDefault();
        void respond(true, questions ? answersOf(questions, card) : undefined);
      },
    },
    h('strong', { class: 'request-title' }, event.text),
    ...fields,
    event.details
      ? h(
          'details',
          { class: 'request-details' },
          h('summary', {}, L('操作の詳細', 'Operation details')),
          h('pre', {}, event.details),
        )
      : null,
    h(
      'div',
      { class: 'request-actions' },
      h(
        'button',
        { type: 'button', onclick: () => void respond(false) },
        questions ? L('回答しない', 'Decline') : L('拒否', 'Deny'),
      ),
      h(
        'button',
        { type: 'submit', class: 'primary' },
        questions ? L('回答する', 'Answer') : L('今回のみ許可', 'Allow this time'),
      ),
    ),
  );
  return card;
}

function paintRequests(view: View) {
  const box = view.requestBox;
  if (!box) return;
  const shown = new Set([...box.children].map((node) => (node as HTMLElement).dataset.request));
  const waiting = [...view.requests.values()];
  for (const node of [...box.children] as HTMLElement[])
    if (!view.requests.has(node.dataset.request!)) node.remove();
  for (const event of waiting) {
    if (shown.has(event.requestId)) continue;
    const card = requestCard(view, event);
    card.dataset.request = event.requestId;
    box.append(card);
  }
  box.hidden = !waiting.length;
}

async function showConversation(owner: string, conversationId: string) {
  const previous = state.view;
  const view: View =
    previous?.conversationId === conversationId
      ? previous
      : {
          owner,
          conversationId,
          loading: true,
          held: [],
          events: [],
          requests: new Map(),
          running: false,
          rendered: [],
          calls: new Map(),
        };
  state.view = view;
  view.loading = true;
  view.held = [];
  const stop = h(
    'button',
    {
      class: 'stop',
      type: 'button',
      hidden: true,
      onclick: () =>
        void state
          .client!.call('cancel', { ...ownerInput(owner), conversationId })
          .catch((error) => toast(messageOf(error))),
    },
    L('停止', 'Stop'),
  );
  const { form, field } = composerFor(L('指示を書く…', 'Write an instruction…'), async (prompt) => {
    const result = await state.client!.call('send', {
      ...ownerInput(owner),
      conversationId,
      prompt,
    });
    // The screen may have been drawn again meanwhile: the words sent leave its field too.
    if (view.field?.value === prompt) view.field.value = '';
    if (result.queued) {
      toast(
        L('実行中のため、終わったあとに送ります。', 'Queued: it is sent when the run ends.'),
        'info',
      );
      void loadConversation(view);
    }
  });
  field.value = view.field?.value ?? '';
  if (field.value) field.dispatchEvent(new Event('input'));
  view.field = field;
  view.earlier = h('p', { class: 'earlier', hidden: true });
  view.log = h('div', { class: 'log', role: 'log', 'aria-label': L('会話', 'Conversation') });
  view.requestBox = h('div', { class: 'requests', hidden: true });
  view.stop = stop;
  view.rendered = [];
  view.calls.clear();
  frame(
    conversationTitle(owner, conversationId) ?? L('会話', 'Conversation'),
    {
      back: `#/v/${owner}`,
      action: [
        h(
          'a',
          { class: 'files-link', href: filesHash(owner, conversationId) },
          L('ファイル', 'Files'),
        ),
        stop,
      ],
      footer: h('div', { class: 'dock' }, view.requestBox, form),
    },
    view.earlier,
    view.log,
  );
  if (view.events.length) paint(view);
  await loadConversation(view);
}

async function loadConversation(view: View) {
  view.loading = true;
  view.held = [];
  try {
    const data = await state.client!.call('conversation', {
      ...ownerInput(view.owner),
      conversationId: view.conversationId,
    });
    if (state.view !== view) return;
    view.data = data;
    const held = view.held;
    view.loading = false;
    view.held = [];
    view.requests = new Map(data.requests.map((event) => [event.requestId!, event]));
    view.running = !!data.activeRunId;
    view.events = mergeHeldEvents(
      data.events,
      appendConversationEvents(
        [],
        held.filter((event) => !event.resolved),
      ),
    );
    // Requests and ends that arrived meanwhile still count.
    for (const event of held) {
      if (event.resolved) view.requests.delete(event.resolved);
      else if ((event.type === 'permission' || event.type === 'question') && event.requestId)
        view.requests.set(event.requestId, event);
      if (event.type === 'done') view.running = false;
      else if (!event.resolved) view.running = true;
    }
    const title = data.summary?.title;
    if (title) document.querySelector('header h1')!.textContent = title;
    if (view.earlier) {
      view.earlier.hidden = !data.earlier;
      view.earlier.textContent = data.earlier
        ? L(
            `それより前の ${data.earlier} 件はパソコンで見られます。`,
            `${data.earlier} earlier events are on the computer.`,
          )
        : '';
    }
    view.rendered.forEach((item) => item.node?.remove());
    view.rendered = [];
    view.calls.clear();
    paint(view);
    const scroller = document.scrollingElement ?? document.documentElement;
    scroller.scrollTop = scroller.scrollHeight;
  } catch (error) {
    view.loading = false;
    toast(messageOf(error));
  }
}

// ---------------------------------------------------------------------------
// Files (ADR 111)

const viewNames = (): Record<NonNullable<RemoteFile['view']>, string> => ({
  note: L('ノート', 'Note'),
  page: L('ウェブページ', 'Web page'),
  table: L('表', 'Table'),
  text: L('テキスト', 'Text'),
  pdf: 'PDF',
  word: 'Word',
  slides: L('スライド', 'Slides'),
  sheet: L('表計算', 'Spreadsheet'),
  image: L('画像', 'Image'),
});

function fileRow(owner: string, conversationId: string, file: RemoteFile) {
  const folder = file.path.slice(0, -baseName(file.path).length - 1);
  const where = [file.vault, folder].filter(Boolean).join(' / ');
  const kind = file.view
    ? viewNames()[file.view]
    : L('パソコンで開けます', 'Opens on the computer');
  const main = h(
    'span',
    { class: 'row-main' },
    h('span', { class: 'row-title' }, baseName(file.path)),
    h('span', { class: 'row-meta' }, `${kind} · ${where}`),
  );
  return h(
    'li',
    {},
    file.view
      ? h(
          'a',
          { class: 'row', href: fileHash(owner, conversationId, file) },
          main,
          h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'),
        )
      : h('div', { class: 'row still' }, main),
  );
}

async function showFiles(owner: string, conversationId: string) {
  const hash = location.hash;
  const title = L('ファイル', 'Files');
  const options = { back: `#/c/${owner}/${conversationId}` };
  frame(title, options, h('p', { class: 'hint' }, L('読み込んでいます…', 'Loading…')));
  try {
    const { files } = await state.client!.call('files', { ...ownerInput(owner), conversationId });
    if (location.hash !== hash) return;
    const rows = (list: RemoteFile[]) =>
      h('ul', { class: 'rows' }, ...list.map((file) => fileRow(owner, conversationId, file)));
    const made = files.filter((file) => !file.linked);
    const linked = files.filter((file) => file.linked);
    frame(
      title,
      options,
      made.length ? section(L('作った・変更したファイル', 'Made or changed'), rows(made)) : null,
      linked.length
        ? section(L('返信にリンクのあるファイル', 'Linked in a reply'), rows(linked))
        : null,
      files.length
        ? null
        : h(
            'p',
            { class: 'empty' },
            L(
              'この会話で作ったファイルは、まだありません。',
              'This conversation has made no files yet.',
            ),
          ),
    );
  } catch (error) {
    if (location.hash === hash)
      frame(title, options, failure(error, showFiles, owner, conversationId));
  }
}

function failure<A extends unknown[]>(error: unknown, again: (...args: A) => unknown, ...args: A) {
  return h(
    'div',
    { class: 'failure' },
    h('p', { role: 'alert' }, messageOf(error)),
    h(
      'button',
      { type: 'button', onclick: () => void again(...args) },
      L('もう一度試す', 'Try again'),
    ),
  );
}

/** A web address a shown file wants open: shown whole, and opened by the person's own press. */
function offerLink(url: string) {
  document.querySelector('.offer')?.remove();
  const bar = h(
    'div',
    { class: 'offer', role: 'dialog', 'aria-label': L('リンクを開く', 'Open a link') },
    h('p', {}, url),
    h(
      'div',
      {},
      h('button', { type: 'button', onclick: () => bar.remove() }, L('閉じる', 'Close')),
      h(
        'a',
        {
          class: 'action',
          href: url,
          target: '_blank',
          rel: 'noopener noreferrer',
          onclick: () => bar.remove(),
        },
        L('開く', 'Open'),
      ),
    ),
  );
  document.body.append(bar);
}

async function showFile(
  owner: string,
  conversationId: string,
  file: { scopeId: string; path: string },
) {
  const hash = location.hash;
  const title = baseName(file.path);
  const options = { back: filesHash(owner, conversationId) };
  const status = h('p', { class: 'hint', role: 'status' }, L('読み込んでいます…', 'Loading…'));
  // It has no origin of its own, so what a file could do there reaches no key kept here.
  const viewer = h('iframe', {
    class: 'viewer',
    title,
    sandbox: 'allow-scripts',
    referrerpolicy: 'no-referrer',
    src: `${fileViewPath}index.html`,
  });
  const holder = h('div', { class: 'viewer-holder' }, status, viewer);
  const live = () => location.hash === hash && viewer.isConnected;
  const waiting: ToFileView[] = [];
  let ready = false;
  const tell = (message: ToFileView) => {
    if (ready) viewer.contentWindow?.postMessage(message, '*');
    else waiting.push(message);
  };
  const hear = (event: MessageEvent<FromFileView | undefined>) => {
    if (!viewer.isConnected) return removeEventListener('message', hear);
    if (event.source !== viewer.contentWindow) return;
    if (event.data?.irori === 'view-ready') {
      ready = true;
      for (const message of waiting.splice(0)) tell(message);
    } else if (event.data?.irori === 'view-link') {
      const url = viewedLink(event.data.url);
      if (url) offerLink(url);
    }
  };
  frame(title, options, holder);
  addEventListener('message', hear);
  try {
    await sendFile(
      (input) => state.client!.call('file', input),
      { ...ownerInput(owner), conversationId, file },
      language,
      tell,
      (part) => {
        status.textContent = L(
          `読み込んでいます… ${Math.round(part * 100)}%`,
          `Loading… ${Math.round(part * 100)}%`,
        );
      },
      live,
    );
    status.remove();
  } catch (error) {
    if (live()) holder.replaceWith(failure(error, showFile, owner, conversationId, file));
  }
}

// ---------------------------------------------------------------------------
// Start

function start(credential: Pairing) {
  state.credential = credential;
  state.client = new RemoteClient(credential.base, credential, {
    // The desktop is back on the relay: follow it now rather than after the current wait.
    onOnline: () => state.wake?.(),
  });
  void show();
  follow();
}

/** A pairing code in the address: it leaves the address bar and the history at once. */
function takePairing() {
  const pairing = readPairingFragment(location.hash);
  if (pairing) history.replaceState(null, '', location.pathname);
  return pairing;
}

window.addEventListener('hashchange', () => {
  // A code scanned into a page that is already open pairs it afresh.
  const pairing = takePairing();
  if (!pairing) return void show();
  state.abort?.abort();
  state.client?.close();
  state.client = undefined;
  showPairing(pairing);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.client) return;
  // A phone suspends a page in the background: reconnect at once when it returns.
  if (!state.connected) state.wake?.();
  else void refresh();
});
// A stream that has said nothing for longer than its pings is gone; start another.
setInterval(() => {
  if (state.connected && Date.now() - state.lastFrame > 50_000) state.abort?.abort();
}, 10_000);

const pairing = takePairing();
if (pairing) {
  showPairing(pairing);
} else {
  const credential = loadCredential();
  if (credential) start(credential);
  else showPairing();
}
