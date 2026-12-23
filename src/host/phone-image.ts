import { remoteImageBytes, type RemoteImage } from '../domain/remote-control';
import { shownImageType } from './images';

/** A picture irori can draw again smaller; undefined for a format it cannot. */
export type Redraw = (
  bytes: Uint8Array,
  longest: number,
  type: 'image/png' | 'image/jpeg',
) => Uint8Array | undefined;

/** The longest sides tried, in pixels, for a picture too large to send as it is. */
const sides = [1600, 1200, 800, 500];

/**
 * An image file as a phone receives it: as it is when it is small, otherwise
 * drawn again until it fits one relay frame. Undefined when it cannot be made to
 * fit, or is an SVG, which the phone does not draw.
 */
export function phoneImage(
  bytes: Uint8Array,
  name: string,
  redraw: Redraw,
): RemoteImage | undefined {
  const type = shownImageType(bytes, name);
  if (type === 'image/svg+xml') return undefined;
  const sent = (data: Uint8Array): RemoteImage => ({
    type,
    data: Buffer.from(data).toString('base64'),
  });
  if (bytes.length <= remoteImageBytes) return sent(bytes);
  if (type !== 'image/png' && type !== 'image/jpeg') return undefined;
  for (const side of sides) {
    const smaller = redraw(bytes, side, type);
    if (!smaller) return undefined;
    if (smaller.length <= remoteImageBytes) return sent(smaller);
  }
  return undefined;
}
