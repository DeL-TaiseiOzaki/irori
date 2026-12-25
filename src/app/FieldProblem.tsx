import { useId, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react';

/** What a form says of one of its fields: what the field takes, and what stands under it. */
export interface FieldCheck {
  attributes: {
    'aria-invalid'?: true;
    'aria-describedby'?: string;
    onInput: () => void;
    onBlur: (event: FocusEvent<HTMLElement>) => void;
  };
  note: ReactNode;
}

/** The words, in the danger colour. Their field names them (`aria-describedby`). */
export function FieldProblem({ id, text }: { id: string; text: string }) {
  return (
    <small id={id} className="field-problem" role="alert">
      {text}
    </small>
  );
}

/** `null` while a value is still being checked: nothing is said of it yet. */
type Problems<Field extends string> = Partial<Record<Field, string | null>>;

/**
 * The one rule for what is wrong with a form's fields. `problems` is what is wrong with each
 * value now. A field says so once the person has typed in it and left it, or pressed the
 * primary button (`pass`): not while they are typing, nor of a field they did not touch. What
 * the host refused stands the same way (`refuse`) until its field changes. Either goes as
 * soon as the value is right.
 */
export function useFieldProblems<Field extends string>(
  problems: Problems<Field>,
  {
    busy = false,
    opened,
  }: {
    /** The form waits for an answer, its fields disabled: the focus moves after it. */
    busy?: boolean;
    /** The fields that came wrong, once the values are read: these say so from the start. */
    opened?: readonly Field[];
  } = {},
) {
  const prefix = useId();
  const [told, setTold] = useState<ReadonlySet<Field>>(() => new Set(opened));
  const [read, setRead] = useState(!!opened);
  const [refused, setRefused] = useState<{ field: Field; text: string }>();
  const typed = useRef(new Set<Field>());
  const seeking = useRef(false);
  if (opened && !read) {
    setRead(true);
    setTold(new Set([...told, ...opened]));
  } else {
    // A value put right is no longer one that was left wrong.
    const wrong = [...told].filter(
      (field) => problems[field] !== '' && problems[field] !== undefined,
    );
    if (wrong.length < told.size) setTold(new Set(wrong));
  }
  // What stops the form takes the focus to its field, with the words in view.
  useLayoutEffect(() => {
    if (busy || !seeking.current) return;
    seeking.current = false;
    const field = document.querySelector<HTMLElement>(`[aria-describedby^="${prefix}-"]`);
    const words = field && document.getElementById(field.getAttribute('aria-describedby')!);
    field?.focus();
    words?.scrollIntoView({ block: 'nearest' });
  });
  const changed = (field: Field) => setRefused((now) => (now?.field === field ? undefined : now));
  return {
    check(field: Field): FieldCheck {
      const text = refused?.field === field ? refused.text : told.has(field) && problems[field];
      const id = `${prefix}-${field}`;
      return {
        attributes: {
          ...(text && { 'aria-invalid': true, 'aria-describedby': id }),
          onInput: () => {
            typed.current.add(field);
            changed(field);
          },
          onBlur: ({ currentTarget }) => {
            // Going to another window leaves the focus where it is.
            if (document.activeElement === currentTarget || !typed.current.delete(field)) return;
            const tell = () => setTold((all) => new Set(all).add(field));
            // The words move what is under them: a press that left the field lands first.
            if (document.querySelector(':active'))
              window.addEventListener('pointerup', () => setTimeout(tell), { once: true });
            else tell();
          },
        },
        note: text && <FieldProblem id={id} text={text} />,
      };
    },
    /** Whether nothing stops the form. What does is said, and the first of it takes the focus. */
    pass(stops: Problems<Field> = problems) {
      const wrong = (Object.keys(stops) as Field[]).filter((field) => stops[field]);
      if (!wrong.length) return true;
      setTold(new Set([...told, ...wrong]));
      seeking.current = true;
      return false;
    },
    /** What the host says of a field; `focus` false leaves the person where they are. */
    refuse(field: Field, text: string, { focus = true } = {}) {
      setRefused({ field, text });
      seeking.current = focus;
      return true;
    },
    /** A field changed otherwise than by typing in it. */
    changed,
    /** A value chosen whole, in the folder dialog say: what is wrong with it is said at once. */
    chosen(field: Field) {
      changed(field);
      setTold((all) => new Set(all).add(field));
    },
    /** The form asks for something else: nothing is said until it is answered. */
    restart() {
      typed.current.clear();
      setTold(new Set());
      setRefused(undefined);
    },
  };
}
