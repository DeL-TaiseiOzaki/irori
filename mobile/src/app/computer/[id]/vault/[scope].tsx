import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text } from 'react-native';
import { L } from '../../../../core/i18n';
import { elapsedLabel, pendingLabel } from '../../../../core/list-labels';
import { Busy, ConnectionBanner, Empty, Idle, Row } from '../../../../ui/kit';
import { useSession, useSessionState } from '../../../../ui/session';
import { usePalette } from '../../../../ui/theme';
import { messageOf, useToast } from '../../../../ui/toast';

/* A vault's conversations, newest first, kept current while on the screen. */

export default function Vault() {
  const { id, scope } = useLocalSearchParams<{ id: string; scope: string }>();
  const palette = usePalette();
  const router = useRouter();
  const toast = useToast();
  const session = useSession();
  const state = useSessionState();
  const [refreshing, setRefreshing] = useState(false);
  const rows = state.rows[scope]?.filter((row) => !row.archived);

  const load = useCallback(
    () => session.loadRows(scope).catch((error) => toast(messageOf(error))),
    [session, scope, toast],
  );

  useFocusEffect(
    useCallback(() => {
      session.watch(scope);
      void load();
      return () => session.watch(undefined);
    }, [session, scope, load]),
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: session.vaultName(scope) ?? 'vault',
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() =>
                router.push({ pathname: '/computer/[id]/new/[scope]', params: { id, scope } })
              }
              testID="new-conversation"
            >
              <Text style={[styles.action, { color: palette.tx }]}>{L('新しい会話', 'New')}</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={rows ?? []}
        keyExtractor={(row) => row.id}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <ConnectionBanner connection={state.connection} problem={state.problem} />
        }
        ListEmptyComponent={
          rows ? (
            <Empty text={L('会話はまだありません。', 'No conversations yet.')} />
          ) : (
            <Empty text={L('読み込んでいます…', 'Loading…')} />
          )
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
          />
        }
        renderItem={({ item: row, index }) => (
          <Row
            first={index === 0}
            leading={row.running ? <Busy /> : <Idle />}
            title={row.pinned ? `📌 ${row.title}` : row.title}
            meta={[
              session.agentName(row.agent),
              elapsedLabel(row.updatedAt, L),
              pendingLabel(row.queued, L),
            ]
              .filter(Boolean)
              .join(' · ')}
            onPress={() =>
              router.push({
                pathname: '/computer/[id]/conversation/[scope]/[conversation]',
                params: { id, scope, conversation: row.id },
              })
            }
          />
        )}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40 },
  action: { fontSize: 15, fontWeight: '600' },
});
