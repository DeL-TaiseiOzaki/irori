import { useImperativeHandle, useRef, useState, type ComponentProps, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { Editor, type EditorHandle } from '../editor/Editor';
import type { VersionTaken } from '../editor/own-undo';
import {
  blankLinesAfterHead,
  frontmatterHead,
  joinPage,
  splitPage,
  stampLastChange,
  type PageProperties as Declared,
} from '../domain/properties';
import { PageProperties, type PropertiesHandle } from './PageProperties';
import { baseName } from '../domain/paths';

export interface PageEditorHandle extends Omit<EditorHandle, 'replaceSourceHead' | 'take'> {
  /** Puts another version of the file in the editor that is there, as `EditorHandle.take`. */
  take(text: string, how?: VersionTaken): boolean;
  /**
   * Names the person as the last to change the page, in the editor's own text,
   * and returns the text to save. Undefined when nothing is to be stamped.
   */
  stamp?(): string | undefined;
  /** Shows the page's frontmatter as YAML. */
  editYaml(): void;
}

/** A page's frontmatter and body; the blank lines between stay with the first, as they are. */
function pageParts(text: string) {
  const whole = splitPage(text);
  const gap = blankLinesAfterHead(whole);
  return { ...whole, head: whole.head + gap, body: whole.body.slice(gap.length), gap };
}

/**
 * The note editor, with a knowledge page's properties above its body (ADR 015).
 * In the rich view the frontmatter is held here and the editor edits only the
 * body; any other file stays whole in the editor. Either way `getText` is the
 * whole file, byte for byte when nothing changed.
 */
export function PageEditor({
  ref,
  page,
  properties,
  text,
  mode,
  onChange,
  searchTarget,
  onSearchResult,
  filename,
  scopeId,
  readOnly = false,
  ...rest
}: Omit<ComponentProps<typeof Editor>, 'ref' | 'restorePosition'> & {
  ref?: Ref<PageEditorHandle>;
  /** Whether this file is a knowledge page that shows properties. */
  page: boolean;
  /** Undefined while they are read. */
  properties: Declared | null | undefined;
  /** The knowledge base the page is in, for picking what a relation points at. */
  scopeId?: string;
}) {
  const inner = useRef<EditorHandle>(null);
  const shown = useRef<PropertiesHandle>(null);
  // Split once: only the first text is used, and a long page is not split on every keystroke.
  const [initialPage] = useState(() => pageParts(text));
  const initial = useRef(initialPage);
  const splits = ({ bom, head }: typeof initialPage) => page && mode === 'rich' && !(bom && !head);
  const split = splits(initial.current);
  const head = useRef(split ? initial.current.head : '');
  const [yaml, setYaml] = useState(split ? initial.current.yaml : undefined);
  const declared = useRef(properties);
  declared.current = properties;
  const change = useRef(onChange);
  change.current = onChange;
  const joined = (body: string) =>
    joinPage({ head: head.current, newline: initial.current.newline }, body);
  /** The lines of the file above the first word of its body. */
  const headLines = () => joined('-').split('\n').length - 1;
  const inHead = !!searchTarget && split && searchTarget.line <= headLines();
  // While the properties show a search result, what is selected there keeps the focus.
  const headShown = useRef(inHead);

  const whole = () => {
    const body = inner.current?.getText() ?? (split ? initial.current.body : text);
    return split ? joined(body) : body;
  };
  function setHeadYaml(next: string | undefined) {
    head.current =
      next === undefined
        ? initial.current.bom
        : frontmatterHead(next, initial.current.newline, initial.current.bom) + initial.current.gap;
    setYaml(next);
    change.current(whole());
  }
  useImperativeHandle(
    ref,
    () => ({
      getText: whole,
      focusSourceLine: (line) => inner.current?.focusSourceLine(line) ?? false,
      // Lines count from the top of the file; in the rich view the editor holds only the body.
      selection: () => {
        const selected = inner.current?.selection();
        return selected?.line ? { ...selected, line: selected.line + headLines() } : selected;
      },
      reveal: (quote, line) =>
        inner.current?.reveal(quote, line && line > headLines() ? line - headLines() : undefined) ??
        false,
      focus: (atEnd) => headShown.current || (inner.current?.focus(atEnd) ?? false),
      editYaml: () => shown.current?.editYaml(),
      take: (text, how) => {
        if (!inner.current) return false;
        const parts = pageParts(text);
        // A BOM before a page without frontmatter stays with the body; no head is added there.
        if (splits(parts) !== split) return false;
        if (!split) return inner.current.take(text, how);
        return inner.current.take(parts.body, how, () => {
          initial.current = parts;
          head.current = parts.head;
          // Drawn with the text, so the line being read keeps its place under the properties.
          flushSync(() => setYaml(parts.yaml));
        });
      },
      stamp: () => {
        const current = declared.current;
        if (!page || readOnly || !current?.declaration || !current.actor) return undefined;
        const before = whole();
        const after = stampLastChange(before, current.declaration, current.actor, new Date());
        if (after === before) return before;
        const next = splitPage(after);
        if (!split) {
          if (mode !== 'source' || !inner.current) return before;
          inner.current.replaceSourceHead(splitPage(before).head, next.head);
          return inner.current.getText();
        }
        head.current = next.head + blankLinesAfterHead(next);
        setYaml(next.yaml);
        change.current(after);
        return after;
      },
    }),
    [page, mode, readOnly, split],
  );

  const editor = (
    <Editor
      {...rest}
      ref={inner}
      text={split ? initial.current.body : text}
      mode={mode}
      filename={filename}
      readOnly={readOnly}
      onChange={(body) => change.current(split ? joined(body) : body)}
      restorePosition={!searchTarget}
      searchTarget={
        split && searchTarget && !inHead
          ? { ...searchTarget, line: searchTarget.line - headLines() }
          : inHead
            ? undefined
            : searchTarget
      }
      onSearchResult={onSearchResult}
    />
  );
  if (!split) return editor;
  return (
    <>
      <PageProperties
        handle={shown}
        yaml={yaml}
        declared={properties}
        readOnly={readOnly}
        fileName={baseName(filename ?? '')}
        scopeId={scopeId}
        path={filename}
        onChange={setHeadYaml}
        // A result in the frontmatter is shown there; its YAML starts at the second line.
        searchTarget={inHead ? { ...searchTarget, line: searchTarget.line - 1 } : undefined}
        onSearchResult={(shown) => {
          headShown.current = !!shown;
          onSearchResult?.(shown);
        }}
        onJumpLeft={() => {
          headShown.current = false;
          rest.onJumpLeft?.();
        }}
      />
      {editor}
    </>
  );
}
