import path from 'node:path';
import type { ElectronApplication } from '@playwright/test';
import { expect } from './smoke';

/** What window-requests.cjs keeps in the main process. */
interface Requests {
  /** The request that waits: as it is asked, or once irori has done it and before its answer. */
  hold?: { method: string; once: 'asked' | 'done'; path: string };
  /** Each lets its request go on; with an answer, one held as it was asked never reaches irori. */
  waiting: ((answer?: unknown) => void)[];
  /** The error a method is answered with, the next time only or until it is taken back. */
  refusals: Record<string, { error: string; path: string; next: boolean }>;
  /** Answers given in irori's place, for as long as the app runs. */
  answers: Record<string, unknown>;
  /** Every request, in order. */
  asked: string[];
  /** The text of each answered read, by the path that was asked for. */
  read: Record<string, string[]>;
}
declare global {
  var windowRequests: Requests;
}

/** The arguments of `electron` that let a smoke stand between the window and irori. */
export const holdingRequests = ['-r', path.resolve('tests/fixtures/window-requests.cjs')];

/** The window's requests to irori: held, refused, answered and counted by the smoke. */
export function windowRequests(app: () => ElectronApplication) {
  const refuse = (method: string, refusal: Requests['refusals'][string]) =>
    app().evaluate(
      (_, { method, refusal }) => void (globalThis.windowRequests.refusals[method] = refusal),
      { method, refusal },
    );
  return {
    /** From now on `method` waits, for a target whose path contains `path`. */
    hold: (method: string, once: 'asked' | 'done' = 'asked', path = '') =>
      app().evaluate((_, hold) => void (globalThis.windowRequests.hold = hold), {
        method,
        once,
        path,
      }),
    /** Until `count` requests wait. */
    waiting: (count: number) =>
      expect.poll(() => app().evaluate(() => globalThis.windowRequests.waiting.length)).toBe(count),
    /** Lets what waits go on, and with `all` what is asked from now on too. */
    release: (all = true) =>
      app().evaluate((_, all) => {
        const requests = globalThis.windowRequests;
        if (all) requests.hold = undefined;
        for (const goOn of requests.waiting.splice(0)) goOn();
      }, all),
    /** Answers one request that waits, counted from the oldest, in irori's place. */
    answerWaiting: (index: number, answer: unknown) =>
      app().evaluate(
        (_, { index, answer }) => globalThis.windowRequests.waiting.splice(index, 1)[0](answer),
        { index, answer },
      ),
    /** Refuses the next request of `method`. */
    refuseNext: (method: string, error: string) => refuse(method, { error, path: '', next: true }),
    /** Refuses `method` for a target whose path contains `path`, until `allow`. */
    refuse: (method: string, path: string, error: string) =>
      refuse(method, { error, path, next: false }),
    allow: (method: string) =>
      app().evaluate((_, method) => void delete globalThis.windowRequests.refusals[method], method),
    /** Answers every request of these methods in irori's place. */
    answer: (answers: Record<string, unknown>) =>
      app().evaluate(
        (_, answers) => void Object.assign(globalThis.windowRequests.answers, answers),
        answers,
      ),
    /** How often any of `methods` was asked. */
    asked: (...methods: string[]) =>
      app().evaluate(
        (_, methods) =>
          globalThis.windowRequests.asked.filter((method) => methods.includes(method)).length,
        methods,
      ),
    /** What the reads of `path` were answered with. */
    read: (path: string) =>
      app().evaluate((_, path) => globalThis.windowRequests.read[path] ?? [], path),
  };
}
