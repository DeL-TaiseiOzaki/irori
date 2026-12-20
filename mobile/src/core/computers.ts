import type { RemoteCredential } from './shared';

/*
 * The computers this device is paired with. Each pairing's key sits in its own
 * secure-storage item, apart from the list, so the list can be read and shown
 * without touching a key. Storage is passed in: the app gives it expo-secure-store.
 */

export interface Computer {
  /** The id the desktop gave this device when it paired. */
  id: string;
  /** The desktop's room on the relay, which every call goes to. */
  base: string;
  /** The desktop's name, as it last said it. */
  name: string;
  pairedAt: string;
}

export interface SecureStorage {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const listKey = 'irori.computers';
const keyOf = (id: string) => `irori.key.${id}`;
const safeId = /^[A-Za-z0-9_-]{1,64}$/;
/** A room on a relay: what `relayDeviceUrl` makes. */
const roomUrl = /^wss?:\/\/[^/\s]+\/v1\/device\/[A-Za-z0-9_-]{22}$/;

function readList(text: string | null): { computers: Computer[]; stale: string[] } {
  const computers: Computer[] = [];
  const stale: string[] = [];
  let value: unknown;
  try {
    value = text ? JSON.parse(text) : [];
  } catch {
    value = [];
  }
  for (const item of Array.isArray(value) ? (value as Partial<Computer>[]) : []) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      !safeId.test(item.id) ||
      typeof item.base !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.pairedAt !== 'string'
    )
      continue;
    // A pairing with a desktop's own address, from before the relay, reaches nothing now.
    if (!roomUrl.test(item.base)) stale.push(item.id);
    else computers.push({ id: item.id, base: item.base, name: item.name, pairedAt: item.pairedAt });
  }
  return { computers, stale };
}

export class ComputerStore {
  constructor(private readonly storage: SecureStorage) {}

  async list(): Promise<Computer[]> {
    const { computers, stale } = readList(await this.storage.getItemAsync(listKey));
    if (stale.length) {
      await this.storage.setItemAsync(listKey, JSON.stringify(computers));
      for (const id of stale) await this.storage.deleteItemAsync(keyOf(id));
    }
    return computers;
  }

  /** The credential of a computer in the list; undefined once its key is gone. */
  async credential(computer: Computer): Promise<RemoteCredential | undefined> {
    const key = await this.storage.getItemAsync(keyOf(computer.id));
    return key ? { deviceId: computer.id, key, desktop: computer.name } : undefined;
  }

  /** Keeps a new pairing; one with the same desktop room replaces the older one. */
  async add(base: string, credential: RemoteCredential, now = new Date()) {
    if (!safeId.test(credential.deviceId))
      throw new Error('The desktop gave an unusable device id.');
    if (!roomUrl.test(base)) throw new Error('The pairing names no room on a relay.');
    const computer: Computer = {
      id: credential.deviceId,
      base,
      name: credential.desktop,
      pairedAt: now.toISOString(),
    };
    await this.storage.setItemAsync(keyOf(computer.id), credential.key);
    const list = await this.list();
    const replaced = list.filter((item) => item.base === base || item.id === computer.id);
    await this.storage.setItemAsync(
      listKey,
      JSON.stringify([computer, ...list.filter((item) => !replaced.includes(item))]),
    );
    for (const item of replaced)
      if (item.id !== computer.id) await this.storage.deleteItemAsync(keyOf(item.id));
    return computer;
  }

  /** Records the name the desktop gives itself now. */
  async rename(id: string, name: string) {
    const list = await this.list();
    if (!list.some((item) => item.id === id && item.name !== name)) return;
    await this.storage.setItemAsync(
      listKey,
      JSON.stringify(list.map((item) => (item.id === id ? { ...item, name } : item))),
    );
  }

  /** Forgets a computer here; the desktop keeps its record until removed there. */
  async remove(id: string) {
    const list = await this.list();
    await this.storage.setItemAsync(listKey, JSON.stringify(list.filter((item) => item.id !== id)));
    await this.storage.deleteItemAsync(keyOf(id));
  }
}
