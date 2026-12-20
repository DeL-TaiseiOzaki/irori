import { Stack, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { L } from '../core/i18n';
import { useComputers } from '../ui/computers';
import { Busy, Button, List, Row, Section, Tile } from '../ui/kit';
import { usePalette } from '../ui/theme';

/* The computers this phone is paired with; the newest opens by itself at launch. */

let opened = false;

export default function Computers() {
  const palette = usePalette();
  const router = useRouter();
  const { list, store, reload } = useComputers();

  useEffect(() => {
    if (opened || !list) return;
    opened = true;
    if (list.length) router.push({ pathname: '/computer/[id]', params: { id: list[0].id } });
  }, [list, router]);

  const forget = (id: string, name: string) =>
    Alert.alert(
      L('このパソコンを削除しますか？', 'Remove this computer?'),
      L(
        `${name} とのペアリングをこのスマートフォンから削除します。パソコンの設定に残るデバイスは、パソコンで削除してください。`,
        `This phone forgets its pairing with ${name}. Remove the device from the computer’s settings there.`,
      ),
      [
        { text: L('キャンセル', 'Cancel'), style: 'cancel' },
        {
          text: L('削除', 'Remove'),
          style: 'destructive',
          onPress: () => void store.remove(id).then(reload),
        },
      ],
    );

  if (!list)
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: 'irori' }} />
        <Busy size="large" />
      </View>
    );

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: 'irori' }} />
      {list.length ? (
        <Section title={L('パソコン', 'Computers')}>
          <List>
            {list.map((computer, index) => (
              <Row
                key={computer.id}
                first={index === 0}
                leading={<Tile text={computer.name} />}
                title={computer.name}
                meta={L(
                  `ペアリング ${new Date(computer.pairedAt).toLocaleDateString('ja')}`,
                  `Paired ${new Date(computer.pairedAt).toLocaleDateString('en')}`,
                )}
                onPress={() =>
                  router.push({ pathname: '/computer/[id]', params: { id: computer.id } })
                }
                testID={`computer-${computer.id}`}
              />
            ))}
          </List>
        </Section>
      ) : (
        <View style={styles.intro}>
          <Text style={[styles.heading, { color: palette.tx }]}>
            {L('irori とペアリング', 'Pair with irori')}
          </Text>
          <Text style={[styles.body, { color: palette.tx2 }]}>
            {L(
              'パソコンの irori で 設定 → リモート操作 → デバイスをペアリング を開き、表示された QR コードをこのアプリで読み取ります。',
              'On your computer, open irori’s Settings → Remote control → Pair a device, then scan the QR code it shows with this app.',
            )}
          </Text>
          <Text style={[styles.body, { color: palette.tx2 }]}>
            {L(
              'このスマートフォンとパソコンがそれぞれインターネットにつながっていれば、別のネットワークにいてもつながります。やり取りは暗号化され、中継するサーバーにも読めません。',
              'This phone and the computer connect wherever each one has the internet, on any network. What they exchange is encrypted, so even the server that passes it on cannot read it.',
            )}
          </Text>
        </View>
      )}
      <View style={styles.actions}>
        <Button
          kind={list.length ? 'plain' : 'primary'}
          label={
            list.length
              ? L('別のパソコンをペアリング', 'Pair another computer')
              : L('QR コードを読み取る', 'Scan the QR code')
          }
          onPress={() => router.push('/pair')}
          testID="pair-start"
        />
        {list.map((computer) => (
          <Button
            key={computer.id}
            kind="quiet"
            label={L(`${computer.name} を削除`, `Remove ${computer.name}`)}
            onPress={() => forget(computer.id, computer.name)}
          />
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { paddingBottom: 40 },
  intro: { padding: 24, gap: 14 },
  heading: { fontSize: 24, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 22 },
  actions: { paddingHorizontal: 16, marginTop: 20, gap: 8 },
});
