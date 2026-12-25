import { app, webContents } from 'electron';
import { previewScheme } from '../domain/viewers';

/** What one drawn page may hold, in the KiB Electron counts in. */
const limit = 2 * 1024 * 1024;
const every = 2000;

/**
 * Ends the process of a drawn page that outgrows the limit: a page is drawn unasked, and one
 * that never stops growing would take the computer's memory. The window, which hears nothing
 * from the page then, offers to show it again. Looks only while `drawing` says there are pages.
 */
export function watchPageMemory(drawing: () => boolean) {
  setInterval(() => {
    if (!drawing()) return;
    const pages = new Set<number>();
    for (const contents of webContents.getAllWebContents())
      for (const frame of contents.mainFrame.framesInSubtree)
        if (
          frame.url.startsWith(`${previewScheme}://`) &&
          frame.osProcessId !== contents.mainFrame.osProcessId
        )
          pages.add(frame.osProcessId);
    if (!pages.size) return;
    for (const { pid, memory } of app.getAppMetrics())
      if (pages.has(pid) && memory.workingSetSize > limit) process.kill(pid);
  }, every).unref();
}
