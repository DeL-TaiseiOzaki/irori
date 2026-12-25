import { createContext, memo, useContext, useMemo, useState, type ReactNode } from 'react';
import { t } from '../domain/i18n';
import { webAddress } from '../domain/links';
import type { PathRoot, PathTarget } from '../domain/path-links';
import Markdown, { defaultUrlTransform, type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isAbsolute, writtenPath } from '../domain/path-links';
import {
  mathParts,
  takeMath,
  withMathSource,
  type ReplyMath as Formula,
} from '../domain/reply-math';
import { placeShown, wholePage } from '../domain/reply-shown';
import { htmlPreviewPattern } from '../domain/viewers';
import { errorText } from './ErrorMessage';
import { usePathTarget, type PathLinkTarget } from './path-links';
import { CodeBlock } from './reply/CodeBlock';
import { ReplyImage } from './reply/ReplyImage';
import { ReplyMath } from './reply/ReplyMath';
import { PageBlock, ReplyPage } from './reply/ReplyPage';

const host = window.irori;

type HastElement = NonNullable<ExtraProps['node']>;

/** Inline code inside a link is part of that link, not a second one. */
const InLink = createContext(false);
/** Whether the reply is still arriving, so its last block may be half of one. */
const Live = createContext(false);

/**
 * A path the reply names, opened on the stage as the explorer would open it.
 * The host finds the file when it is clicked, where the writer works first
 * (ADR 044); a name in several places offers each of them.
 */
function PathLink({
  link,
  onError,
  children,
}: {
  link: PathLinkTarget;
  onError: (error: unknown) => void;
  children: ReactNode;
}) {
  const [choices, setChoices] = useState<PathTarget[]>([]);
  const [vaults, setVaults] = useState<PathRoot[]>([]);
  const [finding, setFinding] = useState(false);
  const { written } = link;
  const where = (target: PathTarget) => `${link.name(target.scopeId)}: ${target.path}`;
  async function find(from?: string) {
    if (finding) return;
    onError('');
    setFinding(true);
    setChoices([]);
    setVaults([]);
    try {
      const found = await link.find(from);
      if (found.length === 1) return link.open(found[0]);
      if (found.length) return setChoices(found);
      // A path the irori agent relays may have lost the vault's name. Send
      // it only to the host the person chooses, never to every SSH host.
      const candidates = from ? [] : link.searchIn();
      if (candidates.length) return setVaults(candidates);
      onError(
        isAbsolute(written.path)
          ? t(
              `${written.path} が見つかりません。irori が開くのは vault とその接続先・作業フォルダ、irori agent のフォルダの中のファイルです。`,
              `${written.path} was not found. irori opens files inside the vaults, their connected and work folders, and the irori agent's folder.`,
            )
          : t(`${written.path} が見つかりません。`, `${written.path} was not found.`),
      );
    } catch (error) {
      onError(error);
    } finally {
      setFinding(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="message-link path-link"
        title={
          link.target
            ? where(link.target)
            : written.line
              ? `${written.path}:${written.line}`
              : written.path
        }
        aria-busy={finding || undefined}
        onClick={() => void find()}
      >
        <InLink.Provider value={true}>{children}</InLink.Provider>
      </button>
      {vaults.length > 0 && (
        <span
          className="path-choices"
          role="group"
          aria-label={t('SSH ホストで探す', 'Search on an SSH host')}
        >
          {vaults.map(({ scopeId, host }) => {
            const name = `${link.name(scopeId)} (${host?.name})`;
            return (
              <button
                key={scopeId}
                type="button"
                className="message-link path-link"
                onClick={() => void find(scopeId)}
              >
                {t(`${name} で探す`, `Search in ${name}`)}
              </button>
            );
          })}
        </span>
      )}
      {choices.length > 0 && (
        <span className="path-choices" role="group" aria-label={t('開くファイル', 'File to open')}>
          {choices.map((choice) => (
            <button
              key={`${choice.scopeId}/${choice.path}`}
              type="button"
              className="message-link path-link"
              onClick={() => {
                setChoices([]);
                link.open(choice);
              }}
            >
              {where(choice)}
            </button>
          ))}
        </span>
      )}
    </>
  );
}

function Link({
  href,
  children,
  onError,
}: {
  href?: string;
  children: ReactNode;
  onError: (error: unknown) => void;
}) {
  const path = usePathTarget(href, 'href');
  if (path)
    return (
      <PathLink link={path} onError={onError}>
        {children}
      </PathLink>
    );
  // Only a web address can be opened; any other destination (`mailto:`, `~/x`,
  // a folder, `#heading`) keeps its words without being a link that fails.
  const address = href ? webAddress(href) : undefined;
  if (!address)
    return (
      <span className="message-link-text" title={href || undefined}>
        <InLink.Provider value={true}>{children}</InLink.Provider>
      </span>
    );
  return (
    <a
      className="message-link"
      href={address.href}
      title={address.href}
      onClick={(event) => {
        event.preventDefault();
        void host.openUrl(address.href).catch(onError);
      }}
    >
      <InLink.Provider value={true}>{children}</InLink.Provider>
    </a>
  );
}

function Code({
  className,
  children,
  onError,
}: {
  className?: string;
  children?: ReactNode;
  onError: (error: unknown) => void;
}) {
  const inLink = useContext(InLink);
  // A code block's text ends with its line break; only inline code may be a path.
  const text = typeof children === 'string' && !className && !inLink ? children : undefined;
  const path = usePathTarget(text?.includes('\n') ? undefined : text, 'code');
  const code = <code className={className}>{children}</code>;
  return path ? (
    <PathLink link={path} onError={onError}>
      {code}
    </PathLink>
  ) : (
    code
  );
}

/** A fenced or indented block of code, from the text its element holds. */
function Block({ node, children }: { node?: HastElement; children?: ReactNode }) {
  const live = useContext(Live);
  const code = node?.children[0];
  const text = code?.type === 'element' ? code.children[0] : undefined;
  if (code?.type !== 'element' || (text && text.type !== 'text')) return <pre>{children}</pre>;
  const named = code.properties.className;
  const source = (text?.value ?? '').replace(/\n$/, '');
  const info = String((Array.isArray(named) && named[0]) || '').replace(/^language-/, '');
  // A block still being written is code; a finished page is drawn.
  if (!live && /^html?$/i.test(info) && wholePage(source)) return <PageBlock code={source} />;
  return <CodeBlock code={source} info={info} live={live} />;
}

/** A picture or page a reply links that is drawn where it is linked, or after its paragraph. */
function Shown({
  value,
  kind,
  alone,
  children,
}: {
  value: string;
  kind: 'href' | 'code';
  /** It stood alone, so `children` is its paragraph, kept when nothing can be drawn. */
  alone?: string;
  children?: ReactNode;
}) {
  const link = usePathTarget(value, kind);
  const otherwise = alone ? children : null;
  if (!link) return otherwise;
  if (htmlPreviewPattern.test(link.written.path))
    return <ReplyPage link={link}>{otherwise}</ReplyPage>;
  return (
    <div className="reply-shown">
      <ReplyImage key={link.written.path} link={link} alt="" plain={false}>
        {otherwise}
      </ReplyImage>
    </div>
  );
}

/**
 * An image the reply shows. A file of the workspace's vaults is drawn where it
 * stands. An address on the web is only linked: drawing it would let a reply,
 * or a page the agent read, send a request from this device (ADR 004).
 */
function Image({
  src = '',
  alt = '',
  onError,
}: {
  src?: string;
  alt?: string;
  onError: (error: unknown) => void;
}) {
  const inLink = useContext(InLink);
  const path = usePathTarget(src, 'href');
  const words = <span className="message-image">{alt || src}</span>;
  if (path && !inLink && htmlPreviewPattern.test(path.written.path))
    return (
      <ReplyPage link={path}>
        <PathLink link={path} onError={onError}>
          {words}
        </PathLink>
      </ReplyPage>
    );
  if (path)
    return (
      <ReplyImage key={path.written.path} link={path} alt={alt} plain={inLink}>
        {inLink ? (
          words
        ) : (
          <PathLink link={path} onError={onError}>
            {words}
          </PathLink>
        )}
      </ReplyImage>
    );
  if (inLink) return words;
  return (
    <Link href={src} onError={onError}>
      {words}
    </Link>
  );
}

/** A node of the reply's syntax tree, as far as placing its formulas needs. */
interface TreeNode {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  alt?: string | null;
  children?: TreeNode[];
  data?: Record<string, unknown>;
}

/** Puts each formula where its mark stands; a mark in code or an address is written out again. */
function placeMath(node: TreeNode, math: Formula[]) {
  for (const key of ['url', 'title', 'alt'] as const) {
    const value = node[key];
    if (value) node[key] = withMathSource(value, math);
  }
  if (node.type !== 'text' && node.value) node.value = withMathSource(node.value, math);
  node.children = node.children?.flatMap((child): TreeNode[] => {
    if (child.type !== 'text') {
      placeMath(child, math);
      return [child];
    }
    return mathParts(child.value!, math).map((part) =>
      typeof part === 'string'
        ? { type: 'text', value: part }
        : {
            type: 'replyMath',
            data: {
              hName: 'reply-math',
              hProperties: { tex: part.tex, source: part.source, apart: part.display ? 'yes' : '' },
            },
          },
    );
  });
}

const wordsOf = (node: HastElement['children'][number]): string =>
  node.type === 'text' ? node.value : 'children' in node ? node.children.map(wordsOf).join('') : '';
/**
 * Whether a table's cell holds a sentence of Japanese. It may break between any two of its
 * characters, so a narrow table would fold it to one or two a line where a word would hold.
 */
const longJapanese = (node?: HastElement) => {
  const words = node ? wordsOf(node).trim() : '';
  return words.length > 9 && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(words);
};

// Assistant replies are Markdown, and they are untrusted text. react-markdown
// builds React elements and never injects raw HTML. The overrides keep what is
// left under control: a link is handed to the host, which opens ordinary web
// addresses in the user's browser and refuses every other scheme, and an image
// is a file the host reads from a vault, never a request the reply gets to make.
// A link or inline code naming a file of a vault in the workspace opens that file
// on the stage, as Claude Code and Codex do in VS Code.
function markdownComponents(onError: (error: unknown) => void): Components {
  const components = {
    a: ({ href, children }) => (
      <Link href={href} onError={onError}>
        {children}
      </Link>
    ),
    code: ({ className, children }) => (
      <Code className={className} onError={onError}>
        {children}
      </Code>
    ),
    pre: Block,
    img: ({ alt, src }) => (
      <Image alt={alt} src={typeof src === 'string' ? src : ''} onError={onError} />
    ),
    table: ({ children }) => (
      <div className="reply-table">
        <table>{children}</table>
      </div>
    ),
    td: ({ node, ...props }) => (
      <td {...props} className={longJapanese(node) ? 'long' : undefined} />
    ),
    'reply-math': ({ tex, source, apart }: { tex: string; source: string; apart?: string }) => (
      <ReplyMath tex={tex} source={source} display={!!apart} />
    ),
    'reply-shown': Shown,
  } satisfies Components & Record<'reply-math' | 'reply-shown', unknown>;
  return components as Components;
}

/** A file's path (`C:\x.md`, `file:///x.md`) reaches the link or the image as written; anything else is sanitised. */
function urlTransform(url: string, key: string) {
  return (key === 'href' || key === 'src') && writtenPath(url, 'href')
    ? url
    : defaultUrlTransform(url);
}

/** An agent's reply. `live`: it is still arriving. */
export const AgentMarkdown = memo(function AgentMarkdown({
  text,
  live = false,
}: {
  text: string;
  live?: boolean;
}) {
  const [error, setError] = useState('');
  const [components] = useState(() => markdownComponents((value) => setError(errorText(value))));
  const reply = useMemo(() => {
    const { text: marked, math } = takeMath(text, live);
    return {
      marked,
      plugins: [
        remarkGfm,
        () => (tree: TreeNode) => placeShown(tree),
        ...(math.length ? [() => (tree: TreeNode) => placeMath(tree, math)] : []),
      ],
    };
  }, [text, live]);
  return (
    <div className="message-markdown">
      <Live.Provider value={live}>
        <Markdown remarkPlugins={reply.plugins} components={components} urlTransform={urlTransform}>
          {reply.marked}
        </Markdown>
      </Live.Provider>
      {error && (
        <p className="message-link-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
});
