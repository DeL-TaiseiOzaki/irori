import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Computer } from '../../../core/computers';
import { L, language } from '../../../core/i18n';
import { RemoteSession } from '../../../core/session';
import { useComputers } from '../../../ui/computers';
import { Busy, Button } from '../../../ui/kit';
import { SessionProvider, useSessionState } from '../../../ui/session';
import { usePalette } from '../../../ui/theme';

/*
 * One paired computer: its session lives as long as any of its screens does.
 * When the computer no longer knows this phone, its screens give way to pairing again.
 */

function Gone({ computer, text }: { computer?: Computer; text: string }) {
  const palette = usePalette();
  const router = useRouter();
  const { store, reload } = useComputers();
  return (
    <View style={[styles.gone, { backgroundColor: palette.bg }]}>
      <Stack.Screen options={{ headerShown: true, title: computer?.name ?? 'irori' }} />
      <Text style={[styles.goneText, { color: palette.tx }]}>{text}</Text>
      <Button
        kind="primary"
        label={L('もう一度ペアリング', 'Pair again')}
        onPress={() => router.replace('/pair')}
      />
      {computer ? (
        <Button
          label={L('このパソコンを削除', 'Remove this computer')}
          onPress={() =>
            void store
              .remove(computer.id)
              .then(reload)
              .then(() => router.replace('/'))
          }
        />
      ) : null}
    </View>
  );
}

function ComputerStack({ computer }: { computer: Computer }) {
  const palette = usePalette();
  const state = useSessionState();
  const { store, reload } = useComputers();
  const desktopName = state.hello?.desktop.name;

  useEffect(() => {
    if (desktopName && desktopName !== computer.name)
      void store.rename(computer.id, desktopName).then(reload);
  }, [desktopName, computer.id, computer.name, store, reload]);

  if (state.unpaired)
    return (
      <Gone
        computer={computer}
        text={L(
          'このデバイスのペアリングはパソコンで解除されました。もう一度ペアリングしてください。',
          'This device was unpaired on the computer. Pair it again.',
        )}
      />
    );
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: palette.bg },
        headerTintColor: palette.tx,
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '600' },
        contentStyle: { backgroundColor: palette.bg },
      }}
    />
  );
}

export default function ComputerLayout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { list, store } = useComputers();
  const computer = list?.find((item) => item.id === id);
  const base = computer?.base;
  /** Undefined while the key is read; null when it is gone. */
  const [session, setSession] = useState<RemoteSession | null>();

  useEffect(() => {
    if (!computer) return;
    let live = true;
    void store
      .credential(computer)
      .then((credential) => {
        if (live)
          setSession(
            credential
              ? new RemoteSession({ base: computer.base, credential, language: language() })
              : null,
          );
      })
      .catch(() => live && setSession(null));
    return () => {
      live = false;
    };
    // A new session only for another computer or address, not for a new name.
  }, [id, base, store]);

  if (!list || (computer && session === undefined))
    return (
      <View style={styles.center}>
        <Busy size="large" />
      </View>
    );
  if (!computer || !session)
    return (
      <Gone
        computer={computer}
        text={L(
          'このパソコンのペアリングが見つかりません。もう一度ペアリングしてください。',
          'This computer’s pairing is missing. Pair it again.',
        )}
      />
    );
  return (
    <SessionProvider session={session}>
      <ComputerStack computer={computer} />
    </SessionProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  gone: { flex: 1, padding: 24, gap: 12, justifyContent: 'center' },
  goneText: { fontSize: 16, lineHeight: 24, marginBottom: 8 },
});
