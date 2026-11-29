import { useEffect, useState, type CSSProperties } from 'react';
import {
  Anchor,
  BookOpen,
  Box,
  Briefcase,
  Building2,
  Code,
  Compass,
  Database,
  Feather,
  FlaskConical,
  Globe,
  Heart,
  Landmark,
  Leaf,
  Lightbulb,
  Map,
  Mountain,
  Music,
  Rocket,
  Shield,
  Star,
  Target,
  User,
  Users,
} from 'lucide-react';
import { brainAppearance, graphemes, type BrainGlyph } from '../domain/brains';
import { hasLayer } from '../domain/layers';
import type { Layer, Space } from '../domain/types';

export const glyphs: Record<BrainGlyph, typeof BookOpen> = {
  book: BookOpen,
  flask: FlaskConical,
  rocket: Rocket,
  landmark: Landmark,
  feather: Feather,
  compass: Compass,
  bulb: Lightbulb,
  globe: Globe,
  map: Map,
  users: Users,
  user: User,
  building: Building2,
  briefcase: Briefcase,
  code: Code,
  database: Database,
  shield: Shield,
  star: Star,
  heart: Heart,
  leaf: Leaf,
  anchor: Anchor,
  target: Target,
  box: Box,
  music: Music,
  mountain: Mountain,
};

// An icon image is named by its content, so what was read once stays right.
const images = new globalThis.Map<string, Promise<string>>();
function useIconImage(scopeId: string, path?: string) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!path) return setUrl(undefined);
    const key = `${scopeId}:${path}`;
    if (!images.has(key))
      images.set(
        key,
        window.irori.readImage(scopeId, '.irori/scope.json', path.slice('.irori/'.length)),
      );
    let live = true;
    images
      .get(key)!
      .then((value) => live && setUrl(value))
      .catch(() => {
        images.delete(key);
        if (live) setUrl(undefined);
      });
    return () => {
      live = false;
    };
  }, [scopeId, path]);
  return url;
}

/** A regular octagon filling a square of side `size`, pushed out by `out` pixels. */
function octagon(size: number, out = 0) {
  const [a, b] = [-out, size + out];
  const cut = (b - a) / (2 + Math.SQRT2);
  return [
    [a + cut, a],
    [b - cut, a],
    [b, a + cut],
    [b, b - cut],
    [b - cut, b],
    [a + cut, b],
    [a, b - cut],
    [a, a + cut],
  ]
    .map((point) => point.map((value) => +value.toFixed(2)).join(','))
    .join(' ');
}
/** The layers a mark's lamps stand for, left to right (ADR 078). */
const lampLayers: readonly Layer[] = ['schema', 'Knowledge_Base', 'contents'];

/**
 * A brain's mark: an octagon of its own colour holding a symbol, one or two
 * characters, or an image, and below it a lamp each for Schema, Knowledge and
 * Contents, lit for the layers the vault has (ADR 078). Marks under 28 pixels
 * leave the lamps out. `ring` marks the brain being shown; `image` previews a
 * picked file.
 */
export function BrainTile({
  space,
  size = 40,
  ring,
  image,
  lamps = size >= 28,
  className = '',
}: {
  space: Pick<Space, 'scopeId' | 'name' | 'appearance' | 'layers'>;
  size?: number;
  ring?: 'panel' | 'active' | 'stage';
  image?: string;
  lamps?: boolean;
  className?: string;
}) {
  const { mark, color } = brainAppearance(space);
  const stored = useIconImage(space.scopeId, mark.kind === 'image' ? mark.path : undefined);
  const picture = image ?? (mark.kind === 'image' ? stored : undefined);
  const Glyph = mark.kind === 'glyph' ? glyphs[mark.glyph] : undefined;
  const style = {
    width: size,
    height: size,
    fontSize: Math.round(size * (mark.kind === 'text' && graphemes(mark.text) > 1 ? 0.34 : 0.42)),
    color: `var(--t-${color}-fg)`,
    '--tile': `var(--t-${color})`,
    '--lamp-color': `var(--t-${color}-fg)`,
    '--lamp': `${Math.max(5, Math.round(size * 0.12))}px`,
  } as CSSProperties;
  return (
    <span
      className={`brain-tile ${ring === 'active' ? 'active' : ''} ${lamps ? 'lamps' : ''} ${className}`}
      style={style}
      aria-hidden="true"
    >
      <svg className="brain-tile-shape" viewBox={`0 0 ${size} ${size}`}>
        <polygon className="brain-tile-ring" points={octagon(size, 3)} />
        <polygon className="brain-tile-fill" points={octagon(size)} />
      </svg>
      {picture ? (
        <img src={picture} alt="" />
      ) : Glyph ? (
        <Glyph
          width={Math.max(10, Math.round(size * 0.5))}
          height={Math.max(10, Math.round(size * 0.5))}
          strokeWidth={size <= 20 ? 2.3 : size <= 32 ? 2 : 1.8}
        />
      ) : (
        mark.kind === 'text' && <span>{mark.text}</span>
      )}
      {lamps && (
        <span className="brain-lamps">
          {lampLayers.map((layer) => (
            <i key={layer} className={hasLayer(space, layer) ? 'on' : undefined} />
          ))}
        </span>
      )}
    </span>
  );
}
