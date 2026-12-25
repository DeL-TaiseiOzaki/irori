import { contextBridge, ipcRenderer } from 'electron';
import { hostBridge, type HostRequests } from '../domain/host-bridge';
import type { HostAPI, HostEvent } from '../domain/types';
// Generated from the validators at build time; keep Zod out of the sandboxed preload.
declare const HOST_METHODS: (keyof HostRequests)[];
const invoke = async (method: string, ...args: unknown[]) => {
  const result = await ipcRenderer.invoke('irori', method, ...args);
  if (!result.ok) throw Error(result.error);
  return result.value;
};
const api: HostAPI = {
  ...hostBridge(HOST_METHODS, invoke),
  onEvent: (callback) => {
    const listener = (_: unknown, event: HostEvent) => callback(event);
    ipcRenderer.on('irori:event', listener);
    return () => ipcRenderer.removeListener('irori:event', listener);
  },
};
if (process.isMainFrame) contextBridge.exposeInMainWorld('irori', api);
// A frame of the window is a drawn page (ADR 105): it gets no bridge, and no WebRTC,
// whose server names would reach DNS past every policy. This runs before its scripts.
else
  contextBridge.executeInMainWorld({
    func: () => {
      const globals = globalThis as unknown as Record<string, unknown>;
      delete globals.RTCPeerConnection;
      delete globals.webkitRTCPeerConnection;
      // This does not run in the empty document a frame starts with, so no script may run in
      // one: a `javascript:` address is refused. With `require-trusted-types-for` in the
      // page's policy, it is asked here; every other use of a string passes as written.
      const types = globals.trustedTypes as {
        createPolicy: (name: string, rules: Record<string, unknown>) => void;
      };
      const same = (value: string) => value;
      types.createPolicy('default', {
        createHTML: same,
        createScriptURL: same,
        createScript: (value: string, _type: string, sink: string) =>
          sink === 'Location href' ? null : value,
      });
    },
  });
