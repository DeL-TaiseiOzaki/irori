import { useEffect, useRef, useState } from 'react';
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
  const video = useRef<HTMLVideoElement>(null);
  // Where a video rewritten on disk was, so the new version plays on from there.
  const resume = useRef<{ time: number; playing: boolean }>(undefined);
  useEffect(() => {
    const type = types.find(([pattern]) => pattern.test(path))?.[1] ?? 'video/mp4';
    const next = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
    const shown = video.current;
    if (shown?.currentSrc) resume.current = { time: shown.currentTime, playing: !shown.paused };
    setUrl(next);
    setFailed(false);
  }, [bytes, path]);
  // The address on show is let go once the element has taken the next one.
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  if (failed)
    throw Error(t('この動画の形式は再生できません。', "This video's format can't be played."));
  if (!url) return <p className="hint">{t('動画を開いています…', 'Opening the video…')}</p>;
  const fit = natural ? Math.min(1, (width - 48) / natural.width) : 1;
  return (
    <div className="video-view">
      <video
        ref={video}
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
          const at = resume.current;
          resume.current = undefined;
          if (!at) return;
          if (at.time < video.duration) video.currentTime = at.time;
          if (at.playing) void video.play().catch(() => {});
        }}
        onError={() => setFailed(true)}
      />
    </div>
  );
}
