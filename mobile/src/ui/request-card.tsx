import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  answersOf,
  choose,
  chooseOther,
  emptyDraft,
  takesWords,
  type QuestionDraft,
} from '../core/answers';
import { L } from '../core/i18n';
import type { AgentAnswers, AgentEvent, Question } from '../core/shared';
import { Button } from './kit';
import { mono, usePalette, type Palette } from './theme';
import { messageOf, useToast } from './toast';

/*
 * A permission request or a question an agent waits on, answered from here as
 * from the desktop's window: allow once or deny, or the answers to its questions.
 */

function Choice(props: {
  label: string;
  description?: string;
  multiple?: boolean;
  chosen: boolean;
  onPress: () => void;
  palette: Palette;
}) {
  const { palette } = props;
  return (
    <Pressable
      accessibilityRole={props.multiple ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: props.chosen }}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.choice,
        {
          borderColor: props.chosen ? palette.solid : palette.hair2,
          backgroundColor: pressed ? palette.muted : palette.panel,
        },
      ]}
    >
      <View
        style={[
          props.multiple ? styles.box : styles.radio,
          { borderColor: props.chosen ? palette.solid : palette.hair2 },
          props.chosen && { backgroundColor: palette.solid },
        ]}
      />
      <View style={styles.choiceText}>
        <Text style={[styles.choiceLabel, { color: palette.tx }]}>{props.label}</Text>
        {props.description ? (
          <Text style={[styles.choiceDescription, { color: palette.tx2 }]}>
            {props.description}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function QuestionField(props: {
  question: Question;
  draft: QuestionDraft;
  /** Changes the latest draft, which may be newer than the one rendered. */
  onChange: (change: (draft: QuestionDraft) => QuestionDraft) => void;
  palette: Palette;
}) {
  const { question, draft, palette } = props;
  const toOther = (current: QuestionDraft) =>
    takesWords(question, current) ? current : chooseOther(question, current);
  const options = question.options ?? [];
  return (
    <View style={styles.question} accessibilityLabel={question.title}>
      <Text style={[styles.questionTitle, { color: palette.tx }]}>
        {question.header ? `${question.header} · ${question.title}` : question.title}
      </Text>
      {options.map((option) => (
        <Choice
          key={option.label}
          label={option.label}
          description={option.description}
          multiple={question.multiple}
          chosen={draft.chosen.includes(option.label)}
          onPress={() => props.onChange((current) => choose(question, current, option.label))}
          palette={palette}
        />
      ))}
      {question.other && options.length ? (
        <Choice
          label={L('その他', 'Other')}
          multiple={question.multiple}
          chosen={draft.other}
          onPress={() => props.onChange((current) => chooseOther(question, current))}
          palette={palette}
        />
      ) : null}
      {!options.length || question.other ? (
        <TextInput
          value={draft.own}
          // Writing here is choosing "other", as the desktop's form reads it.
          onChangeText={(own) => props.onChange((current) => ({ ...toOther(current), own }))}
          onFocus={() => props.onChange(toOther)}
          placeholder={options.length ? L('その他の回答', 'Other answer') : L('回答', 'Answer')}
          placeholderTextColor={palette.tx2}
          accessibilityLabel={question.title}
          secureTextEntry={question.secret}
          autoComplete="off"
          multiline={question.multiline}
          style={[
            styles.own,
            question.multiline && { minHeight: 72, textAlignVertical: 'top' },
            { color: palette.tx, borderColor: palette.hair2, backgroundColor: palette.panel },
          ]}
        />
      ) : null}
    </View>
  );
}

export function RequestCard(props: {
  event: AgentEvent;
  onRespond: (allow: boolean, answers?: AgentAnswers) => Promise<void>;
}) {
  const palette = usePalette();
  const toast = useToast();
  const { event } = props;
  const questions = event.questions;
  const [drafts, setDrafts] = useState<QuestionDraft[]>(() => (questions ?? []).map(emptyDraft));
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const respond = async (allow: boolean) => {
    setBusy(true);
    try {
      await props.onRespond(allow, allow && questions ? answersOf(questions, drafts) : undefined);
    } catch (error) {
      toast(messageOf(error));
      setBusy(false);
    }
  };
  return (
    <View
      accessibilityLabel={
        questions
          ? L('エージェントからの質問', 'Question from the agent')
          : L('許可の要求', 'Permission request')
      }
      style={[
        styles.card,
        questions
          ? { backgroundColor: palette.panel, borderColor: palette.hair2 }
          : { backgroundColor: palette.warn, borderColor: palette.warnLine },
      ]}
    >
      <Text style={[styles.title, { color: palette.tx }]}>{event.text}</Text>
      {questions?.map((question, index) => (
        <QuestionField
          key={question.id}
          question={question}
          draft={drafts[index] ?? emptyDraft()}
          onChange={(change) =>
            setDrafts((all) => all.map((item, at) => (at === index ? change(item) : item)))
          }
          palette={palette}
        />
      ))}
      {event.details ? (
        <View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: details }}
            onPress={() => setDetails(!details)}
            style={styles.detailsHead}
          >
            <Text style={{ color: palette.tx2 }}>
              {`${details ? '▾' : '▸'} ${L('操作の詳細', 'Operation details')}`}
            </Text>
          </Pressable>
          {details ? (
            <Text
              selectable
              style={[styles.details, { color: palette.tx, backgroundColor: palette.muted }]}
            >
              {event.details}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={styles.actions}>
        <Button
          label={questions ? L('回答しない', 'Decline') : L('拒否', 'Deny')}
          onPress={() => void respond(false)}
          disabled={busy}
          style={styles.action}
          testID="request-deny"
        />
        <Button
          kind="primary"
          label={questions ? L('回答する', 'Answer') : L('今回のみ許可', 'Allow this time')}
          onPress={() => void respond(true)}
          disabled={busy}
          style={styles.action}
          testID="request-allow"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 10 },
  title: { fontSize: 15, fontWeight: '600', lineHeight: 21 },
  question: { gap: 6 },
  questionTitle: { fontSize: 14, fontWeight: '600' },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5 },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1.5 },
  choiceText: { flex: 1, gap: 2 },
  choiceLabel: { fontSize: 15, fontWeight: '600' },
  choiceDescription: { fontSize: 13 },
  own: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
  },
  detailsHead: { paddingVertical: 4 },
  details: { fontFamily: mono, fontSize: 12, padding: 8, borderRadius: 8, marginTop: 4 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1 },
});
