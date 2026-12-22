import { CameraView, useCameraPermissions } from 'expo-camera';
import { Stack, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { L } from '../core/i18n';
import { readPairingLink, type PairingLink } from '../core/link';
import { pairDevice } from '../core/shared';
import { useComputers } from '../ui/computers';
import { Banner, Button } from '../ui/kit';
import { usePalette } from '../ui/theme';
import { messageOf, useToast } from '../ui/toast';

/*
 * Pairing: the QR code irori shows carries the computer's room on the relay and a
 * one-time code. The app reads it with the camera, or from the link pasted, and
 * the computer gives this phone its own key.
 */

const deviceName = () => (Platform.OS === 'ios' ? 'iPhone' : 'Android');

export default function Pair() {
  const palette = usePalette();
  const router = useRouter();
  const toast = useToast();
  const { store, reload } = useComputers();
  const [permission, requestPermission] = useCameraPermissions();
  const [link, setLink] = useState<PairingLink>();
  const [pasted, setPasted] = useState('');
  const [name, setName] = useState(deviceName);
  const [busy, setBusy] = useState(false);
  const lastScan = useRef('');

  const read = (text: string, fromCamera: boolean, raw?: string) => {
    // On Android, Expo's data is ML Kit's display text. The pairing code is
    // in the URL fragment, so prefer the original QR payload when available.
    const found = (raw && readPairingLink(raw)) || readPairingLink(text);
    if (found) return setLink(found);
    // The camera reports the same code many times a second: say it once.
    if (fromCamera && lastScan.current === text) return;
    lastScan.current = text;
    toast(L('irori のペアリング用 QR コードではありません。', 'That isn’t an irori pairing code.'));
  };

  const pair = async () => {
    if (!link || busy) return;
    setBusy(true);
    try {
      const { base, ...credential } = await pairDevice(link.pairing, name.trim() || deviceName());
      const computer = await store.add(base, credential);
      await reload();
      router.replace({ pathname: '/computer/[id]', params: { id: computer.id } });
    } catch (error) {
      toast(messageOf(error));
      setBusy(false);
    }
  };

  if (link)
    return (
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Stack.Screen options={{ title: L('irori とペアリング', 'Pair with irori') }} />
        <Text style={[styles.body, { color: palette.tx2 }]}>
          {L(
            'QR コードを表示したパソコンの irori を、このスマートフォンから操作できるようにします。名前はパソコンの設定に表示されます。',
            'This phone will be able to control irori on the computer that shows the QR code. The name is shown in irori’s settings.',
          )}
        </Text>
        <Text style={[styles.label, { color: palette.tx }]}>
          {L('このデバイスの名前', 'This device’s name')}
        </Text>
        <TextInput
          value={name}
          onChangeText={setName}
          maxLength={60}
          autoComplete="off"
          accessibilityLabel={L('このデバイスの名前', 'This device’s name')}
          style={[
            styles.input,
            { color: palette.tx, borderColor: palette.hair2, backgroundColor: palette.panel },
          ]}
          testID="pair-name"
        />
        <Button
          kind="primary"
          label={L('ペアリング', 'Pair')}
          onPress={() => void pair()}
          disabled={busy}
          testID="pair-confirm"
        />
        <Button
          kind="quiet"
          label={L('別の QR コードを読み取る', 'Scan another code')}
          onPress={() => setLink(undefined)}
          disabled={busy}
        />
      </ScrollView>
    );

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: L('QR コードを読み取る', 'Scan the QR code') }} />
      <Text style={[styles.body, { color: palette.tx2 }]}>
        {L(
          'パソコンの irori で 設定 → リモート操作 → デバイスをペアリング を開き、表示された QR コードを写してください。',
          'On your computer, open irori’s Settings → Remote control → Pair a device, and point the camera at the QR code it shows.',
        )}
      </Text>
      {permission?.granted ? (
        <View style={[styles.camera, { borderColor: palette.hair2 }]}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data, raw }) => read(data, true, raw)}
          />
        </View>
      ) : permission && !permission.canAskAgain ? (
        <>
          <Banner
            tone="plain"
            text={L(
              'カメラの使用が許可されていません。端末の設定で irori にカメラを許可するか、下にリンクを貼り付けてください。',
              'The camera isn’t allowed. Allow irori to use it in the phone’s settings, or paste the link below.',
            )}
          />
          <Button
            label={L('設定を開く', 'Open settings')}
            onPress={() => void Linking.openSettings()}
          />
        </>
      ) : (
        <Button
          kind="primary"
          label={L('カメラを使う', 'Use the camera')}
          onPress={() => void requestPermission()}
          testID="camera-allow"
        />
      )}
      <Text style={[styles.label, { color: palette.tx }]}>
        {L('またはリンクを貼り付ける', 'Or paste the link')}
      </Text>
      <TextInput
        value={pasted}
        onChangeText={setPasted}
        placeholder="https://irori-ai.com/remote/#r=…"
        placeholderTextColor={palette.tx2}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        accessibilityLabel={L('ペアリングのリンク', 'Pairing link')}
        style={[
          styles.input,
          { color: palette.tx, borderColor: palette.hair2, backgroundColor: palette.panel },
        ]}
        testID="pair-link"
      />
      <Button
        label={L('読み込む', 'Read the link')}
        onPress={() => read(pasted, false)}
        disabled={!pasted.trim()}
        testID="pair-read"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  body: { fontSize: 15, lineHeight: 22 },
  label: { fontSize: 14, fontWeight: '600', marginTop: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  camera: {
    aspectRatio: 1,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
