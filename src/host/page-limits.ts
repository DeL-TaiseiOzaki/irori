import { app, webContents } from 'electron';
import { previewScheme } from '../domain/viewers';

/** What one drawn page may hold, in the KiB Electron counts in. */
const memoryLimit = 2 * 1024 * 1024;
const every = 2000;
/**
 * How many processors a page may keep busy, and all pages together; and in how many of the
 * last looks, which need not follow one another: a page that rests now and then is no lighter.
 * The window ends one that keeps its own thread; it cannot ask one written as XML, whose
 * thread is watched here.
 */
const busyLimit = 1.5;
const busyXml = 0.9;
const busyTogether = 3;
const busyLooks = 6;
const lastLooks = 15;
/** A page whose process is not seen in this many looks ended by itself. */
const goneLooks = 2;

interface Drawn {
  tokens: Set<string>;
  /** Whether a page written as XML is in it: the strictest limit of what it holds counts. */
  xml: boolean;
}

/** The process of each page on show, which it shares with nothing of irori's. */
function pageProcesses() {
  const pages = new Map<number, Drawn>();
  for (const contents of webContents.getAllWebContents()) {
    if (contents.isDestroyed()) continue;
    for (const frame of contents.mainFrame.framesInSubtree)
      try {
        if (
          frame.isDestroyed() ||
          !frame.url.startsWith(`${previewScheme}://`) ||
          frame.osProcessId === contents.mainFrame.osProcessId
        )
          continue;
        const url = new URL(frame.url);
        const drawn = pages.get(frame.osProcessId) ?? { tokens: new Set(), xml: false };
        drawn.tokens.add(url.hostname);
        drawn.xml ||= /\.xhtml$/i.test(url.pathname);
        pages.set(frame.osProcessId, drawn);
      } catch {
        // One whose process has ended is still listed, and throws when it is asked anything:
        // the others are looked at all the same.
      }
  }
  return pages;
}

let ended: (token: string) => void = () => {};
/** The pages seen drawn, and in how many looks since they were not. */
const seen = new Map<string, number>();

function end(pid: number, drawn: Drawn) {
  try {
    process.kill(pid);
  } catch {
    // It ended by itself meanwhile.
  }
  for (const token of drawn.tokens) {
    seen.delete(token);
    ended(token);
  }
}

/**
 * A page's document was given out to be drawn. Its process is looked for from here on: one
 * that ends before a look saw it is told of as the others are.
 */
export function pageDrawn(token: string) {
  if (!seen.has(token)) seen.set(token, 0);
}

/** Ends the page drawn under `token`. */
export function endPage(token: string) {
  for (const [pid, drawn] of pageProcesses()) if (drawn.tokens.has(token)) end(pid, drawn);
}

const ones = (bits: number) => {
  let count = 0;
  for (; bits; bits &= bits - 1) count++;
  return count;
};

/**
 * Ends the process of a drawn page that outgrows the limits: a page is drawn unasked, and one
 * that never stops growing or working would take the computer from the person. `told` hears
 * of each page that ended, here or by itself, so that its window offers to show it again.
 * Looks only while `drawing` says there are pages.
 */
export function watchPages(drawing: () => boolean, told: (token: string) => void) {
  ended = told;
  let work = new Map<number, { spent: number; looks: number }>();
  let together = 0;
  let last = performance.now();
  const look = () => {
    const seconds = (performance.now() - last) / 1000;
    last = performance.now();
    const pages = drawing() ? pageProcesses() : undefined;
    const next: typeof work = new Map();
    const live = new Set<string>();
    let most: { pid: number; drawn: Drawn; used: number } | undefined;
    let used = 0;
    if (pages?.size)
      for (const { pid, memory, cpu } of app.getAppMetrics()) {
        const drawn = pages.get(pid);
        if (!drawn) continue;
        for (const token of drawn.tokens) live.add(token);
        const spent = cpu.cumulativeCPUUsage ?? 0;
        const before = work.get(pid);
        const took = before ? (spent - before.spent) / seconds : 0;
        const busy = took > (drawn.xml ? busyXml : busyLimit);
        const looks = (((before?.looks ?? 0) << 1) | Number(busy)) & ((1 << lastLooks) - 1);
        if (memory.workingSetSize > memoryLimit || ones(looks) >= busyLooks) {
          end(pid, drawn);
          continue;
        }
        next.set(pid, { spent, looks });
        used += took;
        if (!most || took > most.used) most = { pid, drawn, used: took };
      }
    work = next;
    // Each within its own limit, and still too much of the computer: the busiest goes.
    together = ((together << 1) | Number(used > busyTogether)) & ((1 << lastLooks) - 1);
    if (most && ones(together) >= busyLooks) {
      end(most.pid, most.drawn);
      work.delete(most.pid);
      together = 0;
    }
    for (const token of live) seen.set(token, 0);
    for (const [token, missed] of seen) {
      if (live.has(token)) continue;
      if (missed + 1 < goneLooks) seen.set(token, missed + 1);
      else {
        seen.delete(token);
        told(token);
      }
    }
  };
  setInterval(() => {
    try {
      look();
    } catch {
      // A frame or a process that ends during the look: the next one sees what is left.
    }
  }, every).unref();
}
