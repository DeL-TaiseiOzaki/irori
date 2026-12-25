import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import { t } from '../domain/i18n';
import type { RenamedLayer, Space, VaultSettingsChange, VaultSettingsField } from '../domain/types';
import { errorText } from './ErrorMessage';
import { FieldProblem, type FieldCheck } from './FieldProblem';
import { Icon } from './Icon';

const host = window.irori;

/**
 * Applies each change of a vault's settings as it is made (ADR 107): one at a time, each
 * whole or not at all, on the vault as the one before it left it. `row` is where the
 * change was asked: its ✓ shows there, or what stopped it. One that fails after the sheet
 * was closed goes to `onError`.
 */
export function useVaultApply(
  space: Space,
  onSaved: (space: Space, renamed: RenamedLayer[]) => void,
  onError: (error: Error) => void,
) {
  const latest = useRef(space);
  useLayoutEffect(() => void (latest.current = space), [space]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [done, setDone] = useState<{ row: string }>();
  const [failed, setFailed] = useState<{ row: string; text: string }>();
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => void (closed.current = true);
  }, []);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(undefined), 2000);
    return () => clearTimeout(timer);
  }, [done]);
  /** `work` resolves whether it was saved. */
  function run(row: string, work: () => Promise<boolean>): Promise<boolean> {
    const next = queue.current.then(async () => {
      setFailed((now) => (now?.row === row ? undefined : now));
      setDone(undefined);
      try {
        const saved = await work();
        if (saved) setDone({ row });
        return saved;
      } catch (error) {
        if (closed.current) onError(Error(`${latest.current.name} — ${errorText(error)}`));
        else setFailed({ row, text: errorText(error) });
        return false;
      }
    });
    queue.current = next;
    return next;
  }
  return {
    run,
    closed: () => closed.current,
    /** A change of the vault's own declaration and folders; `refused` is a value of one field. */
    save(
      row: string,
      change: (space: Space) => VaultSettingsChange | Promise<VaultSettingsChange>,
      refused?: (field: VaultSettingsField, text: string) => void,
    ) {
      return run(row, async () => {
        const { scopeId } = latest.current;
        const saved = await host.saveVaultSettings(scopeId, await change(latest.current));
        if ('refused' in saved) {
          if (!refused || closed.current) throw Error(saved.refused);
          refused(saved.field, saved.refused);
          return false;
        }
        latest.current = saved.space;
        onSaved(saved.space, saved.renamed);
        return true;
      });
    },
    /** The row's ✓, for a moment after it was saved. */
    mark: (row: string) =>
      done?.row === row && <Icon name="check" size={13} strokeWidth={2.6} className="saved-mark" />,
    saved: (row: string) => done?.row === row,
    /** What stopped the row's change. */
    problem: (row: string) =>
      failed?.row === row && <FieldProblem id={`vault-setting-${row}`} text={failed.text} />,
    /** Said once for what was saved, whichever row. */
    announce: (
      <span className="sr-only" role="status">
        {done ? t('保存しました', 'Saved') : ''}
      </span>
    ),
  };
}
export type VaultApply = ReturnType<typeof useVaultApply>;

/**
 * Text fields that are saved when they are left or Enter is pressed. What is typed stands
 * in its field until it is saved; Escape takes it back, and closing drops what could not be
 * saved. `before` is what stood there when the sheet was last closed.
 */
export function useTypedFields(before: Record<string, string> = {}) {
  const [typed, setTyped] = useState(before);
  // What was asked to be saved: leaving a field right after Enter does not ask twice.
  const sent = useRef<Record<string, string>>({});
  const drop = (row: string, text?: string) => {
    delete sent.current[row];
    setTyped((now) => {
      if (now[row] === undefined || (text !== undefined && now[row] !== text)) return now;
      const next = { ...now };
      delete next[row];
      return next;
    });
  };
  return {
    typed,
    drop,
    value: (row: string, kept: string) => typed[row] ?? kept,
    /**
     * What an input takes. `commit` says whether the text was saved, or `false` at once
     * for one that cannot be; `check` is the field's own, and `enter` says what is wrong
     * of it when Enter asks. `back` takes back what was said of the text.
     */
    field(
      row: string,
      {
        kept,
        commit,
        check,
        enter,
        back,
      }: {
        kept: string;
        commit?: (text: string) => Promise<boolean> | false;
        check?: FieldCheck;
        enter?: () => void;
        back?: () => void;
      },
    ) {
      const send = () => {
        const text = typed[row];
        if (text === undefined || !commit || sent.current[row] === text) return;
        if (text === kept) return drop(row);
        sent.current[row] = text;
        const saved = commit(text);
        if (!saved) return void delete sent.current[row];
        void saved.then((went) => {
          if (went) drop(row, text);
          else delete sent.current[row];
        });
      };
      return {
        ...check?.attributes,
        value: typed[row] ?? kept,
        onChange: (event: ChangeEvent<HTMLInputElement>) => {
          const { value } = event.target;
          setTyped((now) => ({ ...now, [row]: value }));
        },
        onBlur: (event: FocusEvent<HTMLInputElement>) => {
          check?.attributes.onBlur(event);
          // Going to another window leaves the focus where it is.
          if (document.activeElement !== event.currentTarget) send();
        },
        onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            enter?.();
            send();
          } else if (event.key === 'Escape' && typed[row] !== undefined) {
            // The sheet stays: the press is the field's.
            event.preventDefault();
            event.stopPropagation();
            drop(row);
            back?.();
          }
        },
      };
    },
  };
}
export type TypedFields = ReturnType<typeof useTypedFields>;
