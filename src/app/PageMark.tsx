import { Icon } from './Icon';

/** What stands before a file's name: a page's own icon (ADR 104), else its mark. */
export function PageMark({
  icon,
  size = 14,
  className = '',
}: {
  icon: string | undefined;
  size?: number;
  className?: string;
}) {
  if (!icon) return <Icon name="file" size={size} className={className} />;
  return (
    <span className={`page-mark ${className}`} style={{ width: size }} aria-hidden="true">
      {icon}
    </span>
  );
}
