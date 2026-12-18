import * as SecureStore from 'expo-secure-store';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ComputerStore, type Computer } from '../core/computers';

/* The paired computers, read once from secure storage and kept for every screen. */

interface Computers {
  /** Undefined until storage has been read. */
  list?: Computer[];
  store: ComputerStore;
  reload(): Promise<void>;
}

const ComputersContext = createContext<Computers | undefined>(undefined);

export function useComputers() {
  const value = useContext(ComputersContext);
  if (!value) throw new Error('useComputers needs a ComputersProvider.');
  return value;
}

export function ComputersProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => new ComputerStore(SecureStore), []);
  const [list, setList] = useState<Computer[]>();
  const reload = useCallback(async () => setList(await store.list()), [store]);
  useEffect(() => {
    void reload().catch(() => setList([]));
  }, [reload]);
  const value = useMemo(() => ({ list, store, reload }), [list, store, reload]);
  return <ComputersContext.Provider value={value}>{children}</ComputersContext.Provider>;
}
