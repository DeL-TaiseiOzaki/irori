import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { L } from '../core/i18n';
import { tileInitial } from '../core/list-labels';
import type { Connection } from '../core/session';
import { usePalette } from './theme';

/* The few pieces every screen is built from, styled as the phone page is. */

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const palette = usePalette();
  return (
    <View style={styles.section} accessibilityLabel={title}>
      <Text style={[styles.sectionTitle, { color: palette.tx2 }]} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

export function List({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return (
    <View style={[styles.list, { backgroundColor: palette.panel, borderColor: palette.hair }]}>
      {children}
    </View>
  );
}

export function Row(props: {
  title: string;
  meta?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  first?: boolean;
  testID?: string;
}) {
  const palette = usePalette();
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole={props.onPress ? 'button' : undefined}
      testID={props.testID}
      style={({ pressed }) => [
        styles.row,
        !props.first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.hair2 },
        pressed && { backgroundColor: palette.muted },
      ]}
    >
      {props.leading}
      <View style={styles.rowMain}>
        <Text style={[styles.rowTitle, { color: palette.tx }]} numberOfLines={2}>
          {props.title}
        </Text>
        {props.meta ? (
          <Text style={[styles.rowMeta, { color: palette.tx2 }]} numberOfLines={1}>
            {props.meta}
          </Text>
        ) : null}
      </View>
      {props.trailing}
      {props.onPress ? <Text style={[styles.chevron, { color: palette.tx2 }]}>›</Text> : null}
    </Pressable>
  );
}

export function Tile({ text }: { text: string }) {
  const palette = usePalette();
  return (
    <View style={[styles.tile, { backgroundColor: palette.muted }]}>
      <Text style={[styles.tileText, { color: palette.tx }]}>
        {tileInitial(text).toUpperCase()}
      </Text>
    </View>
  );
}

export function Badge({ text }: { text: string }) {
  const palette = usePalette();
  return (
    <View style={[styles.badge, { backgroundColor: palette.muted }]}>
      <Text style={[styles.badgeText, { color: palette.tx2 }]}>{text}</Text>
    </View>
  );
}

export function Busy({ size = 'small' }: { size?: 'small' | 'large' }) {
  const palette = usePalette();
  return <ActivityIndicator size={size} color={palette.tx2} />;
}

export function Idle() {
  const palette = usePalette();
  return <View style={[styles.idle, { borderColor: palette.hair2 }]} />;
}

export function Empty({ text }: { text: string }) {
  const palette = usePalette();
  return <Text style={[styles.empty, { color: palette.tx2 }]}>{text}</Text>;
}

export function Banner({ text, tone = 'warn' }: { text: string; tone?: 'warn' | 'plain' }) {
  const palette = usePalette();
  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.banner,
        tone === 'warn'
          ? { backgroundColor: palette.warn, borderColor: palette.warnLine }
          : { backgroundColor: palette.muted, borderColor: palette.hair },
      ]}
    >
      <Text style={{ color: palette.tx, lineHeight: 20 }}>{text}</Text>
    </View>
  );
}

export function Button(props: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'plain' | 'quiet';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const palette = usePalette();
  const kind = props.kind ?? 'plain';
  const colors =
    kind === 'primary'
      ? { backgroundColor: palette.solid, borderColor: palette.solid, color: palette.onSolid }
      : kind === 'quiet'
        ? { backgroundColor: 'transparent', borderColor: 'transparent', color: palette.tx }
        : { backgroundColor: palette.panel, borderColor: palette.hair2, color: palette.tx };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      testID={props.testID}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: colors.backgroundColor, borderColor: colors.borderColor },
        (pressed || props.disabled) && { opacity: props.disabled ? 0.45 : 0.75 },
        props.style,
      ]}
    >
      <Text style={[styles.buttonText, { color: colors.color }]}>{props.label}</Text>
    </Pressable>
  );
}

/** The connection, in the header's corner. */
export function ConnectionStatus({ connection }: { connection: Connection }) {
  const palette = usePalette();
  const status =
    connection === 'connected'
      ? { color: palette.ok, label: L('接続済み', 'Connected') }
      : connection === 'off'
        ? { color: palette.tx2, label: L('オフ', 'Off') }
        : { color: palette.pending, label: L('再接続中', 'Reconnecting') };
  return (
    <View style={styles.status} accessibilityRole="text" accessibilityLabel={status.label}>
      <View style={[styles.dot, { backgroundColor: status.color }]} />
      <Text style={[styles.statusText, { color: palette.tx2 }]}>{status.label}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  section: { marginTop: 18, paddingHorizontal: 16 },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
    marginLeft: 4,
    textTransform: 'none',
  },
  list: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 56,
  },
  rowMain: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 16 },
  rowMeta: { fontSize: 13 },
  chevron: { fontSize: 22, marginLeft: 2 },
  tile: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  tileText: { fontSize: 15, fontWeight: '600' },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontSize: 12 },
  idle: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5, marginHorizontal: 5 },
  empty: { fontSize: 15, padding: 20, textAlign: 'center', lineHeight: 22 },
  banner: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  button: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 12 },
});

/** What a connection failure says to the person; undefined for a failure of another kind. */
export function connectionText(code: string) {
  if (code === 'NETWORK')
    return L(
      'irori のリレーに接続できません。再接続を続けています。このスマートフォンがインターネットにつながっているか確認してください。',
      'Can’t reach irori’s relay; still trying. Check that this phone is connected to the internet.',
    );
  if (code === 'OFFLINE')
    return L(
      'パソコンの irori がつながっていません。irori が閉じているか、パソコンがスリープ中か、リモート操作がオフです。つながると自動で再接続します。',
      'irori on the computer isn’t connected: it is closed, the computer is asleep, or remote control is off. The app reconnects when it is back.',
    );
  if (code === 'BUSY')
    return L(
      'リレーへの送信が多すぎます。少し待ってからもう一度試してください。',
      'Too much was sent to the relay. Wait a moment and try again.',
    );
  return undefined;
}

/** Why the computer is not answering, when it is not. */
export function ConnectionBanner({
  connection,
  problem,
}: {
  connection: Connection;
  problem?: { code: string; message?: string };
}) {
  if (connection === 'off')
    return (
      <Banner
        text={L(
          'デスクトップでリモート操作がオフになりました。オンになると再接続します。',
          'Remote control was turned off on the desktop. The app reconnects when it is on again.',
        )}
      />
    );
  if (connection !== 'connecting' || !problem) return null;
  return <Banner text={connectionText(problem.code) ?? problem.message ?? problem.code} />;
}
