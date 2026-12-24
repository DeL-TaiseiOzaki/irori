import { useEffect, useRef, type ReactNode } from 'react';
import { t } from '../domain/i18n';
import { Icon } from './Icon';
import { IconButton } from './controls';

/**
 * A brain's view that takes the stage in place of the note — the graph, or the
 * materials and outputs. Like a dialog it takes focus, closes on Escape and
 * returns focus to what opened it; unlike one, the rest of the window stays usable.
 */
export function StageView({
  label,
  crumbs,
  actions,
  busy = false,
  className = '',
  onClose,
  children,
}: {
  label: string;
  crumbs: ReactNode;
  actions?: ReactNode;
  busy?: boolean;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <section
      ref={ref}
      className={`stage-view ${className}`}
      role="region"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || busy || event.defaultPrevented) return;
        // A dialog opened from here reports its keys here too, drawn elsewhere: it answers
        // them itself. While Japanese is composed, Escape is the input method's.
        if (event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node))
          return;
        event.preventDefault();
        onClose();
      }}
    >
      <header className="stage-bar">
        {crumbs}
        <div className="stage-actions">
          {actions}
          <IconButton
            label={t('閉じる', 'Close')}
            icon={<Icon name="close" size={16} />}
            disabled={busy}
            onClick={onClose}
          />
        </div>
      </header>
      <div className="stage-view-body">{children}</div>
    </section>
  );
}
