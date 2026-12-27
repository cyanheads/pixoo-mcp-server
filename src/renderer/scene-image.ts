/**
 * @fileoverview Sample an animated image on a scene's fixed frame clock.
 * @module renderer/scene-image
 */
import assert from 'node:assert/strict';
import type { Canvas, LoadedAnimation } from '@cyanheads/pixoo-toolkit';
import { MAX_FRAMES } from './load-frames.js';

/** A single still, or one canvas reference per scene frame. */
export interface SceneImage {
  frames: Canvas[];
  notice?: string;
}

/** Preserve frame zero for still scenes. In animations sample half-open source intervals. */
export function sceneImage(
  { frames, delays, sourceFrames }: LoadedAnimation,
  frameCount: number,
  speedMs: number,
): SceneImage {
  if (sourceFrames === 1) return { frames };
  if (frameCount === 1) {
    return { frames, notice: 'shows only the first image of an animation. Set frames to play it.' };
  }
  const durationMs = delays.reduce((sum, ms) => sum + ms, 0);
  const loopFrames = durationMs === 0 ? frames.length : Math.ceil(durationMs / speedMs);
  const sampledFrom =
    sourceFrames > frames.length ? `uses ${frames.length} frames sampled from ${sourceFrames}` : '';
  let notice = sampledFrom ? `${sampledFrom}.` : '';
  if (frameCount < loopFrames) {
    const limit = loopFrames > MAX_FRAMES ? `, beyond the ${MAX_FRAMES}-frame limit` : '';
    notice = `${sampledFrom ? `${sampledFrom} and ` : ''}needs ${loopFrames} frames at ${speedMs} ms per frame to span one loop${limit}.`;
  }
  const sampled = Array.from({ length: frameCount }, (_, i) => {
    let index = i % frames.length;
    if (durationMs > 0) {
      let elapsed = (i * speedMs) % durationMs;
      index = 0;
      for (const delay of delays) {
        if (elapsed < delay) break;
        elapsed -= delay;
        index++;
      }
    }
    const frame = frames[index];
    assert(frame, 'Missing decoded animation frame');
    return frame;
  });
  return notice ? { frames: sampled, notice } : { frames: sampled };
}
