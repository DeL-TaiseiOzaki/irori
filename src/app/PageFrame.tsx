import type { ReactNode } from 'react';
import {
  Group as PaneGroup,
  Panel as Pane,
  Separator as PaneSeparator,
} from 'react-resizable-panels';
import { t } from '../domain/i18n';
import { usePanelLayout } from './usePanelLayout';
import './page-frame.css';

/**
 * A vault's right frame (ADR 113 decision 9): the page of what is open as the main thing and
 * the Sandbox of the session on show under it, or the Sandbox alone. The page stays in place
 * while it is out of sight, with what its editor holds.
 */
export function PageFrame({
  page,
  shown,
  sandbox,
}: {
  page: ReactNode;
  /** Whether the page is on show above the Sandbox. */
  shown: boolean;
  sandbox?: ReactNode;
}) {
  const layout = usePanelLayout(
    'irori-page-frame',
    sandbox ? ['frame-page', 'frame-sandbox'] : ['frame-page'],
    { 'frame-sandbox': '36%' },
  );
  return (
    <PaneGroup
      className={`page-frame${shown ? '' : ' sandbox-alone'}`}
      orientation="vertical"
      {...layout}
    >
      <Pane id="frame-page" className="page-frame-pane page-frame-page" minSize={200}>
        {page}
      </Pane>
      {sandbox && (
        <PaneSeparator className="section-handle" aria-label={t('ページの高さ', 'Page height')} />
      )}
      {sandbox && (
        <Pane id="frame-sandbox" className="page-frame-pane" defaultSize="36%" minSize={96}>
          {sandbox}
        </Pane>
      )}
    </PaneGroup>
  );
}
