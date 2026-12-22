import { createContext, memo, useContext, useState, type ReactNode } from 'react';
import { t } from '../domain/i18n';
import { webAddress } from '../domain/links';
import type { PathRoot, PathTarget } from '../domain/path-links';
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isAbsolute, writtenPath } from '../domain/path-links';
import { errorText } from './ErrorMessage';
import { usePathTarget, type PathLinkTarget } from './path-links';

const host = window.irori;

/** Inline code inside a link is part of that link, not a second one. */
const InLink = createContext(false);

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

// Assistant replies are Markdown, and they are untrusted text. react-markdown
// builds React elements and never injects raw HTML. The overrides keep what is
// left under control: a link is handed to the host, which opens ordinary web
// addresses in the user's browser and refuses every other scheme, and an image
// becomes its description rather than a request the reply gets to make. A link
// or inline code naming a file of a vault in the workspace opens that file on
// the stage, as Claude Code and Codex do in VS Code.
function markdownComponents(onError: (error: unknown) => void): Components {
  return {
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
    img: ({ alt, src }) => <span className="message-image">{alt || String(src ?? '')}</span>,
  };
}

/** A file's path (`C:\x.md`, `file:///x.md`) reaches the link as written; anything else is sanitised. */
function urlTransform(url: string, key: string) {
  return key === 'href' && writtenPath(url, 'href') ? url : defaultUrlTransform(url);
}

export const AgentMarkdown = memo(function AgentMarkdown({ text }: { text: string }) {
  const [error, setError] = useState('');
  const [components] = useState(() => markdownComponents((value) => setError(errorText(value))));
  return (
    <div className="message-markdown">
      <Markdown remarkPlugins={[remarkGfm]} components={components} urlTransform={urlTransform}>
        {text}
      </Markdown>
      {error && (
        <p className="message-link-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
});
