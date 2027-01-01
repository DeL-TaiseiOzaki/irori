// Loaded into Electron's main process before irori (`electron -r`) by the smokes that use
// window-requests.ts, which says what the fields are for. Every request the smoke does not
// hold, refuse or answer itself reaches irori's own handler at once.
const { ipcMain } = require('electron');

const requests = { hold: undefined, waiting: [], refusals: {}, answers: {}, asked: [], read: {} };
globalThis.windowRequests = requests;
const target = (args) =>
  args.map((arg) => (typeof arg === 'string' ? arg : (arg?.path ?? ''))).join('\n');
const wait = (method, args, once) => {
  const { hold } = requests;
  if (hold?.method !== method || hold.once !== once || !target(args).includes(hold.path)) return;
  return new Promise((goOn) => requests.waiting.push(goOn));
};
const refuse = (method, args) => {
  const refusal = requests.refusals[method];
  if (!refusal || !target(args).includes(refusal.path)) return;
  if (refusal.next) delete requests.refusals[method];
  return { ok: false, error: refusal.error };
};
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) =>
  handle(
    channel,
    channel === 'irori'
      ? async (event, method, ...args) => {
          requests.asked.push(method);
          const answer =
            (await wait(method, args, 'asked')) ??
            refuse(method, args) ??
            requests.answers[method] ??
            (await listener(event, method, ...args));
          await wait(method, args, 'done');
          if (method === 'read')
            (requests.read[args[1]] ??= []).push(answer.ok ? answer.value.text : answer.error);
          return answer;
        }
      : listener,
  );
