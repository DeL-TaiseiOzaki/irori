'use strict';

// Notes in this design study are stored only in this browser.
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
let toastTimer;
let activeNote = 0;
const narrow = matchMedia('(max-width: 800px)');
const title = () => notes[activeNote].title;
function updateAgentContext() {
  const references = [...attachments[activeNote]].map(index => notes[index].title);
  get('ref-count').textContent = String(references.length);
  window.workSurfaceAgent.setContext({ title: title(), references });
}

function updateEditorState() {
  get('count').textContent = `${[...drafts[activeNote]].length} 文字`;
  const dirty = drafts[activeNote] !== saved[activeNote];
  get('save-state').textContent = dirty ? '未保存' : '保存済み';
  get('save').setAttribute('aria-disabled', !dirty);
  if (!get('changes-pane').hidden) showDiff();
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
  get('ref-target').textContent = `編集室 / ${title()}`;
  get('editor').value = drafts[index];
  buttons('.file').forEach((button, i) => {
    if (index === i) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  get('editor').parentElement.scrollTop = 0;
  updateEditorState();
  showReferences();
  updateAgentContext();
  fitEditor();
}
function notifySave(message) {
  const toast = get('save-toast');
  clearTimeout(toastTimer);
  toast.textContent = message;
  toastTimer = setTimeout(() => { toast.textContent = ''; }, 3000);
}
function saveNote() {
  if (saved[activeNote] === drafts[activeNote]) return;
  const updated = saved.slice();
  updated[activeNote] = drafts[activeNote];
  try {
    localStorage.setItem(storageKey, JSON.stringify(updated));
  } catch {
    notifySave('保存できませんでした。下書きはこの画面に残っています。');
    return;
  }
  saved = updated;
  updateEditorState();
  notifySave(`「${title()}」を保存しました`);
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
      updateAgentContext();
    };
    label.append(checkbox, note.title);
    list.append(label);
  });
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
function setChanges(visible) {
  get('changes-pane').hidden = !visible;
  get('changes-button').setAttribute('aria-expanded', visible);
  if (visible) showDiff();
}
function setPanel(id, visible) {
  get(id).hidden = !visible;
  get(id === 'files' ? 'nav-button' : 'side-button').setAttribute('aria-expanded', visible);
  requestAnimationFrame(fitEditor);
}
function togglePanel(id) {
  const opening = get(id).hidden;
  if (opening && narrow.matches) setPanel(id === 'files' ? 'companion' : 'files', false);
  setPanel(id, opening);
  if (opening) get(id).querySelector('summary,button:not(:disabled),select:not(:disabled)')?.focus();
}
function setLayout(layout) {
  get('shell').dataset.layout = layout;
  setPanel('files', layout === 'studio' && !narrow.matches);
  setPanel('companion', layout !== 'focus' && !narrow.matches);
  setChanges(layout === 'context');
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
const openReferences = () => get('references').showModal();
get('refs-button').onclick = openReferences;
get('changes-button').onclick = () => setChanges(get('changes-pane').hidden);
get('close-changes').onclick = () => { setChanges(false); get('changes-button').focus(); };
buttons('button[data-layout]').forEach(button => { button.onclick = () => setLayout(button.dataset.layout); });
window.workSurfaceAgent.mount(get('companion'), {
  openReferences,
  onClose() { setPanel('companion', false); get('side-button').focus(); },
});
get('companion').addEventListener('agentreferenceschange', event => {
  const remaining = new Set(event.detail.references);
  for (const index of attachments[activeNote]) {
    if (!remaining.has(notes[index].title)) attachments[activeNote].delete(index);
  }
  get('ref-count').textContent = String(attachments[activeNote].size);
  showReferences();
});
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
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
