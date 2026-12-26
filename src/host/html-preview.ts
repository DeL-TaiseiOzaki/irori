import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { htmlPreviewPattern, previewScheme } from '../domain/viewers';
import {
  libraryAddress,
  type Library,
  libraryHosts,
  libraryOrigin,
  LibraryStore,
  localReferences,
  mappedImports,
  PageLibraries,
  rewritten,
} from './page-libraries';

/** How many of the files a page loaded are read again to see whether it changed. */
const watchedFiles = 64;
const watchedLength = 8 * 1024 * 1024;
/** How many of a page's own files are read for the libraries they name, and how long they may be. */
const scannedFiles = 32;
const scannedLength = 2 * 1024 * 1024;
const scannedTotal = 16 * 1024 * 1024;

/**
 * What the pages' requests together may take of irori, which answers them on the thread
 * everything else waits for: how many are made ready at once, how many bytes stand ready for
 * the pages to take, how long the others wait for that, and how many may come in a second.
 */
const answeredAtOnce = 4;
const readyLimit = 512 * 1024 * 1024;
const patience = 30_000;
const pieceLength = 1024 * 1024;
const waitingLimit = 2000;
const askedLimit = 1000;
/** What irori made of a page's files is kept while the page is on show, up to this. */
const madeLimit = 128 * 1024 * 1024;

class Turns {
  private busy = 0;
  private ready = 0;
  private waiting: { go: () => void; gone: boolean }[] = [];

  private get free() {
    return this.busy < answeredAtOnce && this.ready <= readyLimit;
  }

  /** Runs `make` in its turn; undefined when the page does not take what stands ready for it. */
  async run(make: () => Promise<Response>): Promise<Response | undefined> {
    const until = Date.now() + patience;
    while (!this.free) {
      const left = until - Date.now();
      if (left <= 0 || this.waiting.length >= waitingLimit) return undefined;
      await new Promise<void>((resolve) => {
        const turn = {
          gone: false,
          go: () => {
            clearTimeout(timer);
            resolve();
          },
        };
        const timer = setTimeout(() => {
          turn.gone = true;
          resolve();
        }, left);
        this.waiting.push(turn);
      });
    }
    this.busy++;
    try {
      return await make();
    } finally {
      this.busy--;
      this.next();
    }
  }
  private next() {
    for (let left = this.free ? answeredAtOnce - this.busy : 0; left && this.waiting.length;) {
      const turn = this.waiting.shift()!;
      if (turn.gone) continue;
      turn.go();
      left--;
    }
  }

  /** Bytes as a body that counts until the page has taken it, or no longer wants it. */
  body(bytes: Uint8Array<ArrayBuffer>) {
    let held = true;
    this.ready += bytes.length;
    const done = () => {
      if (!held) return;
      held = false;
      this.ready -= bytes.length;
      this.next();
    };
    let sent = 0;
    return new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          if (sent < bytes.length) controller.enqueue(bytes.subarray(sent, (sent += pieceLength)));
          else {
            controller.close();
            done();
          }
        },
        cancel: done,
      },
      { highWaterMark: 0 },
    );
  }
}

/** A page on show in a window's preview frame, and where its relative addresses resolve. */
interface Preview {
  owner: number;
  slot: string;
  token: string;
  proof: string;
  scopeId: string;
  path: string;
  text: string;
  revision: number;
  libraries: PageLibraries;
  /** The reading of its files for libraries: once for each drawing, before its scripts run. */
  scanned?: Promise<void>;
  /** The page's own files as last scanned, for what is written in them. */
  files: Map<string, string>;
  /** What the vault's files held when the page on show was served them; '' for one not there. */
  loaded: Map<string, string>;
  /** What was made of a file for the page, by its address, and of which bytes. */
  made: Map<string, { of: unknown; bytes: Uint8Array<ArrayBuffer> }>;
  /** How many requests it made in the second that runs. */
  asked: number;
  /** Ended for asking without rest: it is answered nothing more. */
  ended: boolean;
}

/** Reads a file of a vault for the window that owns a preview, wherever that vault is. */
export type PreviewRead = (owner: number, scopeId: string, path: string) => Promise<Uint8Array>;

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xhtml': 'application/xhtml+xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm',
};
export const previewContentType = (file: string) =>
  types[path.posix.extname(file).toLowerCase()] ?? 'application/octet-stream';

/**
 * What a preview may do: run its own scripts and styles, load files of its vault through
 * its own address and libraries through irori's copies of them, and nothing over the
 * network. The frame's sandbox gives it an opaque origin, so it reaches neither the window
 * nor irori's bridge.
 */
export function previewPolicy(token: string) {
  const own = `${previewScheme}://${token}`;
  const libraries = libraryHosts.map((host) => libraryOrigin(host, token)).join(' ');
  return [
    "default-src 'none'",
    `script-src ${own} ${libraries} 'unsafe-inline' 'unsafe-eval' data: blob:`,
    `style-src ${own} ${libraries} 'unsafe-inline' data:`,
    `img-src ${own} data: blob:`,
    `media-src ${own} data: blob:`,
    `font-src ${own} ${libraries} data:`,
    `connect-src ${own} data: blob:`,
    `frame-src ${own}`,
    'worker-src blob:',
    `base-uri ${own}`,
    "form-action 'none'",
    // Refuses `javascript:` addresses; the preload's default policy passes everything else.
    "require-trusted-types-for 'script'",
  ].join('; ');
}

/**
 * Sent with each drawn page, first: what the frame tells the window about it. A press on a
 * web link or on a file of the vault that is not a page, that it was pressed, Escape, the
 * page's height, title and scroll position; that it still runs; and the position to go back
 * to when the page is drawn again. The frame never leaves its own pages: what a message asks
 * the window decides.
 *
 * What a press asks carries the preview's proof, which only this script holds: it takes
 * itself out of the document before any script of the page runs, and speaks only for a
 * press the browser says was the person's.
 */
const pageScript = (proof: string) => `<script>(function(){'use strict';
document.currentScript.remove();
var up=top,proof='${proof}',own=location.host,post=function(m){up.postMessage(m,'*')};
// What a press asks is asked for the person only. Their act is an event the browser made and
// calls theirs, read by what no script of the page can replace or call: these are taken before
// any of them runs, and this script is strict, so none finds its way to a listener here.
var now=performance.now.bind(performance),wall=Date.now,call=Function.prototype.bind.bind(Function.prototype.call);
var read=function(of,name){return call(Object.getOwnPropertyDescriptor(of.prototype,name).get)};
var stamp=read(Event,'timeStamp'),target=read(Event,'target'),prevented=read(Event,'defaultPrevented'),key=read(KeyboardEvent,'key'),composing=read(KeyboardEvent,'isComposing');
var closest=call(Element.prototype.closest),attribute=call(Element.prototype.getAttribute);
// The field the person was writing in when another page took the keyboard: the browser forgets it,
// and when irori gives the keyboard back it says so, to write on where they were.
var field,out=0,into=call(HTMLElement.prototype.focus),write=call(Document.prototype.execCommand);
addEventListener('focusout',function(e){if(e.isTrusted===true)try{field=target(e);out=now()}catch(_){}},true);
addEventListener('blur',function(e){if(e.isTrusted===true&&now()-out>50)field=null});
addEventListener('focusin',function(e){if(e.isTrusted===true)field=null},true);
// How long ago the person did it, by a clock the page cannot set; nothing for what they did not do.
// The window is told when, by the clock it shares: a page that keeps the word waiting makes it no newer.
var ago=function(e){var at;try{at=stamp(e)}catch(_){return}if(e.isTrusted!==true)return;var d=now()-at;return d>0?d:0};
var tell=function(what){return function(e){var d=ago(e);if(d!==undefined)post({irori:what,proof:proof,at:wall()-d})}};
addEventListener('pointerdown',tell('preview-press'),true);
// Tab is told of when it took the person out of the page, which is known once it is done.
var after=setTimeout,here=call(Document.prototype.hasFocus);
addEventListener('keydown',function(e){var d=ago(e);if(d===undefined||key(e)!=='Tab')return;var at=wall()-d;
after(function(){if(!here(document))post({irori:'preview-tab',proof:proof,at:at})})},true);
// A copy button written for the web as it is now copies as one written the old way does: after
// the person's press, by the browser's own copy. Reading the clipboard stays refused.
try{var clip=navigator.clipboard;if(clip)Object.defineProperty(clip,'writeText',{configurable:true,writable:true,value:function(text){return new Promise(function(done,fail){
var a=document.createElement('textarea'),was=document.activeElement,s=getSelection(),kept=[],from,to;for(var i=0;s&&i<s.rangeCount;i++)kept.push(s.getRangeAt(i));
try{from=was.selectionStart;to=was.selectionEnd}catch(_){}
a.value=String(text);a.readOnly=true;a.style.cssText='position:fixed;left:0;top:0;width:1px;height:1px;padding:0;border:0;opacity:0';
var home;try{home=was&&was.closest&&was.closest('dialog[open]')}catch(_){}
(home||document.body||document.documentElement).appendChild(a);a.focus({preventScroll:true});a.select();var ok=false;try{ok=document.execCommand('copy')}catch(_){}
a.remove();try{if(was&&was.focus)was.focus({preventScroll:true});if(typeof from==='number')was.setSelectionRange(from,to);else if(s&&kept.length){s.removeAllRanges();kept.forEach(function(r){s.addRange(r)})}}catch(_){}
ok?done():fail(new DOMException('Write permission denied.','NotAllowedError'))})}})}catch(_){}
// A page here has no place of its own to keep things. One that asks for storage is given one that
// lasts while the page is shown, so it runs; what it kept is gone when it is drawn again.
['localStorage','sessionStorage'].forEach(function(name){try{window[name];return}catch(_){}
var m=new Map,keys=function(){return Array.from(m.keys())},api={getItem:function(k){k=String(k);return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(String(k),String(v))},removeItem:function(k){m.delete(String(k))},clear:function(){m.clear()},key:function(i){var all=keys();return i<all.length?all[i]:null}};
try{Object.defineProperty(window,name,{configurable:true,value:new Proxy(api,{
get:function(t,k){return k==='length'?m.size:k in t?t[k]:typeof k==='string'&&m.has(k)?m.get(k):undefined},
set:function(t,k,v){m.set(String(k),String(v));return true},deleteProperty:function(t,k){m.delete(String(k));return true},
has:function(t,k){return k in t||m.has(k)},ownKeys:keys,
getOwnPropertyDescriptor:function(t,k){return m.has(k)?{value:m.get(k),writable:true,enumerable:true,configurable:true}:undefined}})})}catch(_){}});
// A page inside the page tells of its presses and of Tab, and nothing else.
if(parent!==top)return;
// irori's own scrollbars, in a layer: what the page says of its scrollbars outside a layer of
// its own wins. Behind the frame's own is nothing of the page, so its track takes the page's colour.
var bars=new CSSStyleSheet;bars.replaceSync('@layer{::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}body::-webkit-scrollbar-track{background-color:inherit}::-webkit-scrollbar-thumb{border:3px solid transparent;border-radius:8px;background:rgb(128 128 128/.75) padding-box}}');
document.adoptedStyleSheets=[bars];
addEventListener('click',function(e){
if(ago(e)===undefined||prevented(e))return;
var l;try{l=closest(target(e),'a[href],area[href]')}catch(_){return}if(!l)return;
var h=attribute(l,'href')||'';if(h.charAt(0)==='#')return;
var u;try{u=new URL(h,document.baseURI)}catch(_){return}
var mine=u.protocol==='irori-preview:';
var library=mine&&u.host.slice(-own.length-1)==='.'+own;
if(library)h='https://'+u.host.slice(0,-own.length-1)+u.pathname+u.search+u.hash;
if(library||u.protocol==='http:'||u.protocol==='https:'){e.preventDefault();post({irori:'preview-link',href:h,proof:proof});return}
if(mine&&u.host===own&&u.pathname!==location.pathname){e.preventDefault();post({irori:'preview-open',path:u.pathname,proof:proof})}
});
addEventListener('keydown',function(e){if(ago(e)!==undefined&&key(e)==='Escape'&&!composing(e)&&!prevented(e))post({irori:'preview-key',key:'Escape'})});
var sent,timer,quirks=document.compatMode==='BackCompat';
// Without a doctype the root and body fill the frame whatever they hold: what the body holds is measured.
var size=function(){
var h=document.documentElement.getBoundingClientRect().height,b=document.body;
if(quirks&&b){var bottom=0,r=document.createRange(),s=getComputedStyle(b);
for(var n=b.firstChild;n;n=n.nextSibling){
if(n.nodeType===1){var c=getComputedStyle(n);if(c.position!=='fixed'&&n.getClientRects().length)bottom=Math.max(bottom,n.getBoundingClientRect().bottom+parseFloat(c.marginBottom))}
else if(n.nodeType===3&&n.data.trim()){r.selectNodeContents(n);bottom=Math.max(bottom,r.getBoundingClientRect().bottom)}}
h=bottom+scrollY+parseFloat(s.paddingBottom)+parseFloat(s.borderBottomWidth)+parseFloat(s.marginBottom)}
h=Math.ceil(h);if(h!==sent){sent=h;post({irori:'preview-size',height:h})}};
var sizes=new ResizeObserver(size);sizes.observe(document.documentElement);
if(quirks){
// The root keeps the frame's height there, so a change of what the body holds is followed itself.
var later=function(){if(!timer)timer=setTimeout(function(){timer=0;var b=document.body;if(b)for(var i=0;i<b.children.length;i++)sizes.observe(b.children[i]);size()},50)};
new MutationObserver(later).observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});
addEventListener('DOMContentLoaded',later);addEventListener('load',later,true)}
addEventListener('DOMContentLoaded',function(){post({irori:'preview-title',title:document.title})});
// A page with nothing in its body says so, until its script puts something there.
addEventListener('load',function(){var b=document.body;if(!b)return;
var none='rgba(0, 0, 0, 0)',root=getComputedStyle(document.documentElement).backgroundColor;
if(root!==none&&getComputedStyle(b).backgroundColor===none)bars.insertRule('@layer{body::-webkit-scrollbar-track{background-color:'+root+'}}',1);
// Something that takes room: an element a script is still to fill takes none.
var all=document.createRange(),drawn=function(){all.selectNodeContents(b);var r=all.getBoundingClientRect();return r.width>0&&r.height>0||getComputedStyle(b,'::before').content!=='none'||getComputedStyle(b,'::after').content!=='none'||getComputedStyle(b).backgroundImage!=='none'};
if(drawn())return;post({irori:'preview-empty',empty:true});
var soon=0,watch=new MutationObserver(function(){if(!soon)soon=setTimeout(function(){soon=0;if(drawn()){watch.disconnect();post({irori:'preview-empty',empty:false})}},200)});
watch.observe(b,{childList:true,subtree:true,characterData:true,attributes:true})});
addEventListener('scroll',function(){post({irori:'preview-scrolled',x:scrollX,y:scrollY})},{passive:true});
var moved=false;['wheel','pointerdown','keydown'].forEach(function(t){addEventListener(t,function(){moved=true},{passive:true})});
addEventListener('message',function(e){var d=e.data;if(e.source!==up||!d)return;
if(d.irori==='preview-ping')return post({irori:'preview-pong',id:d.id});
if(d.irori==='preview-field'){try{if(field)into(field,{preventScroll:true});if(typeof d.text==='string'&&d.text)write(document,'insertText',false,d.text)}catch(_){}return}
if(d.irori!=='preview-scroll')return;
var tries=0;(function go(){if(moved)return;scrollTo({left:d.x,top:d.y,behavior:'instant'});if(Math.abs(scrollY-d.y)>1&&tries++<20)setTimeout(go,100)})()});
})()</script>`;

/**
 * Where a page's doctype ends, after the comments and space that may stand before it; 0 without
 * one. Only comments that end as they begin: a looser reading could take a script for part of one.
 */
function doctypeEnd(html: string) {
  const space = /\s*/y;
  const end = /--!?>/g;
  for (let at = 0; ;) {
    space.lastIndex = at;
    space.exec(html);
    at = space.lastIndex;
    // What XML begins with is a comment to HTML, up to the first `>`.
    if (html.startsWith('<?', at)) {
      at = html.indexOf('>', at) + 1;
      if (!at) return 0;
      continue;
    }
    if (!html.startsWith('<!--', at)) {
      const doctype = /<!doctype\b[^>]*>/iy;
      doctype.lastIndex = at;
      return doctype.exec(html) ? doctype.lastIndex : 0;
    }
    // `<!-->` and `<!--->` are whole comments to HTML.
    const short = /^-?>/.exec(html.slice(at + 4, at + 6));
    if (short) {
      at += 4 + short[0].length;
      continue;
    }
    end.lastIndex = at + 4;
    if (end.exec(html)?.[0] !== '-->') return 0;
    at = end.lastIndex;
  }
}

/**
 * Puts irori's script before everything a page can run, keeping its document mode: the
 * parser gives a script after the doctype to the head.
 */
export function withPageScript(html: string, proof: string) {
  const end = doctypeEnd(html);
  return html.slice(0, end) + pageScript(proof) + html.slice(end);
}

/** How long an address may be, and how many letters are compared, to find it in a page's files. */
const writtenLength = 2048;
const comparedLimit = 64 * 1024 * 1024;

/**
 * Whether an address stands in one of the files as written there, whole. Where looking for it
 * takes too long it does not: the person is then shown it before it opens.
 */
function writtenWhole(texts: Iterable<string>, address: string) {
  if (address.length > writtenLength) return false;
  const values = [...new Set([address, address.replaceAll('&', '&amp;')])];
  let compared = 0;
  for (const text of texts) {
    const start = /(?<![^\s"'`(=>\[])https?:/gi;
    for (let found = start.exec(text); found; found = start.exec(text))
      for (const value of values) {
        compared += value.length;
        if (compared > comparedLimit) return false;
        if (
          text.startsWith(value, found.index) &&
          /^(?:[\s"'`)<\]]|)$/.test(text.charAt(found.index + value.length))
        )
          return true;
      }
  }
  return false;
}

/** The vault path a preview address names, or undefined when it names none. */
export function previewPath(pathname: string) {
  const parts = pathname.split('/').slice(1);
  let decoded: string[];
  try {
    decoded = parts.map((part) => decodeURIComponent(part));
  } catch {
    return undefined;
  }
  if (
    !decoded.length ||
    decoded.some(
      (part) => !part || part === '.' || part === '..' || /[\\\0]/.test(part) || part.includes('/'),
    )
  )
    return undefined;
  return decoded.join('/');
}

/**
 * Whether a page may have a file of its vault: not a hidden one, nor one in a hidden folder
 * the page does not stand in itself, and never Git's own, whose settings may hold a token.
 */
export function admitted(page: string, file: string) {
  const folders = page.split('/').slice(0, -1);
  let shared = true;
  return file.split('/').every((part, at) => {
    shared &&= part === folders[at];
    if (/^(\.git|git~\d+)$/i.test(part)) return false;
    // A short name of Windows' may stand for a hidden one.
    if (process.platform === 'win32' && /~\d/.test(part)) return false;
    return shared || !part.startsWith('.');
  });
}

const digest = (bytes: Uint8Array) => createHash('sha1').update(bytes).digest('base64');

export const encodePath = (file: string) => file.split('/').map(encodeURIComponent).join('/');

export const kindOf = (file: string) =>
  htmlPreviewPattern.test(file)
    ? 'html'
    : /\.m?js$/i.test(file)
      ? 'script'
      : /\.css$/i.test(file)
        ? 'style'
        : undefined;

/**
 * The page previews of every window (ADR 098, 105). Each preview has an address of its own,
 * `irori-preview://<token>/<path in the vault>`, under which the page's text — the editor's,
 * saved or not — and the vault's other files are served to its frame; the libraries the
 * page names are served beside it, under the library's host.
 */
export class HtmlPreviews {
  private bySlot = new Map<string, Preview>();
  private byToken = new Map<string, Preview>();
  /** One for every page: six cards take no more of irori than one. */
  private turns = new Turns();
  private asking = { since: 0, pages: new Set<Preview>() };
  constructor(
    private libraries: LibraryStore,
    /** Ends the page drawn under a token. */
    private end: (token: string) => void = () => {},
  ) {}

  /** Whether a window draws a page now. */
  get any() {
    return this.byToken.size > 0;
  }

  /**
   * The address a page is drawn at. It stays the same while the page's words and the files
   * it loaded do, so that asking again after a change elsewhere draws nothing anew.
   */
  async show(
    owner: number,
    scopeId: string,
    file: string,
    text: string,
    slot: string,
    read: PreviewRead,
  ) {
    if (!htmlPreviewPattern.test(file) || !previewPath(`/${file}`))
      throw Error('Only a web page in a vault can be previewed');
    const key = `${owner}\0${slot}`;
    let preview = this.bySlot.get(key);
    if (preview && preview.scopeId !== scopeId) {
      this.byToken.delete(preview.token);
      preview = undefined;
    }
    if (!preview) {
      preview = {
        owner,
        slot,
        token: randomBytes(16).toString('hex'),
        proof: randomBytes(16).toString('hex'),
        scopeId,
        path: file,
        text,
        revision: 0,
        libraries: new PageLibraries(this.libraries),
        files: new Map(),
        loaded: new Map(),
        made: new Map(),
        asked: 0,
        ended: false,
      };
      this.bySlot.set(key, preview);
      this.byToken.set(preview.token, preview);
    } else {
      if (preview.path === file && preview.text === text) {
        const { revision } = preview;
        if ((await this.unchanged(preview, read)) || preview.revision !== revision)
          return drawn(preview);
      } else {
        // Other words may be right where those were not. A file a script chose brings no
        // new request by changing.
        void preview.libraries.retry();
        preview.ended = false;
      }
    }
    Object.assign(preview, { path: file, text, revision: preview.revision + 1 });
    preview.scanned = undefined;
    preview.files.clear();
    preview.loaded.clear();
    preview.made.clear();
    return drawn(preview);
  }

  private async unchanged(preview: Preview, read: PreviewRead) {
    for (const [file, held] of preview.loaded) {
      const now = await read(preview.owner, preview.scopeId, file).then(digest, () => '');
      if (now !== held) return false;
    }
    return true;
  }

  /** A vault file read for a page, remembered so that a change to it can be seen. */
  private async load(preview: Preview, file: string, read: PreviewRead) {
    const bytes = await read(preview.owner, preview.scopeId, file).catch(() => undefined);
    if (
      !preview.loaded.has(file) &&
      preview.loaded.size < watchedFiles &&
      !(bytes && bytes.length > watchedLength)
    )
      preview.loaded.set(file, bytes ? digest(bytes) : '');
    return bytes;
  }

  /** What `make` makes of a file for the page, made once however often the page asks. */
  private made(preview: Preview, name: string, of: unknown, make: () => Uint8Array | string) {
    const held = preview.made.get(name);
    if (held && held.of === of) return held.bytes;
    const made = make();
    const bytes = (
      typeof made === 'string' ? new TextEncoder().encode(made) : made
    ) as Uint8Array<ArrayBuffer>;
    let size = bytes.length;
    for (const other of preview.made.values()) size += other.bytes.length;
    if (size <= madeLimit) preview.made.set(name, { of, bytes });
    return bytes;
  }

  /** Whether a web address stands in the files of a page on show, rather than being its script's. */
  wrote(owner: number, slot: string, address: string) {
    const preview = this.bySlot.get(`${owner}\0${slot}`);
    return !!preview && writtenWhole([preview.text, ...preview.files.values()], address);
  }

  close(owner: number, slot: string) {
    const key = `${owner}\0${slot}`;
    const preview = this.bySlot.get(key);
    if (!preview) return;
    this.bySlot.delete(key);
    this.byToken.delete(preview.token);
  }

  /** Forgets every preview of a window that closed or loaded again. */
  forget(owner: number) {
    for (const [key, preview] of this.bySlot)
      if (preview.owner === owner) {
        this.bySlot.delete(key);
        this.byToken.delete(preview.token);
      }
  }

  /**
   * Reads a page and the files of the vault it loads, and asks for the libraries they name.
   * What is read and asked follows from the files' words alone, before any script runs; what
   * a script loads afterwards asks for nothing more.
   */
  private async scan(preview: Preview, read: PreviewRead) {
    const { path: page, text, revision } = preview;
    const queue: [string, string][] = [[page, text]];
    const seen = new Set([page]);
    const scripts: string[] = [];
    const addresses: string[] = [];
    let total = 0;
    for (let index = 0; index < queue.length; index++) {
      const [at, source] = queue[index];
      const kind = kindOf(at)!;
      preview.files.set(at, source);
      addresses.push(...rewritten(source, preview.token, kind === 'html').addresses);
      if (kind !== 'style') scripts.push(source);
      for (const value of localReferences(source, kind)) {
        if (seen.size > scannedFiles || total > scannedTotal) break;
        let next: string | undefined;
        try {
          const url = new URL(value, `${previewScheme}://vault/${encodePath(at)}`);
          if (url.host === 'vault') next = previewPath(url.pathname);
        } catch {
          continue;
        }
        if (!next || seen.has(next) || !kindOf(next) || !admitted(page, next)) continue;
        seen.add(next);
        const bytes = await this.load(preview, next, read);
        // Drawn anew meanwhile, from words that may be others.
        if (preview.revision !== revision) return;
        if (!bytes || bytes.length > scannedLength) continue;
        total += bytes.length;
        queue.push([next, new TextDecoder().decode(bytes)]);
      }
    }
    preview.libraries.add([...addresses, ...mappedImports(text, scripts)]);
  }

  /** `navigation`: a frame is loading the address, rather than a page's script reading it. */
  async respond(address: string, read: PreviewRead, navigation = false): Promise<Response> {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return new Response('Not found', { status: 404 });
    }
    if (url.protocol !== `${previewScheme}:`) return new Response('Not found', { status: 404 });
    const library = libraryAddress(url);
    const preview = this.byToken.get(library?.token ?? url.hostname);
    const file = previewPath(url.pathname);
    if (!preview || preview.ended || (!library && !file))
      return new Response('Not found', { status: 404 });
    if (!this.count(preview)) return new Response('Not found', { status: 404 });
    // What comes from the network keeps no turn while it is on its way.
    const found = library && (await preview.libraries.serve(library.address));
    const answer = await this.turns.run(async () =>
      library
        ? this.library(preview, library.address, found)
        : this.answer(preview, file!, read, navigation),
    );
    return answer ?? new Response('Too many requests', { status: 503 });
  }

  /** Counts a request; past what all pages may ask in a second, the one that asked most ends. */
  private count(preview: Preview) {
    const now = Date.now();
    const { asking } = this;
    if (now - asking.since > 1000) {
      for (const page of asking.pages) page.asked = 0;
      asking.since = now;
      asking.pages.clear();
    }
    asking.pages.add(preview);
    preview.asked++;
    let total = 0;
    for (const page of asking.pages) total += page.asked;
    if (total <= askedLimit) return true;
    const most = [...asking.pages].sort((a, b) => b.asked - a.asked)[0];
    most.asked = 0;
    asking.pages.delete(most);
    most.ended = true;
    this.end(most.token);
    return most !== preview;
  }

  private library(preview: Preview, address: string, found: Library | undefined) {
    const headers = headersFor(preview);
    if (!found) return new Response('Not found', { status: 404, headers });
    if (found.address !== address) {
      // The frame goes on to where the library is, so that its own imports resolve from there.
      const to = new URL(found.address);
      return new Response(null, {
        status: 302,
        headers: {
          ...headers,
          Location: `${libraryOrigin(to.hostname, preview.token)}${to.pathname}${to.search}`,
        },
      });
    }
    const bytes = this.made(preview, address, found.bytes, () =>
      rewrittenBytes(found.bytes, found.type, preview.token),
    );
    return new Response(this.turns.body(bytes), {
      headers: { ...headers, 'Content-Type': found.type },
    });
  }

  private async answer(preview: Preview, file: string, read: PreviewRead, navigation: boolean) {
    const headers = headersFor(preview);
    const missing = () => new Response('Not found', { status: 404, headers });
    const type = previewContentType(file);
    const kind = kindOf(file);
    if (!admitted(preview.path, file)) return missing();
    try {
      // Whatever is asked first, the libraries are asked for before it is answered.
      await (preview.scanned ??= this.scan(preview, read));
      // The page itself is the one given, which may be the editor's and unsaved.
      const loaded = file === preview.path ? undefined : await this.load(preview, file, read);
      if (file !== preview.path && !loaded) return missing();
      const answered = (bytes: Uint8Array<ArrayBuffer>, more = headers) =>
        new Response(this.turns.body(bytes), { headers: { ...more, 'Content-Type': type } });
      const own = loaded as Uint8Array<ArrayBuffer>;
      // So long a script, style sheet or page read as a file goes as written: none of it was
      // read for libraries, and reading it at each request would hold everything else up.
      const whole = kind !== 'html' || !navigation;
      if (
        (kind !== 'html' && kind !== 'script' && kind !== 'style') ||
        (whole && loaded && loaded.length > scannedLength)
      )
        return answered(own);
      const of = loaded ? digest(loaded) : preview.revision;
      if (kind !== 'html')
        return answered(
          this.made(preview, file, of, () => rewrittenBytes(own, type, preview.token)),
        );
      // XML takes no script of irori's: its links stay where they are.
      const drawing = navigation && !/xhtml/.test(type);
      const page = this.made(preview, drawing ? `${file}\0drawn` : file, of, () => {
        const text = loaded ? new TextDecoder().decode(loaded) : preview.text;
        const page = rewritten(text, preview.token, true).text;
        return drawing ? withPageScript(page, preview.proof) : page;
      });
      if (!drawing) return answered(page);
      // The drawn page holds the proof: no script, not even its own, may read it as a file.
      const { 'Access-Control-Allow-Origin': _, ...closed } = headers;
      return answered(page, closed as typeof headers);
    } catch {
      return missing();
    }
  }
}

const headersFor = (preview: Preview) => ({
  'Content-Security-Policy': previewPolicy(preview.token),
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  // The frame's origin is opaque: a module or a `fetch` of its own files asks for this.
  'Access-Control-Allow-Origin': '*',
});

const drawn = (preview: Preview) => ({
  address: `${previewScheme}://${preview.token}/${encodePath(preview.path)}?r=${preview.revision}`,
  proof: preview.proof,
});

/** A script's or a style sheet's bytes with their library addresses pointing at irori's copies. */
function rewrittenBytes(bytes: Uint8Array, type: string, token: string) {
  if (!/script|^text\/css/i.test(type)) return bytes as Uint8Array<ArrayBuffer>;
  const text = new TextDecoder().decode(bytes);
  const next = rewritten(text, token, false);
  // Unchanged bytes go as they came: a page may check them against a digest.
  return next.text === text ? (bytes as Uint8Array<ArrayBuffer>) : next.text;
}
