// Kept apart from agent-log so the phone's page (ADR 092) can use it without zod.

type Input = Record<string, unknown>;
const isInput = (value: unknown): value is Input =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * JSON that a view may have been given cut short, since a view gets the first part of
 * a step's details: the whole value, or what came of an object, closed at the cut. A
 * string cut short keeps what came of it, and a key cut short is left out.
 */
export function cutJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    if (!json.trimStart().startsWith('{')) return undefined;
  }
  const open: string[] = [];
  const closers = () =>
    open
      .map((bracket) => (bracket === '{' ? '}' : ']'))
      .reverse()
      .join('');
  // Where the text could end with its objects and arrays closed: after a value or an opener.
  let safe = 0;
  let safeClosers = '';
  const mark = (at: number) => {
    safe = at;
    safeClosers = closers();
  };
  let inString = false;
  let isKey = false;
  let expectKey = false;
  for (let index = 0; index < json.length; index++) {
    const char = json[index];
    if (inString) {
      if (char === '\\') index++;
      else if (char === '"') {
        inString = false;
        if (!isKey) mark(index + 1);
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      isKey = expectKey && open.at(-1) === '{';
    } else if (char === '{' || char === '[') {
      open.push(char);
      expectKey = char === '{';
      mark(index + 1);
    } else if (char === '}' || char === ']') {
      open.pop();
      expectKey = false;
      mark(index + 1);
    } else if (char === ',') {
      mark(index);
      expectKey = open.at(-1) === '{';
    } else if (char === ':') expectKey = false;
  }
  const tries = [json.slice(0, safe) + safeClosers];
  if (inString && !isKey) {
    // A string value cut short: what came of it, without half an escape.
    const head = json.replace(/\\u[0-9a-fA-F]{0,3}$/, '');
    const slashes = /\\*$/.exec(head)![0].length;
    tries.unshift(head.slice(0, head.length - (slashes % 2)) + '"' + closers());
  }
  for (const attempt of tries)
    try {
      return JSON.parse(attempt);
    } catch {
      // The next way of closing it.
    }
  return undefined;
}

/** What a step or a request is about, in a few words. */
export interface Target {
  text: string;
  /** It is a file's or a folder's path. */
  path?: true;
}

const pathKeys = ['file_path', 'filePath', 'notebook_path'];
// A search is told apart by what it looks for, before the folder it looks in.
const keys = [...pathKeys, 'command', 'pattern', 'path', 'url', 'query'];

/**
 * What a tool's input is about: the file or command it names, what it looks for, the task
 * it hands on, or, of a to-do list, what is being done now.
 */
export function inputTarget(value: unknown): Target {
  if (!isInput(value)) return { text: '' };
  const input = isInput(value.input) ? value.input : value;
  for (const key of keys) {
    const text = input[key];
    if (typeof text !== 'string' || !text) continue;
    return { text, ...((key === 'path' || pathKeys.includes(key)) && { path: true }) };
  }
  const first = (list: unknown, pick: (item: Input) => boolean = () => true) =>
    Array.isArray(list) ? list.filter(isInput).find(pick) : undefined;
  const changed = first(input.changes)?.path;
  if (typeof changed === 'string') return { text: changed, path: true };
  const doing = first(input.todos, (todo) => todo.status === 'in_progress');
  for (const words of [input.description, input.prompt, doing?.activeForm, doing?.content]) {
    const line = typeof words === 'string' && words.split('\n').find((each) => each.trim());
    if (line) return { text: line.trim() };
  }
  return { text: '' };
}

/** The file, command or query a tool or a request is about, read from its JSON details. */
export const eventTarget = (details?: string) =>
  details ? inputTarget(cutJson(details)).text : '';

/**
 * What a permission is for: as `eventTarget`, and the folder a search reads, which its
 * step leaves to the opened call but the person decides on.
 */
export function askedTarget(details?: string) {
  const input = details ? cutJson(details) : undefined;
  const folder = isInput(input) && input.pattern && input.path;
  return [eventTarget(details), typeof folder === 'string' ? folder : '']
    .filter(Boolean)
    .join('\n');
}
