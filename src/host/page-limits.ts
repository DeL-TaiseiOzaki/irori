import { app, webContents } from 'electron';
import { previewScheme } from '../domain/viewers';

/** What one drawn page may hold, in the KiB Electron counts in. */
const memoryLimit = 2 * 1024 * 1024;
const every = 2000;
/**
 * How many processors a page may keep busy, and for how many looks. The window ends one that
 * keeps its own thread; it cannot ask one written as XML, whose thread is watched here.
 */
const busyLimit = 1.5;
const busyXml = 0.9;
const busyLooks = 6;

/** The process of each page on show, which it shares with nothing of irori's. */
function pageProcesses() {
  const pages = new Map<number, URL>();
  for (const contents of webContents.getAllWebContents()) {
    if (contents.isDestroyed()) continue;
    for (const frame of contents.mainFrame.framesInSubtree)
      // One whose process has ended is still listed, and throws when it is asked anything.
      if (
        !frame.isDestroyed() &&
        frame.url.startsWith(`${previewScheme}://`) &&
        frame.osProcessId !== contents.mainFrame.osProcessId
      )
        pages.set(frame.osProcessId, new URL(frame.url));
  }
  return pages;
}
function end(pid: number) {
  try {
    process.kill(pid);
  } catch {
    // It ended by itself meanwhile.
  }
}

/** Ends the page drawn under `token`. */
export function endPage(token: string) {
  for (const [pid, { hostname }] of pageProcesses()) if (hostname === token) end(pid);
}

/**
 * Ends the process of a drawn page that outgrows the limits: a page is drawn unasked, and one
 * that never stops growing or working would take the computer from the person. The window,
 * which hears nothing from the page then, offers to show it again. Looks only while `drawing`
 * says there are pages.
 */
export function watchPages(drawing: () => boolean) {
  let work = new Map<number, { spent: number; looks: number }>();
  let last = performance.now();
  setInterval(() => {
    const seconds = (performance.now() - last) / 1000;
    last = performance.now();
    const pages = drawing() ? pageProcesses() : undefined;
    const next: typeof work = new Map();
    if (pages?.size)
      for (const { pid, memory, cpu } of app.getAppMetrics()) {
        const page = pages.get(pid);
        if (!page) continue;
        const spent = cpu.cumulativeCPUUsage ?? 0;
        const before = work.get(pid);
        const limit = /\.xhtml$/i.test(page.pathname) ? busyXml : busyLimit;
        const busy = !!before && spent - before.spent > limit * seconds;
        const looks = busy ? before.looks + 1 : 0;
        next.set(pid, { spent, looks });
        if (memory.workingSetSize > memoryLimit || looks >= busyLooks) end(pid);
      }
    work = next;
  }, every).unref();
}
