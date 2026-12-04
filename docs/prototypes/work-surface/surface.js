'use strict';

// All notes and permission decisions in this surface are fixtures in this browser.
const notes = [
  { title: '冬の取材計画', body: '冬の朝、市場が開く前の一時間を歩く。\n\n最初の訪問先は駅の東側にある朝市。通りが明るくなる前に、店を開ける人の手元と音を記録したい。\n\n聞きたいこと\n\n・冬に入って、準備の手順はどう変わったか。\n・初めて来た人に歩いてほしい道はどこか。\n\n帰りに川沿いの喫茶店へ寄り、聞き取った言葉をその日のうちに書き起こす。' },
  { title: '朝市の聞き取り', body: '現地で確認すること\n\n出店の準備は午前五時半ごろに始まる。録音前に目的を説明し、相手の希望する呼び名を確認する。' },
  { title: '川沿いの散歩道', body: '橋を起点に、西岸を北へ。\n\n冬は日陰の道が凍る。朝市からの帰り道は橋の手前で商店街に入る。' },
];
const get = id => document.getElementById(id);
const buttons = selector => [...document.querySelectorAll(selector)];
const layouts = ['focus', 'studio', 'context'];
const storageKey = 'irori-design-study:work-surface:v1';
let saved = notes.map(note => note.body);
try {
  const previous = JSON.parse(localStorage.getItem(storageKey));
  if (Array.isArray(previous) && previous.length === notes.length && previous.every(value => typeof value === 'string')) saved = previous;
} catch { /* A file viewer can disable local storage. Keep a session copy. */ }
const drafts = saved.slice();
const attachments = notes.map((_, index) => new Set(index === 0 ? [1] : []));
const permissions = new Set();
let activeNote = 0;
let mode = 'agent';
let volatileSave = false;
const narrow = matchMedia('(max-width: 800px)');
const title = () => notes[activeNote].title;
const grantKey = () => JSON.stringify([get('agent').value, activeNote, [...attachments[activeNote]].sort()]);

function updateEditorState() {
  get('count').textContent = `${[...drafts[activeNote]].length} 文字`;
  const dirty = drafts[activeNote] !== saved[activeNote];
  get('save-state').textContent = dirty ? '未保存' : volatileSave ? 'この画面に保存済み' : '保存済み';
  get('save').disabled = !dirty;
  if (mode === 'changes') showDiff();
}
function fitEditor() {
  const editor = get('editor');
  editor.style.height = 'auto';
  editor.style.height = `${editor.scrollHeight + 2}px`;
}
function chooseNote(index) {
  activeNote = index;
  get('note-title').textContent = title();
  get('active-file').textContent = `${title()}.md`;
  get('target').textContent = `編集室 / ${title()}`;
  get('editor').value = drafts[index];
  buttons('.file').forEach((button, i) => {
    if (index === i) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  get('editor').parentElement.scrollTop = 0;
  updateEditorState();
  showReferences();
  showReview();
  fitEditor();
}
function saveNote() {
  saved[activeNote] = drafts[activeNote];
  try {
    localStorage.setItem(storageKey, JSON.stringify(saved));
    volatileSave = false;
  } catch { volatileSave = true; }
  updateEditorState();
}
function showReferences() {
  const refs = attachments[activeNote];
  const list = get('reference-list');
  list.replaceChildren();
  notes.forEach((note, index) => {
    if (index === activeNote) return;
    const label = document.createElement('label');
    label.className = 'reference';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = refs.has(index);
    checkbox.onchange = () => {
      if (checkbox.checked) refs.add(index);
      else refs.delete(index);
      get('reference-status').textContent = `${refs.size} 件を添付`;
      showReview();
    };
    label.append(checkbox, note.title);
    list.append(label);
  });
  get('reference-status').textContent = `${refs.size} 件を添付`;
}
function showReview() {
  const count = attachments[activeNote].size;
  const approved = permissions.has(grantKey());
  get('review-status').textContent = count === 0 ? '参照なし' : approved ? '参照を許可済み' : '確認待ち';
  const sideButton = get('side-button');
  const summary = `${get('agent').value} · ${get('review-status').textContent}`;
  sideButton.textContent = get('companion').hidden ? summary : get('side-title').textContent;
  sideButton.title = `${get('target').textContent} / ${summary}`;
  get('agent-pane').classList.toggle('pending', count > 0 && !approved);
  get('request-text').textContent = count ? `${get('agent').value} が添付資料 ${count} 件を参照${approved ? 'できます。' : 'するには許可が必要です。'}` : '「資料」で、この作業に使うノートを選べます。';
  get('review').hidden = !count || approved;
}
function showDiff() {
  const before = saved[activeNote].split('\n');
  const after = drafts[activeNote].split('\n');
  const diff = get('diff');
  diff.replaceChildren();
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  if (start === before.length && start === after.length) { diff.textContent = '未保存の変更はありません。'; return; }
  let endBefore = before.length, endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) { endBefore--; endAfter--; }
  for (const [tag, lines] of [['del', before.slice(start, endBefore)], ['ins', after.slice(start, endAfter)]]) {
    for (const line of lines) {
      const element = document.createElement(tag);
      element.className = 'diff-line';
      element.textContent = `${tag === 'ins' ? '+' : '−'} ${line}`;
      diff.append(element);
    }
  }
}
function selectMode(next) {
  mode = next;
  const panes = { agent: 'agent-pane', references: 'refs-pane', changes: 'changes-pane' };
  Object.entries(panes).forEach(([key, id]) => { get(id).hidden = key !== mode; });
  buttons('[data-mode]').forEach(button => button.setAttribute('aria-pressed', button.dataset.mode === mode));
  if (mode === 'changes') showDiff();
}
function setPanel(id, visible) {
  get(id).hidden = !visible;
  get(id === 'files' ? 'nav-button' : 'side-button').setAttribute('aria-expanded', visible);
  if (id === 'companion') showReview();
  requestAnimationFrame(fitEditor);
}
function togglePanel(id) {
  const opening = get(id).hidden;
  if (opening && narrow.matches) setPanel(id === 'files' ? 'companion' : 'files', false);
  setPanel(id, opening);
  if (opening) get(id).querySelector('summary,button').focus();
}
function setLayout(layout) {
  get('shell').dataset.layout = layout;
  setPanel('files', layout === 'studio' && !narrow.matches);
  setPanel('companion', layout !== 'focus' && !narrow.matches);
  const label = layout === 'context' ? '作業パネル' : 'エージェント';
  get('side-title').textContent = label;
  showReview();
  selectMode(layout === 'context' ? 'references' : 'agent');
  buttons('button[data-layout]').forEach(button => button.setAttribute('aria-pressed', button.dataset.layout === layout));
  location.replace(`#${layout}`);
}
notes.forEach((note, index) => {
  const button = document.createElement('button');
  button.className = 'file';
  const icon = document.createElement('span');
  icon.className = 'doc-icon';
  icon.ariaHidden = 'true';
  const name = document.createElement('span');
  name.textContent = note.title;
  button.append(icon, name);
  button.onclick = () => {
    chooseNote(index);
    if (narrow.matches || get('shell').dataset.layout === 'context') { setPanel('files', false); get('editor').focus(); }
  };
  get('file-list').append(button);
});
get('theme').onchange = event => { document.documentElement.dataset.theme = event.target.value; };
get('editor').oninput = event => { drafts[activeNote] = event.target.value; updateEditorState(); fitEditor(); };
get('save').onclick = saveNote;
get('nav-button').onclick = () => togglePanel('files');
get('side-button').onclick = () => togglePanel('companion');
get('close-side').onclick = () => { setPanel('companion', false); get('side-button').focus(); };
buttons('button[data-layout]').forEach(button => { button.onclick = () => setLayout(button.dataset.layout); });
buttons('[data-mode]').forEach(button => { button.onclick = () => selectMode(button.dataset.mode); });
get('agent').onchange = showReview;
get('review').onclick = () => {
  const references = [...attachments[activeNote]].map(index => `「${notes[index].title}」`).join('、');
  get('permission-detail').textContent = `${get('agent').value} が「${title()}」の作業で ${references} を読み取ります。`;
  get('permission').returnValue = 'close';
  get('permission').showModal();
};
get('permission').onclose = () => {
  if (get('permission').returnValue === 'allow') { permissions.add(grantKey()); showReview(); get('agent').focus(); }
};
document.addEventListener('keydown', event => {
  if (get('permission').open) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveNote(); return; }
  if (event.key === 'Escape') {
    for (const [id, trigger] of [['companion','side-button'], ['files','nav-button']]) {
      if (!get(id).hidden && getComputedStyle(get(id)).position === 'absolute') { setPanel(id, false); get(trigger).focus(); break; }
    }
  }
});
narrow.addEventListener('change', () => setLayout(get('shell').dataset.layout));
new ResizeObserver(fitEditor).observe(get('editor').parentElement);
chooseNote(0);
const requested = location.hash.slice(1);
setLayout(layouts.includes(requested) ? requested : 'studio');
