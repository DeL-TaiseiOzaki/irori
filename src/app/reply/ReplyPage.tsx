import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../domain/i18n';
import { baseName } from '../../domain/paths';
import { Button, IconButton, Segmented } from '../controls';
import { Dialog } from '../Dialog';
import { HtmlFrame } from '../HtmlFrame';
import { hostEvents } from '../host-events';
import { Icon } from '../Icon';
import { PathBase, PathOpenerContext, ReplyNote, type PathLinkTarget } from '../path-links';
import { CodeBlock } from './CodeBlock';
import { useNear, useShown } from './use-shown';
import './reply-page.css';

const host = window.irori;

/** A page made small in a card, with its name; a press anywhere on it opens it large. */
function Card({
  name,
  title,
  onPress,
  children,
}: {
  name: string;
  title: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <span className="reply-page">
      {children}
      <button type="button" className="reply-page-open" title={title} onClick={onPress}>
        <Icon name="web" size={14} />
        <span>{name}</span>
      </button>
    </span>
  );
}

/** Changes of a vault's files, so that a card follows its page. */
function useChanges(scopeId?: string) {
  const [count, setCount] = useState(0);
  useEffect(
    () =>
      hostEvents.onEvent((event) => {
        if (event.type === 'files' && event.scopeId === scopeId) setCount((n) => n + 1);
      }),
    [scopeId],
  );
  return count;
}

/**
 * A web page a reply links (ADR 105): the page itself as a card, opened on the stage. One
 * of an SSH host that is not connected waits, and connects on a press; one that is not
 * there stays what `children` is.
 */
export function ReplyPage({ link, children }: { link: PathLinkTarget; children: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const near = useNear(place);
  const { found } = useShown(link, near);
  const version = useChanges(found?.state === 'found' ? found.scopeId : undefined);
  const [title, setTitle] = useState('');
  if (found?.state === 'none') return children;
  const name = title || baseName(link.written.path);
  return (
    <div className="reply-shown" ref={place}>
      {found && (
        <Card
          name={name}
          title={
            found.state === 'found'
              ? t(`${found.path} を開く`, `Open ${found.path}`)
              : t(`${link.written.path}（接続して表示）`, `${link.written.path} (connect to show)`)
          }
          onPress={() =>
            found.state === 'found'
              ? link.open({ scopeId: found.scopeId, path: found.path })
              : void host.connectRemoteHost(found.hostId).catch(() => {})
          }
        >
          {found.state === 'found' ? (
            <HtmlFrame
              shape="still"
              scopeId={found.scopeId}
              path={found.path}
              version={version}
              onTitle={setTitle}
            />
          ) : (
            <span className="html-frame still reply-page-wait" />
          )}
        </Card>
      )}
    </div>
  );
}

/**
 * A block of a reply that is a whole page: the page as a card, opened large over the window,
 * with its source behind ページ / ソース, and kept as a file of the vault on a press.
 */
export function PageBlock({ code }: { code: string }) {
  const opener = useContext(PathOpenerContext);
  const base = useContext(PathBase);
  const scopeId = base ?? opener?.agentId;
  const note = useContext(ReplyNote);
  const [title, setTitle] = useState('');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [view, setView] = useState<'page' | 'source'>('page');
  if (!scopeId) return <CodeBlock code={code} info="html" live={false} />;
  const name = title || t('ページ', 'Page');
  const close = () => setOpen(false);
  return (
    <div className="reply-shown">
      <Card name={name} title={t('大きく開く', 'Open large')} onPress={() => setOpen(true)}>
        <HtmlFrame
          shape="still"
          scopeId={scopeId}
          path="page.html"
          text={code}
          onTitle={setTitle}
        />
      </Card>
      {open && (
        <Dialog label={name} className="modal-dialog reply-page-large" onClose={close}>
          <header>
            <strong>{name}</strong>
            <Segmented
              label={t('表示', 'View')}
              value={view}
              onValueChange={setView}
              options={[
                { value: 'page', label: t('ページ', 'Page') },
                { value: 'source', label: t('ソース', 'Source') },
              ]}
            />
            {opener && (
              <Button
                label={t('保存', 'Save')}
                icon={<Icon name="filePlus" size={14} />}
                disabled={saving}
                onClick={() => {
                  setSaving(true);
                  // Whether it was kept or not, the stage says so, which lies under the window.
                  void opener.keepPage({ scopeId, title, text: code, note }).finally(() => {
                    setSaving(false);
                    close();
                  });
                }}
              />
            )}
            <IconButton
              label={t('閉じる', 'Close')}
              title={t('閉じる (Esc)', 'Close (Esc)')}
              icon={<Icon name="close" size={16} />}
              onClick={close}
            />
          </header>
          {view === 'page' ? (
            <HtmlFrame
              shape="fill"
              scopeId={scopeId}
              path="page.html"
              text={code}
              onLeaveFull={close}
              // The stage lies under the window.
              onOpen={(path) => {
                close();
                opener?.open({ scopeId, path });
              }}
            />
          ) : (
            <div className="reply-page-code message-markdown">
              <CodeBlock code={code} info="html" live={false} />
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}
