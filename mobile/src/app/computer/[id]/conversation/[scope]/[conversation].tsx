import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { L } from '../../../../../core/i18n';
import { transcript } from '../../../../../core/transcript';
import { Composer, KeyboardSpace } from '../../../../../ui/composer';
import { Busy, ConnectionBanner } from '../../../../../ui/kit';
import { RequestCard } from '../../../../../ui/request-card';
import { useSession, useSessionState } from '../../../../../ui/session';
import { usePalette } from '../../../../../ui/theme';
import { messageOf, useToast } from '../../../../../ui/toast';
import { TranscriptRow } from '../../../../../ui/transcript-view';

/*
 * A conversation as it unfolds on the desktop: the transcript, newest at the
 * foot; what the agent waits on; a way to stop the run and to say more.
 */

export default function Conversation() {
  const { scope, conversation: conversationId } = useLocalSearchParams<{
    scope: string;
    conversation: string;
  }>();
  const palette = usePalette();
  const toast = useToast();
  const session = useSession();
  const state = useSessionState();
  const open =
    state.conversation?.conversationId === conversationId ? state.conversation : undefined;

  useEffect(() => {
    void session.open(scope, conversationId).catch((error) => toast(messageOf(error)));
    return () => session.leave(conversationId);
  }, [session, scope, conversationId, toast]);

  // The list is drawn upside down so that it starts, and stays, at its newest line.
  const items = useMemo(() => transcript(open?.events ?? []).reverse(), [open?.events]);
  const title =
    open?.title ?? session.conversationTitle(scope, conversationId) ?? L('会話', 'Conversation');

  return (
    <KeyboardSpace>
      <Stack.Screen
        options={{
          title,
          headerRight: () =>
            open?.running ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() =>
                  void session
                    .cancel(scope, conversationId)
                    .catch((error) => toast(messageOf(error)))
                }
                style={[styles.stop, { borderColor: palette.hair2 }]}
                testID="stop"
              >
                <Text style={{ color: palette.tx, fontWeight: '600' }}>{L('停止', 'Stop')}</Text>
              </Pressable>
            ) : null,
        }}
      />
      <ConnectionBanner connection={state.connection} problem={state.problem} />
      {open?.loading && !open.events.length ? (
        <View style={styles.center}>
          <Busy size="large" />
        </View>
      ) : (
        <FlatList
          inverted
          data={items}
          keyExtractor={(item) => item.key}
          renderItem={({ item }) => <TranscriptRow item={item} />}
          contentContainerStyle={styles.log}
          accessibilityLabel={L('会話', 'Conversation')}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            open?.running ? (
              <View style={styles.working}>
                <Busy />
              </View>
            ) : undefined
          }
          ListFooterComponent={
            open?.earlier ? (
              <Text style={[styles.earlier, { color: palette.tx2 }]}>
                {L(
                  `それより前の ${open.earlier} 件はパソコンで見られます。`,
                  `${open.earlier} earlier events are on the computer.`,
                )}
              </Text>
            ) : undefined
          }
        />
      )}
      {open?.requests.length ? (
        <ScrollView
          style={[styles.requests, { borderTopColor: palette.hair2 }]}
          contentContainerStyle={styles.requestsContent}
          keyboardShouldPersistTaps="handled"
        >
          {open.requests.map((event) => (
            <RequestCard
              key={event.requestId}
              event={event}
              onRespond={(allow, answers) => session.respond(event.requestId!, allow, answers)}
            />
          ))}
        </ScrollView>
      ) : null}
      <Composer
        placeholder={L('指示を書く…', 'Write an instruction…')}
        onSend={async (prompt) => {
          const result = await session.send({ scopeId: scope, conversationId, prompt });
          if (result.queued)
            toast(
              L('実行中のため、終わったあとに送ります。', 'Queued: it is sent when the run ends.'),
              'info',
            );
        }}
      />
    </KeyboardSpace>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  log: { paddingHorizontal: 14, paddingVertical: 12 },
  working: { alignItems: 'flex-start', paddingVertical: 8 },
  earlier: { fontSize: 12, textAlign: 'center', marginVertical: 10 },
  requests: { maxHeight: '55%', borderTopWidth: StyleSheet.hairlineWidth, flexGrow: 0 },
  requestsContent: { padding: 12, gap: 10 },
  stop: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 5 },
});
