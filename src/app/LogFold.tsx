import { useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import './log-fold.css';

/** What the log keeps in one quiet row, opening to the whole of it. */
export function LogFold({
  label,
  name,
  title,
  marks,
  className = '',
  children,
}: {
  label: string;
  /** What a screen reader hears, when the row's marks say more than its words. */
  name?: string;
  title?: string;
  marks?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className={`log-fold ${className}`} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary aria-label={name} title={title}>
        <Icon name="chevron" size={11} className="log-fold-chevron" />
        {label}
        {marks}
      </summary>
      {open && <div className="log-fold-content">{children}</div>}
    </details>
  );
}
