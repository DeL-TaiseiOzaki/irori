import { memo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { L } from '../core/i18n';
import type { TranscriptItem, TranscriptPart } from '../core/transcript';
import { mono, usePalette, type Palette } from './theme';

/* One line of a conversation, as the phone page draws it. Everything stays text. */

function Code({ text, palette }: { text: string; palette: Palette }) {
  return (
    <ScrollView
      horizontal
      style={[styles.code, { backgroundColor: palette.muted, borderColor: palette.hair }]}
      contentContainerStyle={styles.codeContent}
    >
      <Text selectable style={[styles.codeText, { color: palette.tx }]}>
        {text}
      </Text>
    </ScrollView>
  );
}

function Parts({ parts, palette }: { parts: TranscriptPart[]; palette: Palette }) {
  return (
    <>
      {parts.map((part, index) =>
        part.code ? (
          <Code key={index} text={part.text} palette={palette} />
        ) : (
          <Text key={index} selectable style={[styles.text, { color: palette.tx }]}>
            {part.text.trim()}
          </Text>
        ),
      )}
    </>
  );
}

function Tool({
  item,
  palette,
}: {
  item: Extract<TranscriptItem, { kind: 'tool' }>;
  palette: Palette;
}) {
  const [open, setOpen] = useState(false);
  const expandable = !!(item.details || item.result);
  return (
    <View style={[styles.tool, { borderColor: palette.hair2 }]}>
      <Pressable
        disabled={!expandable}
        onPress={() => setOpen(!open)}
        accessibilityRole={expandable ? 'button' : undefined}
        accessibilityState={expandable ? { expanded: open } : undefined}
        style={styles.toolHead}
      >
        <Text style={[styles.toolVerb, { color: palette.tx2 }]}>
          {item.verb || L('ツール', 'Tool')}
        </Text>
        {item.target ? (
          <Text numberOfLines={1} style={[styles.toolTarget, { color: palette.tx }]}>
            {item.target}
          </Text>
        ) : null}
        {expandable ? <Text style={{ color: palette.tx2 }}>{open ? '▾' : '▸'}</Text> : null}
      </Pressable>
      {open && item.details ? <Code text={item.details} palette={palette} /> : null}
      {open && item.result ? (
        <View style={styles.result}>
          <Text style={[styles.small, { color: palette.tx2 }]}>{L('結果', 'Result')}</Text>
          <Code text={item.result} palette={palette} />
        </View>
      ) : null}
    </View>
  );
}

export const TranscriptRow = memo(function TranscriptRow({ item }: { item: TranscriptItem }) {
  const palette = usePalette();
  switch (item.kind) {
    case 'user':
      return (
        <View style={[styles.user, { backgroundColor: palette.muted }]}>
          <Text selectable style={[styles.text, { color: palette.tx }]}>
            {item.text}
          </Text>
        </View>
      );
    case 'agent':
      return (
        <View style={styles.agent}>
          <Parts parts={item.parts} palette={palette} />
        </View>
      );
    case 'tool':
      return <Tool item={item} palette={palette} />;
    case 'request':
      return (
        <Text style={[styles.status, { color: palette.tx2 }]}>
          {`${item.question ? '?' : '🔒'} ${item.text}`}
        </Text>
      );
    case 'error':
      return (
        <Text accessibilityRole="alert" style={[styles.status, { color: palette.error }]}>
          {item.text}
        </Text>
      );
    case 'done': {
      const label =
        item.outcome === 'completed'
          ? L('完了', 'Completed')
          : item.outcome === 'cancelled'
            ? L('停止しました', 'Stopped')
            : L('失敗しました', 'Failed');
      return (
        <View style={styles.done}>
          <Text
            style={[
              styles.doneText,
              {
                color: item.outcome === 'failed' ? palette.error : palette.tx2,
                borderColor: palette.hair2,
              },
            ]}
          >
            {label}
          </Text>
        </View>
      );
    }
    case 'status':
      return <Text style={[styles.status, { color: palette.tx2 }]}>{item.text}</Text>;
  }
});

const styles = StyleSheet.create({
  text: { fontSize: 15.5, lineHeight: 23 },
  small: { fontSize: 12 },
  user: {
    alignSelf: 'flex-end',
    maxWidth: '86%',
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 9,
    marginVertical: 6,
  },
  agent: { gap: 8, marginVertical: 6 },
  code: { borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, maxHeight: 360 },
  codeContent: { padding: 10 },
  codeText: { fontFamily: mono, fontSize: 12.5, lineHeight: 18 },
  tool: {
    borderLeftWidth: 2,
    paddingLeft: 10,
    marginVertical: 3,
    gap: 6,
  },
  toolHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 28 },
  toolVerb: { fontSize: 13, fontWeight: '600' },
  toolTarget: { fontFamily: mono, fontSize: 12.5, flexShrink: 1 },
  result: { gap: 4 },
  status: { fontSize: 13, marginVertical: 4, lineHeight: 19 },
  done: { alignItems: 'center', marginVertical: 8 },
  doneText: {
    fontSize: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    overflow: 'hidden',
  },
});
