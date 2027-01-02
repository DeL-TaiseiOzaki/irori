import { useState } from 'react';
import { ContextMenu } from '@astryxdesign/core/ContextMenu';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu';
import { OverflowList } from '@astryxdesign/core/OverflowList';
import { t } from '../domain/i18n';
import { webAddress } from '../domain/links';
import {
  keepBookmark,
  moveBookmark,
  webBookmarkLimit,
  webTabName,
  type WebBookmark,
  type WebTab,
} from '../domain/web-pages';
import { Button, IconButton } from './controls';
import { chooseWebBookmarks, currentWebBookmarks, useWebBookmarks } from './device-settings';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { bookmarkShown, goToBookmark } from './web-pages';

type OnError = (error: unknown) => void;

const remove = (url: string, onError: OnError) =>
  void chooseWebBookmarks(currentWebBookmarks().filter((item) => item.url !== url)).catch(onError);

/** Names a bookmark: one to add, or one kept already, which it can also delete. */
function BookmarkDialog({
  bookmark,
  onAdded,
  onClose,
  onError,
}: {
  bookmark: WebBookmark;
  onAdded?: () => void;
  onClose: () => void;
  onError: OnError;
}) {
  const [name, setName] = useState(bookmark.name);
  const [kept] = useState(() => currentWebBookmarks().some((item) => item.url === bookmark.url));
  const label = kept
    ? t('ブックマークを編集', 'Edit bookmark')
    : t('ブックマークに追加', 'Add bookmark');
  return (
    <Dialog label={label} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          void chooseWebBookmarks(
            keepBookmark(currentWebBookmarks(), { url: bookmark.url, name: name.trim() }),
          ).catch(onError);
          if (!kept) onAdded?.();
          onClose();
        }}
      >
        <h2>{label}</h2>
        <input
          aria-label={t('ブックマーク名', 'Bookmark name')}
          placeholder={t('ブックマーク名', 'Bookmark name')}
          value={name}
          maxLength={300}
          required
          autoFocus
          onFocus={(event) => event.target.select()}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="actions">
          {kept && (
            <Button
              className="web-bookmark-delete"
              variant="destructive"
              size="md"
              label={t('削除', 'Delete')}
              onClick={() => {
                remove(bookmark.url, onError);
                onClose();
              }}
            />
          )}
          <Button variant="ghost" size="md" label={t('キャンセル', 'Cancel')} onClick={onClose} />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={kept ? t('変更', 'Save') : t('追加', 'Add')}
          />
        </div>
      </form>
    </Dialog>
  );
}

/** The star beside the address: bookmarks the page on show, or edits its bookmark. */
export function BookmarkButton({ page, onError }: { page?: WebTab; onError: OnError }) {
  const bookmarks = useWebBookmarks();
  const [naming, setNaming] = useState<WebBookmark>();
  const kept = bookmarks.find((item) => item.url === page?.url);
  return (
    <>
      <IconButton
        className={kept && 'web-bookmarked'}
        label={
          kept ? t('ブックマークを編集', 'Edit bookmark') : t('ブックマークに追加', 'Add bookmark')
        }
        icon={<Icon name="star" size={15} />}
        disabled={!page || !webAddress(page.url) || (!kept && bookmarks.length >= webBookmarkLimit)}
        onClick={() =>
          page && setNaming(kept ?? { url: page.url, name: webTabName(page).slice(0, 300) })
        }
      />
      {naming && (
        <BookmarkDialog
          bookmark={naming}
          onAdded={() => bookmarkShown(naming.url)}
          onClose={() => setNaming(undefined)}
          onError={onError}
        />
      )}
    </>
  );
}

/** The bookmarks under the address (ADR 119), once there are any. */
export function Bookmarks({ onError }: { onError: OnError }) {
  const bookmarks = useWebBookmarks();
  const [editing, setEditing] = useState<WebBookmark>();
  const move = (url: string, by: -1 | 1) =>
    void chooseWebBookmarks(moveBookmark(currentWebBookmarks(), url, by)).catch(onError);
  if (!bookmarks.length) return null;
  return (
    <nav className="web-bookmarks" aria-label={t('ブックマーク', 'Bookmarks')}>
      <OverflowList
        gap={0.5}
        overflowRenderer={(hidden) => (
          <DropdownMenu
            placement="below"
            alignment="end"
            renderTrigger={(trigger) => (
              <IconButton
                {...trigger}
                label={t('ほかのブックマーク', 'More bookmarks')}
                icon={<Icon name="chevronDown" size={15} />}
              />
            )}
          >
            {hidden.map(({ index }) => (
              <DropdownMenuItem
                key={bookmarks[index].url}
                label={bookmarks[index].name}
                onClick={() => goToBookmark(bookmarks[index].url)}
              />
            ))}
          </DropdownMenu>
        )}
      >
        {bookmarks.map((bookmark, index) => (
          // One element for each: the list measures its children, and a menu adds its own.
          <div key={bookmark.url} className="web-bookmark">
            <ContextMenu
              label={t(`${bookmark.name} のメニュー`, `${bookmark.name} menu`)}
              menuContent={
                <>
                  <DropdownMenuItem
                    icon={<Icon name="penLine" size={14} />}
                    label={t('編集', 'Edit')}
                    onClick={() => setEditing(bookmark)}
                  />
                  <DropdownMenuItem
                    icon={<Icon name="back" size={14} />}
                    label={t('左へ移動', 'Move left')}
                    isDisabled={index === 0}
                    onClick={() => move(bookmark.url, -1)}
                  />
                  <DropdownMenuItem
                    icon={<Icon name="arrow" size={14} />}
                    label={t('右へ移動', 'Move right')}
                    isDisabled={index === bookmarks.length - 1}
                    onClick={() => move(bookmark.url, 1)}
                  />
                  <DropdownMenuDivider />
                  <DropdownMenuItem
                    icon={<Icon name="trash" size={14} />}
                    label={t('削除', 'Delete')}
                    variant="destructive"
                    onClick={() => remove(bookmark.url, onError)}
                  />
                </>
              }
            >
              <Button
                variant="ghost"
                label={bookmark.name}
                title={`${bookmark.name}\n${bookmark.url}`}
                onClick={() => goToBookmark(bookmark.url)}
              />
            </ContextMenu>
          </div>
        ))}
      </OverflowList>
      {editing && (
        <BookmarkDialog
          bookmark={editing}
          onClose={() => setEditing(undefined)}
          onError={onError}
        />
      )}
    </nav>
  );
}
