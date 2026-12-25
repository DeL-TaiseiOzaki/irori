import { htmlPreviewPattern, viewerKind } from '../domain/viewers';
import { Icon, type IconName } from './Icon';

const code =
  /\.([cm]?[jt]sx?|py|ipynb|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|sh|bash|zsh|ps1|sql|r|jl|lua|php|css|scss|jsonl?|ya?ml|toml|ini|xml)$/i;

/** The icon that says what kind of file a name is. */
export function fileIcon(name: string): IconName {
  const kind = viewerKind(name);
  if (kind === 'pdf' || kind === 'slides' || kind === 'image') return kind;
  if (kind === 'sheet' || /\.(csv|tsv)$/i.test(name)) return 'table';
  if (htmlPreviewPattern.test(name)) return 'web';
  return code.test(name) ? 'codeFile' : 'file';
}

/** What stands before a file's name: a page's own icon (ADR 104), else its kind's. */
export function PageMark({
  icon,
  name,
  size = 14,
  className = '',
}: {
  icon: string | undefined;
  name: string;
  size?: number;
  className?: string;
}) {
  if (!icon) return <Icon name={fileIcon(name)} size={size} className={className} />;
  return (
    <span className={`page-mark ${className}`} style={{ width: size }} aria-hidden="true">
      {icon}
    </span>
  );
}
