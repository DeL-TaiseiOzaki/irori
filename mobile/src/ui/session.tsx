import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { RemoteSession, type SessionState } from '../core/session';

/* The paired computer the screens below it are showing, and its state as React reads it. */

const SessionContext = createContext<RemoteSession | undefined>(undefined);

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs a SessionProvider.');
  return session;
}

export function useSessionState(): SessionState {
  const session = useSession();
  return useSyncExternalStore(session.subscribe, session.getSnapshot);
}

/**
 * Follows the computer while the app is in front: Android may stop a background
 * app's connections at any time, so the stream ends there and starts again on return.
 */
export function SessionProvider({
  session,
  children,
}: {
  session: RemoteSession;
  children: ReactNode;
}) {
  useEffect(() => {
    if (AppState.currentState !== 'background') session.start();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') session.reconnect();
      else if (state === 'background') session.pause();
    });
    return () => {
      subscription.remove();
      session.close();
    };
  }, [session]);
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}
