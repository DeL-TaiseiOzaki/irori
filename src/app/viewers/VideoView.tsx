import { useEffect, useState } from 'react';
import { t } from '../../domain/i18n';
import type { ViewProps } from './common';

const types: [RegExp, string][] = [
  [/\.(mp4|m4v)$/i, 'video/mp4'],
  [/\.webm$/i, 'video/webm'],
  [/\.mov$/i, 'video/quicktime'],
];

/**
 * A video, played from a blob URL (the CSP's only media source besides the app):
 * a data URL would copy the whole file into a string.
 */
export default function VideoView({
  bytes,
  zoom,
  width,
  path,
  onInfo,
}: ViewProps & { path: string }) {
  const [url, setUrl] = useState('');
  const [natural, setNatural] = useState<{ width: number; height: number }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const type = types.find(([pattern]) => pattern.test(path))?.[1] ?? 'video/mp4';
    const next = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
    setUrl(next);
    setFailed(false);
    return () => URL.revokeObjectURL(next);
  }, [bytes, path]);
  if (failed)
    throw Error(t('この動画の形式は再生できません。', "This video's format can't be played."));
  if (!url) return <p className="hint">{t('動画を開いています…', 'Opening the video…')}</p>;
  const fit = natural ? Math.min(1, (width - 48) / natural.width) : 1;
  return (
    <div className="video-view">
      <video
        src={url}
        controls
        preload="metadata"
        style={natural ? { width: natural.width * fit * zoom } : undefined}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          setNatural({ width: video.videoWidth, height: video.videoHeight });
          const seconds = Math.round(video.duration);
          const time = Number.isFinite(seconds)
            ? ` · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
            : '';
          onInfo(`${video.videoWidth} × ${video.videoHeight}${time}`);
        }}
        onError={() => setFailed(true)}
      />
    </div>
  );
}
