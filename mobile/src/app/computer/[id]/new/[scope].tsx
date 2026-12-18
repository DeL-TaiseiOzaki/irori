import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { L } from '../../../../core/i18n';
import type { AgentId } from '../../../../core/shared';
import { Composer, KeyboardSpace } from '../../../../ui/composer';
import { ConnectionBanner, Empty } from '../../../../ui/kit';
import { useSession, useSessionState } from '../../../../ui/session';
import { usePalette } from '../../../../ui/theme';

/*
 * A new conversation with a vault's agent. It runs in the standard access, as one
 * the desktop starts from the phone page does, and its requests come here.
 */

export default function NewConversation() {
  const { id, scope } = useLocalSearchParams<{ id: string; scope: string }>();
  const palette = usePalette();
  const router = useRouter();
  const session = useSession();
  const state = useSessionState();
  const agents = state.hello?.agents.filter((agent) => agent.available) ?? [];
  const recent = state.rows[scope]?.[0]?.agent;
  const [picked, setPicked] = useState<AgentId>();
  const agent = picked ?? (agents.some((item) => item.id === recent) ? recent : agents[0]?.id);

  return (
    <KeyboardSpace>
      <Stack.Screen options={{ title: L('新しい会話', 'New conversation') }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <ConnectionBanner connection={state.connection} problem={state.problem} />
        {agents.length ? (
          <Text style={[styles.hint, { color: palette.tx2 }]}>
            {L(
              `${session.vaultName(scope)} の vault agent と新しい会話を始めます。標準のアクセスで実行され、許可の確認はこの画面に届きます。`,
              `Starts a new conversation with ${session.vaultName(scope)}’s vault agent. It runs in the standard access, and its permission requests come here.`,
            )}
          </Text>
        ) : (
          <Empty
            text={L(
              'このパソコンで使える CLI がありません。',
              'No CLI is available on this computer.',
            )}
          />
        )}
      </ScrollView>
      {agents.length ? (
        <Composer
          placeholder={L('最初の指示を書く…', 'Write the first instruction…')}
          autoFocus
          above={
            <View style={styles.agents} accessibilityRole="radiogroup" accessibilityLabel="CLI">
              <Text style={[styles.agentsLabel, { color: palette.tx2 }]}>CLI</Text>
              {agents.map((item) => {
                const chosen = item.id === agent;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: chosen }}
                    onPress={() => setPicked(item.id)}
                    style={[
                      styles.agent,
                      chosen
                        ? { backgroundColor: palette.solid, borderColor: palette.solid }
                        : { borderColor: palette.hair2 },
                    ]}
                    testID={`agent-${item.id}`}
                  >
                    <Text style={{ color: chosen ? palette.onSolid : palette.tx, fontSize: 13 }}>
                      {item.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          }
          onSend={async (prompt) => {
            if (!agent) return;
            const result = await session.send({ scopeId: scope, agent, prompt });
            router.replace({
              pathname: '/computer/[id]/conversation/[scope]/[conversation]',
              params: { id, scope, conversation: result.conversationId },
            });
          }}
        />
      ) : null}
    </KeyboardSpace>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 20 },
  hint: { fontSize: 15, lineHeight: 22, padding: 16 },
  agents: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  agentsLabel: { fontSize: 12, marginRight: 2 },
  agent: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
});
