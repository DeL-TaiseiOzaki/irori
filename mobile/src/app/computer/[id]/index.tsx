import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text } from 'react-native';
import { L } from '../../../core/i18n';
import { useComputers } from '../../../ui/computers';
import {
  Badge,
  Busy,
  ConnectionBanner,
  ConnectionStatus,
  Empty,
  List,
  Row,
  Section,
  Tile,
} from '../../../ui/kit';
import { useSession, useSessionState } from '../../../ui/session';
import { usePalette } from '../../../ui/theme';
import { messageOf, useToast } from '../../../ui/toast';

/* A computer at a glance: what waits for an answer, what runs, and its vaults. */

export default function Home() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const palette = usePalette();
  const router = useRouter();
  const toast = useToast();
  const session = useSession();
  const state = useSessionState();
  const { list } = useComputers();
  const [refreshing, setRefreshing] = useState(false);
  const { hello, activity } = state;

  useEffect(() => session.loadRunTitles(), [session, activity.runs]);

  const target = (scopeId: string, conversationId?: string): Href =>
    conversationId
      ? {
          pathname: '/computer/[id]/conversation/[scope]/[conversation]',
          params: { id, scope: scopeId, conversation: conversationId },
        }
      : { pathname: '/computer/[id]/vault/[scope]', params: { id, scope: scopeId } };

  const refresh = async () => {
    setRefreshing(true);
    try {
      await session.refresh();
    } catch (error) {
      toast(messageOf(error));
    } finally {
      setRefreshing(false);
    }
  };

  const title = hello?.desktop.name ?? list?.find((item) => item.id === id)?.name ?? 'irori';
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      <Stack.Screen
        options={{
          title,
          // The first screen of a computer: back leads to the list of computers.
          headerLeft: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={L('パソコンの一覧', 'Computers')}
              hitSlop={12}
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
              style={styles.back}
            >
              <Text style={[styles.backText, { color: palette.tx }]}>‹</Text>
            </Pressable>
          ),
          headerRight: () => <ConnectionStatus connection={state.connection} />,
        }}
      />
      <ConnectionBanner connection={state.connection} problem={state.problem} />
      {activity.requests.length ? (
        <Section title={L('回答を待っています', 'Waiting for you')}>
          {activity.requests.map((request) => (
            <Pressable
              key={request.requestId}
              accessibilityRole="button"
              onPress={() => router.push(target(request.scopeId, request.conversationId))}
              style={({ pressed }) => [
                styles.card,
                { backgroundColor: palette.warn, borderColor: palette.warnLine },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={[styles.eyebrow, { color: palette.tx2 }]}>
                {`${session.vaultName(request.scopeId) ?? ''} · ${
                  request.type === 'question' ? L('質問', 'Question') : L('許可', 'Permission')
                }`}
              </Text>
              <Text style={[styles.cardText, { color: palette.tx }]} numberOfLines={4}>
                {request.text || L('確認', 'Request')}
              </Text>
            </Pressable>
          ))}
        </Section>
      ) : null}
      {activity.runs.length ? (
        <Section title={L('実行中', 'Running')}>
          <List>
            {activity.runs.map((run, index) => (
              <Row
                key={run.runId}
                first={index === 0}
                leading={<Busy />}
                title={
                  session.conversationTitle(run.scopeId, run.conversationId) ??
                  L('会話', 'Conversation')
                }
                meta={session.vaultName(run.scopeId)}
                onPress={() => router.push(target(run.scopeId, run.conversationId))}
              />
            ))}
          </List>
        </Section>
      ) : null}
      <Section title="vault">
        {hello ? (
          hello.vaults.length ? (
            <List>
              {hello.vaults.map((vault, index) => {
                const active = activity.runs.filter((run) => run.scopeId === vault.scopeId).length;
                return (
                  <Row
                    key={vault.scopeId}
                    first={index === 0}
                    leading={<Tile text={vault.name} />}
                    title={vault.name}
                    meta={vault.workspaces.join(' · ')}
                    trailing={
                      active ? (
                        <Badge text={L(`${active} 件実行中`, `${active} running`)} />
                      ) : undefined
                    }
                    onPress={() => router.push(target(vault.scopeId))}
                    testID={`vault-${vault.scopeId}`}
                  />
                );
              })}
            </List>
          ) : (
            <Empty text={L('このパソコンの vault はありません。', 'No vaults on this computer.')} />
          )
        ) : (
          <Empty text={L('読み込んでいます…', 'Loading…')} />
        )}
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40 },
  card: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 4, marginBottom: 8 },
  eyebrow: { fontSize: 12 },
  cardText: { fontSize: 15, lineHeight: 21 },
  back: { paddingRight: 16, paddingVertical: 4 },
  backText: { fontSize: 28, lineHeight: 30 },
});
