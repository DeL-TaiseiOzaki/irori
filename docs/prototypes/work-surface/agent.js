/* Stand-alone fixture of src/app/AgentColumn.tsx's vault column.
 * No HostAPI, provider, network request or remote execution is connected.
 * Classic script intentionally supports a downloaded file:// HTML document. */
(() => {
  'use strict';
  const providers = ['Codex', 'Claude Code', 'OpenCode', 'Pi', 'Hermes Agent', 'Antigravity CLI'];
  // Lucide drawings used by src/app/Icon.tsx, retained as inline SVG for file://.
  const drawings = {
    close: '<path d="m18 6-12 12M6 6l12 12"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    up: '<path d="m5 12 7-7 7 7M12 19V5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    agent:
      '<path d="M16 10a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><path d="M20 8a2 2 0 0 1 2 2v12l-4-4h-8a2 2 0 0 1-2-2v-2"/>',
    book: '<path d="M12 7v14M3 3h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5v16h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3z"/>',
    squarePen:
      '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="m16 3 5 5M18 1a2.8 2.8 0 0 1 4 4L12 15l-5 1 1-5Z"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2"/>',
    attach:
      '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l10-10a4 4 0 0 1 5.66 5.66l-10 10a2 2 0 0 1-2.83-2.83l9.19-9.19"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
    check: '<path d="m20 6-11 11-5-5"/>',
  };
  const icon = (name, size = 16, extra = '') =>
    `<svg class="ui-icon ${extra}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${drawings[name] || drawings.agent}</svg>`;
  const escape = (value) =>
    String(value).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const tile = (size) =>
    `<span class="brain-tile" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px" aria-hidden="true"><svg class="brain-tile-shape" viewBox="0 0 26 26"><polygon class="brain-tile-fill" points="7.62,0 18.38,0 26,7.62 26,18.38 18.38,26 7.62,26 0,18.38 0,7.62"/></svg><span>編</span></span>`;
  const button = (action, label, glyph) =>
    `<button type="button" class="agent-icon-button" data-agent-action="${action}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
  const key = 'irori.work-surface.agent.fixture.v1';
  const samples = [
    {
      id: 'sample-outline',
      title: 'ノートの構成を相談',
      provider: 'Codex',
      messages: [
        { type: 'user', text: 'このノートの構成を確認して、次に考えることを整理して。' },
        {
          type: 'assistant',
          text: '目的と理由が順に読める構成です。次にすることは、判断に必要な材料と担当を一つずつ明確にすると追いやすくなります。\n\n本文は書き換えず、まず参照するノートをそろえてから進めましょう。',
        },
      ],
    },
    {
      id: 'sample-writing',
      title: '文章を短く整える',
      provider: 'Claude Code',
      messages: [
        { type: 'user', text: '最初の段落を、内容を保ったまま短くする案がほしい。' },
        {
          type: 'assistant',
          text: '結論を最初の一文に置き、理由を次の段落に分けると読みやすくなります。本文の編集前に、残したい言葉を確認してください。',
        },
      ],
    },
  ];
  let state = {
    provider: 'Codex',
    model: '既定のモデル',
    access: '既定',
    prompt: '',
    files: [],
    current: 'new',
    conversations: [],
  };
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (saved && typeof saved === 'object') {
      state.provider = providers.includes(saved.provider) ? saved.provider : 'Codex';
      state.prompt = typeof saved.prompt === 'string' ? saved.prompt : '';
      state.files = Array.isArray(saved.files)
        ? saved.files.filter((f) => typeof f.name === 'string').slice(0, 10)
        : [];
      state.conversations = Array.isArray(saved.conversations)
        ? saved.conversations.filter((c) => typeof c.id === 'string' && Array.isArray(c.messages))
        : [];
      state.current = typeof saved.current === 'string' ? saved.current : 'new';
      state.access = ['既定', 'フルアクセス'].includes(saved.access) ? saved.access : state.access;
    }
  } catch (_) {
    /* file:// storage may be unavailable; in-memory state still works. */
  }
  let panel,
    callbacks = {},
    context = { title: '', references: [] },
    noteOmitted = false,
    history = false;
  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch (_) {}
  };
  const current = () => [...state.conversations, ...samples].find((c) => c.id === state.current);
  const describe = (text) => {
    const output = panel.querySelector('[data-agent-notice]');
    if (output) output.textContent = text;
  };
  const renderLog = () => {
    const log = panel.querySelector('.conversation');
    const messages = current()?.messages || [];
    log.innerHTML = messages.length
      ? messages
          .map((message) =>
            message.type === 'user'
              ? `<div class="message user"><span>${escape(message.text)}</span>${message.files?.length ? `<ul class="attachment-list">${message.files.map((f) => `<li class="attachment">${icon('file', 14)} <span class="attachment-name">${escape(f.name)}</span></li>`).join('')}</ul>` : ''}</div>`
              : `<div class="agent-label">${icon('agent', 12)}${escape(current()?.provider || state.provider)}</div><div class="message text message-markdown">${escape(
                  message.text,
                )
                  .split('\n\n')
                  .map((t) => `<p>${t.replace(/\n/g, '<br>')}</p>`)
                  .join('')}</div>`,
          )
          .join('')
      : `<div class="conversation-empty" aria-hidden="true"><span class="conversation-empty-mark">${icon('agent', 20)}</span><strong>編集室</strong></div>`;
    log.scrollTop = log.scrollHeight;
    log.hidden = history;
    const list = panel.querySelector('.conversation-history');
    list.hidden = !history;
    list.innerHTML = `<h3>会話</h3><ul>${[...state.conversations, ...samples].map((c) => `<li class="history-row ${c.id === state.current ? 'current' : ''}"><button class="history-open" data-conversation="${escape(c.id)}"><span class="history-title">${icon('agent', 12)}${escape(c.title)}</span><small>${escape(c.provider)} · ${samples.includes(c) ? 'サンプル会話' : 'この端末の会話'}</small></button></li>`).join('')}</ul>`;
    panel
      .querySelector('[data-agent-action="history"]')
      .setAttribute('aria-pressed', String(history));
  };
  const renderContext = () => {
    panel.querySelector('.composer-context').innerHTML =
      `<span class="context-chip">${tile(16)}編集室</span>` +
      (context.title
        ? noteOmitted
          ? `<button class="context-add" data-agent-action="restore-note" aria-label="${escape(context.title)} を相談の対象に戻す">${icon('plus', 13)}${escape(context.title)}</button>`
          : `<span class="context-chip">${icon('book', 13, 'layer-icon Knowledge_Base')}<span class="context-chip-label">${escape(context.title)}</span><button data-agent-action="omit-note" aria-label="${escape(context.title)} を相談の対象から外す">${icon('close', 12)}</button></span>`
        : '') +
      context.references
        .map(
          (title, i) =>
            `<span class="context-chip reference">${tile(16)}<span class="context-chip-label">${escape(title)}</span><button data-remove-reference="${i}" aria-label="${escape(title)} を参照から外す">${icon('close', 12)}</button></span>`,
        )
        .join('') +
      `<button class="context-add" data-agent-action="references" aria-label="参照に追加">${icon('plus', 13)}参照</button>`;
  };
  const renderFiles = () => {
    panel.querySelector('.composer-attachments').innerHTML = state.files
      .map(
        (file, index) =>
          `<span class="attachment">${icon('file', 14)}<span class="attachment-name">${escape(file.name)}</span><small>${Math.max(1, Math.round((file.size || 0) / 1024))} KB</small><button type="button" data-remove-file="${index}" aria-label="${escape(file.name)} を添付から外す">${icon('close', 12)}</button></span>`,
      )
      .join('');
    panel.querySelector('.send-button').disabled = !state.prompt.trim() && !state.files.length;
  };
  const sync = () => {
    panel.querySelector('[data-agent-provider]').value = state.provider;
    panel.querySelector('.composer textarea').value = state.prompt;
    panel.querySelector('[data-agent-model]').textContent = state.model;
    panel
      .querySelector('.composer-settings')
      .classList.toggle('full', state.access === 'フルアクセス');
    panel.querySelector('[data-agent-access]').textContent =
      state.access === 'フルアクセス' ? 'フルアクセス · ' : '';
    renderContext();
    renderFiles();
    renderLog();
  };
  const send = () => {
    if (!state.prompt.trim() && !state.files.length) return;
    let conversation = current();
    if (!conversation || samples.includes(conversation)) {
      conversation = {
        id: `local-${Date.now()}`,
        title: state.prompt.trim().slice(0, 30) || '添付ファイル',
        provider: state.provider,
        messages: conversation ? [...conversation.messages] : [],
      };
      state.conversations.unshift(conversation);
      state.current = conversation.id;
    }
    conversation.messages.push({
      type: 'user',
      text: state.prompt.trim(),
      files: [...state.files],
    });
    conversation.messages.push({
      type: 'assistant',
      text: '画面比較用のサンプル応答です。指示と添付ファイル名をこのページ内の会話に追加しました。AI への送信やノート本文の編集は行っていません。',
    });
    state.prompt = '';
    state.files = [];
    history = false;
    save();
    sync();
    describe('この端末内の会話に追加しました。');
  };
  const attach = (files) => {
    state.files.push(
      ...Array.from(files)
        .slice(0, 10 - state.files.length)
        .map((f) => ({ name: f.name, size: f.size })),
    );
    save();
    renderFiles();
  };
  const mount = (element, options = {}) => {
    callbacks = options;
    if (panel === element && element.dataset.agentMounted) return;
    panel = element;
    panel.dataset.agentMounted = 'true';
    panel.classList.add('agent-panel', 'chrome');
    panel.setAttribute('aria-label', 'エージェント');
    panel.innerHTML = `
      <header class="agent-header">
        <span title="編集室 の vault agent">
          <span class="agent-mark">
            ${tile(26)}
            <span class="agent-sparkle">${icon('agent', 10)}</span>
          </span>
        </span>
        <label class="agent-picker">
          <select aria-label="エージェント" data-agent-provider>
            ${providers.map((name) => `<option>${name}</option>`).join('')}
          </select>
          ${icon('chevronDown', 12, 'agent-picker-caret')}
        </label>
        <span class="agent-header-space"></span>
        ${button('new', '新しい会話', 'squarePen')}
        ${button('history', '履歴', 'history')}
        ${button('close', 'この列を閉じる', 'close')}
      </header>
      <div class="conversation-history" hidden aria-label="会話の履歴"></div>
      <div class="conversation" role="log" aria-label="会話" aria-live="polite"></div>
      <div class="composer">
        <div class="composer-box">
          <div class="composer-context" aria-label="相談の対象"></div>
          <div class="composer-attachments" aria-label="添付ファイル"></div>
          <textarea aria-label="エージェントへの指示"
            placeholder="ノートについて相談、編集を依頼…"
            rows="3" maxlength="100000"></textarea>
          <div class="composer-actions">
            <div class="composer-selects">
              ${button('attach', 'ファイルを添付', 'attach')}
              <input type="file" multiple hidden data-agent-files>
            </div>
            <div class="composer-send">
              <button type="button" class="composer-settings" data-agent-action="settings"
                aria-label="会話の設定" title="モデル・思考量・アクセス">
                <span data-agent-access></span>
                <span class="composer-settings-model">
                  <span data-agent-model>既定のモデル</span>
                </span>
                ${icon('chevronDown', 12, 'composer-settings-caret')}
              </button>
              <button type="button" class="send-button" data-agent-action="send"
                aria-label="送信" title="送信">${icon('up', 17)}</button>
            </div>
          </div>
        </div>
        <small class="fixture-note">
          画面比較用 · AI へ送信しません <span role="status" data-agent-notice></span>
        </small>
      </div>
      <dialog class="agent-settings-fixture" aria-label="会話の設定">
        <form method="dialog">
          <h3>会話の設定</h3>
          <label>モデル
            <select data-setting-model><option>既定のモデル</option></select>
          </label>
          <label>アクセス
            <select data-setting-access><option>既定</option><option>フルアクセス</option></select>
          </label>
          <small class="fixture-note">画面比較用の設定です。実行権限は変わりません。</small>
          <button value="done">閉じる</button>
        </form>
      </dialog>`;
    panel.addEventListener('click', (event) => {
      const action = event.target.closest('[data-agent-action]')?.dataset.agentAction;
      if (action === 'new') {
        state.current = 'new';
        state.prompt = '';
        state.files = [];
        history = false;
        save();
        sync();
        panel.querySelector('textarea').focus();
      }
      if (action === 'history') {
        history = !history;
        renderLog();
      }
      if (action === 'close') callbacks.onClose?.();
      if (action === 'references') callbacks.openReferences?.();
      if (action === 'omit-note' || action === 'restore-note') {
        noteOmitted = action === 'omit-note';
        renderContext();
      }
      if (action === 'attach') panel.querySelector('[data-agent-files]').click();
      if (action === 'send') send();
      if (action === 'settings') {
        panel.querySelector('[data-setting-model]').value = state.model;
        panel.querySelector('[data-setting-access]').value = state.access;
        panel.querySelector('dialog').showModal();
      }
      const pick = event.target.closest('[data-conversation]');
      if (pick) {
        state.current = pick.dataset.conversation;
        state.provider = current().provider;
        history = false;
        save();
        sync();
      }
      const remove = event.target.closest('[data-remove-file]');
      if (remove) {
        state.files.splice(Number(remove.dataset.removeFile), 1);
        save();
        renderFiles();
      }
      const ref = event.target.closest('[data-remove-reference]');
      if (ref) {
        context.references.splice(Number(ref.dataset.removeReference), 1);
        renderContext();
        panel.dispatchEvent(
          new CustomEvent('agentreferenceschange', {
            bubbles: true,
            detail: { references: [...context.references] },
          }),
        );
      }
    });
    panel.addEventListener('input', (event) => {
      if (event.target.matches('.composer textarea')) {
        state.prompt = event.target.value;
        save();
        renderFiles();
      }
    });
    panel.addEventListener('change', (event) => {
      if (event.target.matches('[data-agent-provider]')) {
        state.provider = event.target.value;
        state.current = 'new';
        history = false;
        save();
        renderLog();
      }
      if (event.target.matches('[data-agent-files]')) {
        attach(event.target.files || []);
        event.target.value = '';
      }
      if (event.target.matches('[data-setting-model]')) {
        state.model = event.target.value;
        save();
        panel.querySelector('[data-agent-model]').textContent = state.model;
      }
      if (event.target.matches('[data-setting-access]')) {
        state.access = event.target.value;
        save();
        panel
          .querySelector('.composer-settings')
          .classList.toggle('full', state.access === 'フルアクセス');
        panel.querySelector('[data-agent-access]').textContent =
          state.access === 'フルアクセス' ? 'フルアクセス · ' : '';
      }
    });
    panel.querySelector('.composer textarea').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        send();
      }
    });
    panel.querySelector('.composer-box').addEventListener('dragover', (event) => {
      event.preventDefault();
    });
    panel.querySelector('.composer-box').addEventListener('drop', (event) => {
      event.preventDefault();
      attach(event.dataTransfer?.files || []);
    });
    sync();
  };
  const setContext = (next) => {
    if (typeof next?.title === 'string' && next.title !== context.title) {
      context.title = next.title;
      noteOmitted = false;
    }
    if (Array.isArray(next?.references))
      context.references = next.references.filter((v) => typeof v === 'string');
    if (panel) renderContext();
  };
  window.workSurfaceAgent = Object.freeze({ mount, setContext });
})();
