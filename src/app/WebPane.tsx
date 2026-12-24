import { useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu';
import { t } from '../domain/i18n';
import {
  webDestination,
  webTabLimit,
  webTabName,
  type WebCapture,
  type WebTab,
} from '../domain/web-pages';
import { Button, IconButton } from './controls';
import { Icon } from './Icon';
import { useLanguage } from './useLanguage';
import {
  closeWebPage,
  goBack,
  goForward,
  goTo,
  mountPage,
  openWebPage,
  pageState,
  reloadPage,
  reloadPages,
  restoreWebPages,
  showWebPage,
  shownPageId,
  stopPage,
  useWebPages,
} from './web-pages';
import './web-pages.css';

const host = window.irori;

/** What a page hands to an agent's instruction: files to attach, or words for its box. */
export interface Handed {
  text?: string;
  files?: File[];
}

function PageTabs({ tabs, on }: { tabs: WebTab[]; on?: string }) {
  return (
    <div className="stage-tabs focused">
      <div
        className="stage-tab-list"
        role="tablist"
        aria-label={t('開いているページ', 'Open pages')}
      >
        {tabs.map((tab) => {
          const name = webTabName(tab) || t('新しいページ', 'New page');
          const current = tab.id === on;
          return (
            <div key={tab.id} className={`stage-tab${current ? ' current' : ''}`}>
              <button
                role="tab"
                aria-selected={current}
                title={tab.url ? `${name}\n${tab.url}` : name}
                onClick={() => showWebPage(tab.id)}
              >
                <span>{name}</span>
              </button>
              <button
                className="stage-tab-close"
                aria-label={t(`${name} のタブを閉じる`, `Close the ${name} tab`)}
                title={t(`${name} のタブを閉じる`, `Close the ${name} tab`)}
                onClick={() => closeWebPage(tab.id)}
              >
                <Icon name="close" size={11} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The window's web pages (ADR 100): their tabs, the address and what hands a page to the
 * agent beside it. The pages themselves are drawn by `WebPagesLayer` over the space this
 * leaves, so leaving the view does not load them again.
 */
export function WebPane({
  agentName,
  onHand,
  onError,
}: {
  /** Whom a page is handed to: the agent of the first column beside it. */
  agentName: string;
  /** Places what was taken from the page in that agent's box; false when it could not. */
  onHand: (handed: Handed) => Promise<boolean>;
  onError: (error: unknown) => void;
}) {
  useLanguage();
  const { tabs, on, addressAsked } = useWebPages();
  const tab = tabs.find((item) => item.id === on);
  const page = pageState(on);
  const [address, setAddress] = useState('');
  const [handing, setHanding] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const editing = useRef(false);
  useEffect(restoreWebPages, []);
  // The field follows the page, except while an address is being typed.
  useEffect(() => {
    if (!editing.current) setAddress(tab?.url ?? '');
  }, [tab?.id, tab?.url]);
  useEffect(() => {
    if (!addressAsked) return;
    field.current?.focus();
    field.current?.select();
  }, [addressAsked]);
  async function hand(part: WebCapture | 'link') {
    if (!tab || handing) return;
    setHanding(true);
    try {
      let handed: Handed = { text: tab.url };
      if (part !== 'link') {
        const id = shownPageId();
        if (id === undefined) return;
        const { name, bytes } = await host.captureWebPage(id, part);
        handed = { files: [new File([bytes as Uint8Array<ArrayBuffer>], name)] };
      }
      if (!(await onHand(handed)))
        onError(
          t(
            `${agentName} の入力欄に渡せませんでした。エージェントの準備を確かめて、もう一度試してください。`,
            `Could not hand it to the ${agentName}. Check that the agent is ready and try again.`,
          ),
        );
    } catch (error) {
      onError(error);
    } finally {
      setHanding(false);
    }
  }
  async function signOut() {
    try {
      await host.clearWebData();
      reloadPages();
    } catch (error) {
      onError(error);
    }
  }
  const blank = !tab?.url;
  return (
    <section className="web-pane on-stage" aria-label={t('Web ページ', 'Web pages')}>
      {tabs.length > 1 && <PageTabs tabs={tabs} on={on} />}
      <div className="web-bar">
        <IconButton
          label={t('戻る', 'Back')}
          icon={<Icon name="back" size={15} />}
          disabled={!page.back}
          onClick={goBack}
        />
        <IconButton
          label={t('進む', 'Forward')}
          icon={<Icon name="arrow" size={15} />}
          disabled={!page.forward}
          onClick={goForward}
        />
        <IconButton
          label={page.loading ? t('読み込みを中止', 'Stop loading') : t('再読み込み', 'Reload')}
          icon={<Icon name={page.loading ? 'close' : 'refresh'} size={15} />}
          disabled={blank}
          onClick={page.loading ? stopPage : reloadPage}
        />
        <form
          className="web-address"
          onSubmit={(event) => {
            event.preventDefault();
            const url = webDestination(address);
            if (!url) return;
            editing.current = false;
            setAddress(url);
            goTo(url);
            field.current?.blur();
          }}
        >
          <input
            ref={field}
            type="text"
            inputMode="url"
            spellCheck={false}
            aria-label={t('アドレスまたは検索', 'Address or search')}
            placeholder={t('アドレスを入力、または検索', 'Type an address, or search')}
            value={address}
            maxLength={2048}
            onChange={(event) => {
              editing.current = true;
              setAddress(event.target.value);
            }}
            onFocus={(event) => event.target.select()}
            onBlur={() => {
              editing.current = false;
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
              editing.current = false;
              setAddress(tab?.url ?? '');
              field.current?.blur();
            }}
          />
        </form>
        <IconButton
          label={t('新しいページ', 'New page')}
          icon={<Icon name="plus" size={15} />}
          disabled={tabs.length >= webTabLimit}
          onClick={() => openWebPage()}
        />
        <DropdownMenu
          placement="below"
          alignment="end"
          renderTrigger={(trigger) => (
            <Button
              {...trigger}
              className="web-hand"
              label={t(`${agentName} に渡す`, `Hand to the ${agentName}`)}
              icon={<Icon name="agent" size={14} />}
              disabled={blank || handing || !!page.error}
            >
              <span className="web-hand-label">
                {t(`${agentName} に渡す`, `Hand to the ${agentName}`)}
              </span>
            </Button>
          )}
        >
          <DropdownMenuItem
            icon={<Icon name="penLine" size={14} />}
            label={t('選択した文字', 'Selected text')}
            onClick={() => void hand('selection')}
          />
          <DropdownMenuItem
            icon={<Icon name="file" size={14} />}
            label={t('ページの文字', 'Page text')}
            onClick={() => void hand('text')}
          />
          <DropdownMenuItem
            icon={<Icon name="image" size={14} />}
            label={t('スクリーンショット', 'Screenshot')}
            onClick={() => void hand('image')}
          />
          <DropdownMenuItem
            icon={<Icon name="link" size={14} />}
            label={t('アドレス', 'Address')}
            onClick={() => void hand('link')}
          />
        </DropdownMenu>
        <DropdownMenu
          placement="below"
          alignment="end"
          renderTrigger={(trigger) => (
            <IconButton
              {...trigger}
              label={t('ページのメニュー', 'Page menu')}
              icon={<Icon name="more" size={16} />}
            />
          )}
        >
          <DropdownMenuItem
            icon={<Icon name="web" size={14} />}
            label={t('ブラウザで開く', 'Open in the browser')}
            isDisabled={blank}
            onClick={() => tab && void host.openUrl(tab.url).catch(onError)}
          />
          <DropdownMenuDivider />
          <DropdownMenuItem
            icon={<Icon name="trash" size={14} />}
            label={t('すべてのサイトからサインアウト', 'Sign out of every site')}
            variant="destructive"
            onClick={() => void signOut()}
          />
        </DropdownMenu>
      </div>
      <div className="web-place">
        {blank ? (
          <div className="web-blank">
            <p>
              {t(
                'Slack やメールなどの Web ページを開いて、エージェントに渡せます。',
                'Open a web page such as Slack or your mail, and hand it to the agent.',
              )}
            </p>
            <small>
              {t(
                `サインインはこの端末の irori にだけ残ります。エージェントが読むのは、渡したものだけです。`,
                'Sign-ins stay in irori on this device. The agent reads only what you hand to it.',
              )}
            </small>
          </div>
        ) : page.error ? (
          <div className="viewer-failure" role="alert">
            <p>{page.error}</p>
            <Button
              label={t('もう一度開く', 'Try again')}
              icon={<Icon name="refresh" size={14} />}
              onClick={() => tab && goTo(tab.url)}
            />
          </div>
        ) : (
          <div className="web-slot" />
        )}
      </div>
    </section>
  );
}

function PageView({ tab, on }: { tab: WebTab; on: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const url = useRef(tab.url);
  useEffect(() => mountPage(tab.id, url.current, box.current!), [tab.id]);
  return <div ref={box} className="web-page" data-on={on || undefined} inert={!on} />;
}

/**
 * The pages themselves, drawn once for the window over the open `WebPane`'s space. A
 * `<webview>` loads again whenever it moves in the document, so it never does: the space
 * is an anchor in the style sheet, and the pages wait out of sight while there is none.
 */
export function WebPagesLayer() {
  const { tabs, on, loaded } = useWebPages();
  return (
    <div className="web-layer">
      {tabs
        .filter((tab) => tab.url && loaded.includes(tab.id))
        .map((tab) => (
          <PageView key={tab.id} tab={tab} on={tab.id === on} />
        ))}
    </div>
  );
}
