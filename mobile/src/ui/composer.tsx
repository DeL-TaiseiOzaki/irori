import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type HostInstance,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { L } from '../core/i18n';
import { usePalette } from './theme';
import { messageOf, useToast } from './toast';

/**
 * A screen whose foot stays above the keyboard. It measures where the keyboard
 * covers it rather than trusting the window to shrink: on Android, edge-to-edge
 * windows keep their size when the keyboard opens.
 */
export function KeyboardSpace({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const ref = useRef<HostInstance>(null);
  const insets = useSafeAreaInsets();
  const [cover, setCover] = useState(0);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const shown = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (event) => {
      ref.current?.measureInWindow((_x, y, _width, height) =>
        setCover(Math.max(0, y + height - event.endCoordinates.screenY)),
      );
    });
    const hidden = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setCover(0),
    );
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return (
    <View
      ref={ref}
      style={[{ flex: 1 }, style, { paddingBottom: Math.max(0, cover - insets.bottom) }]}
    >
      {children}
    </View>
  );
}

/** Where an instruction is written and sent; it empties once the desktop has it. */
export function Composer(props: {
  placeholder: string;
  onSend: (text: string) => Promise<void>;
  above?: ReactNode;
  autoFocus?: boolean;
}) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = !!text.trim() && !busy;
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await props.onSend(text);
      setText('');
    } catch (error) {
      toast(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View
      style={[
        styles.composer,
        {
          borderTopColor: palette.hair2,
          backgroundColor: palette.bg,
          paddingBottom: insets.bottom + 8,
        },
      ]}
    >
      {props.above}
      <View style={[styles.box, { backgroundColor: palette.panel, borderColor: palette.hair2 }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={props.placeholder}
          placeholderTextColor={palette.tx2}
          accessibilityLabel={L('エージェントへの指示', 'Instruction to the agent')}
          multiline
          autoFocus={props.autoFocus}
          style={[styles.field, { color: palette.tx }]}
          testID="composer-field"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={L('送信', 'Send')}
          accessibilityState={{ disabled: !ready }}
          disabled={!ready}
          onPress={() => void send()}
          testID="composer-send"
          style={({ pressed }) => [
            styles.send,
            { backgroundColor: palette.solid, opacity: !ready ? 0.35 : pressed ? 0.75 : 1 },
          ]}
        >
          <Text style={[styles.sendText, { color: palette.onSolid }]}>↑</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 8,
    gap: 8,
  },
  box: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20,
    paddingLeft: 14,
    paddingRight: 5,
    paddingVertical: 5,
    gap: 8,
  },
  field: { flex: 1, fontSize: 16, maxHeight: 180, paddingVertical: 6, minHeight: 34 },
  send: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  sendText: { fontSize: 18, fontWeight: '700' },
});
