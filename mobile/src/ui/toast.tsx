import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RemoteCallError } from '../core/shared';
import { connectionText } from './kit';
import { usePalette } from './theme';

/* One short message over the screen: a failure, or that an instruction waits. */

type Kind = 'error' | 'info';
type Show = (message: string, kind?: Kind) => void;

const ToastContext = createContext<Show>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

/** What a failure says to the person. */
export function messageOf(error: unknown) {
  // The desktop explains its refusals in its own language; the connection's failures are said here.
  if (error instanceof RemoteCallError) return connectionText(error.code) ?? error.message;
  return error instanceof Error ? error.message : String(error);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<{ message: string; kind: Kind; at: number }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback<Show>((message, kind = 'error') => {
    setToast({ message, kind, at: Date.now() });
  }, []);
  useEffect(() => {
    if (!toast) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(undefined), toast.kind === 'error' ? 6000 : 3000);
    return () => clearTimeout(timer.current);
  }, [toast]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast ? (
        <Pressable
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          onPress={() => setToast(undefined)}
          style={[
            styles.toast,
            {
              bottom: insets.bottom + 88,
              backgroundColor: toast.kind === 'error' ? palette.error : palette.solid,
            },
          ]}
        >
          <Text style={{ color: toast.kind === 'error' ? '#ffffff' : palette.onSolid }}>
            {toast.message}
          </Text>
        </Pressable>
      ) : null}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    padding: 12,
    borderRadius: 10,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
});
