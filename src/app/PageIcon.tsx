import { useState, type ReactNode } from 'react';
import { Popover } from '@astryxdesign/core/Popover';
import { t } from '../domain/i18n';
import { EmojiPicker } from './EmojiPicker';
import { Icon } from './Icon';

/**
 * A page's icon above its title (ADR 104): pressed, it is changed or removed. A page
 * without one offers it in the room above the title, on hover and on focus. What
 * else the page offers there stands beside it.
 */
export function PageIcon({
  icon,
  readOnly,
  onChange,
  children,
}: {
  icon: string | undefined;
  readOnly: boolean;
  onChange: (icon: string | undefined) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (readOnly)
    return icon ? (
      <div className="page-icon" data-property="icon">
        <span role="img" aria-label={t(`アイコン ${icon}`, `Icon ${icon}`)}>
          {icon}
        </span>
      </div>
    ) : null;
  const name = icon ? t('アイコンを変更', 'Change the icon') : t('アイコン', 'Icon');
  return (
    <div className={icon ? 'page-icon' : 'page-icon none'} data-property="icon">
      <span className="page-icon-slot">
        <Popover
          label={t('アイコン', 'Icon')}
          isOpen={open}
          onOpenChange={setOpen}
          placement="below"
          alignment="start"
          width={346}
          hasCloseButton={false}
          // Drawn only while open: its search takes the focus.
          content={
            open && (
              <EmojiPicker
                current={icon}
                onPick={(char, stays) => {
                  onChange(char);
                  if (!stays) setOpen(false);
                }}
                onRemove={
                  icon
                    ? () => {
                        onChange(undefined);
                        setOpen(false);
                      }
                    : undefined
                }
              />
            )
          }
        >
          {(trigger) => (
            <button
              {...trigger}
              type="button"
              className="page-icon-button"
              aria-label={name}
              title={name}
            >
              {icon ?? (
                <>
                  <Icon name="smile" size={14} />
                  {name}
                </>
              )}
            </button>
          )}
        </Popover>
        {!icon && children}
      </span>
      {icon && children}
    </div>
  );
}
