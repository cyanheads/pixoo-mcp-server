/**
 * @fileoverview Content-based still and animated image loading for push and scene placement.
 * @module renderer/load-frames
 */
import { type LoadedAnimation, loadAnimation, loadImage } from '@cyanheads/pixoo-toolkit';
import sharp from 'sharp';

/** Maximum number of frames retained for a scene or a single image push. */
export const MAX_FRAMES = 800;

/**
 * Decode GIF and WebP animations by format, leaving other multi-page formats on page one.
 * For a still preview, metadata supplies the source length without decoding the whole stack.
 */
export async function loadFrames(
  image: string | Uint8Array,
  placement: Parameters<typeof loadImage>[1],
  maxFrames: number,
): Promise<LoadedAnimation> {
  const { format, pages, delay } = await sharp(image).metadata();
  const animated = format === 'gif' || format === 'webp';
  if (animated && maxFrames > 1) return loadAnimation(image, { ...placement, maxFrames });
  const duration = animated && delay ? delay.reduce((sum, ms) => sum + ms, 0) : 0;
  return {
    frames: [await loadImage(image, placement)],
    delays: [duration],
    sourceFrames: animated ? (pages ?? 1) : 1,
  };
}
