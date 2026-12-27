/**
 * @fileoverview Scene renderer — element vocabulary, layout resolver, frame rendering.
 * @module renderer/scene-renderer
 */

import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import type { Context } from '@cyanheads/mcp-ts-core';
import { invalidParams, type McpError, notFound } from '@cyanheads/mcp-ts-core/errors';
import {
  type BlendMode,
  Canvas,
  downsampleSprite,
  drawText,
  FONT_3x5,
  type LoadedAnimation,
  lerpColor,
  measureText,
  type PixooSize,
  type RGB,
  renderSprite,
  resolveColor,
} from '@cyanheads/pixoo-toolkit';
import { type Finish, finishFrames } from './finish.js';
import { drawPlacedIcon } from './icon-draw.js';
import { ICONS, type IconPaths } from './icons.js';
import {
  compileEffect,
  drawsOnFrame,
  type EffectName,
  getKeyframeValue,
  interpolateColorKeyframe,
  type KeyframeMap,
  orderedTracks,
} from './keyframes.js';
import { loadFrames, MAX_FRAMES } from './load-frames.js';
import { fetchRemoteImageBytes, isRemoteSource } from './remote-image.js';
import { type SceneImage, sceneImage } from './scene-image.js';
import {
  boxFits,
  drawPlacedText,
  type FontVariant,
  type LayoutEntry,
  resolveX,
  resolveY,
  type SemanticX,
  type SemanticY,
  type TextStyle,
} from './text-engine.js';
import { PALETTES, type PaletteName, THEMES, type ThemeName } from './themes.js';

/**
 * Background specification: a solid color string, or an object holding exactly one of
 * `gradient` or `theme` (the compose tool's input schema enforces the exactly-one rule).
 */
export type BackgroundSpec =
  | string
  | {
      gradient?: { type: 'v' | 'h' | 'r'; from: string; to: string } | undefined;
      theme?: ThemeName | undefined;
    };

/** Effect specification for elements. */
export interface EffectSpec {
  amplitude?: number;
  name: EffectName;
  period?: number;
  phase?: number;
}

/** Base element properties. */
interface BaseElement {
  animate?: KeyframeMap;
  /** How the element's pixels combine with what lies beneath (default `normal`, source-over). */
  blend?: BlendMode;
  dx?: number;
  dy?: number;
  effect?: EffectSpec;
  opacity?: number;
  visible?: boolean;
}

/** Text element. */
export interface TextElement extends BaseElement {
  color?: string;
  font?: FontVariant;
  style?: TextStyle;
  text: string;
  type: 'text';
  x?: SemanticX;
  y?: SemanticY;
}

/** Icon element. */
export interface IconElement extends BaseElement {
  color?: string;
  d?: string;
  h?: number;
  name?: string;
  palette?: PaletteName;
  type: 'icon';
  viewBox?: string;
  w?: number;
  x?: SemanticX;
  y?: SemanticY;
}

/** Rectangle element. */
export interface RectElement extends BaseElement {
  borderColor?: string;
  color?: string;
  gradient?: { type: 'v' | 'h'; from: string; to: string };
  h: number;
  /** `borderColor` border thickness in whole pixels, growing inward (default 1). */
  strokeWidth?: number;
  type: 'rect';
  w: number;
  x: number;
  y: number;
}

/** Circle element. */
export interface CircleElement extends BaseElement {
  /** Shade the outline's pixels by coverage (default false). Outline only. */
  antialias?: boolean;
  color?: string;
  cx: number;
  cy: number;
  fill?: boolean;
  radius: number;
  /** Outline thickness in whole pixels, centered on the circle (default 1). Outline only. */
  strokeWidth?: number;
  type: 'circle';
}

/** Line element. */
export interface LineElement extends BaseElement {
  /** Shade the line's pixels by coverage (default false). */
  antialias?: boolean;
  color?: string;
  /** Thickness in whole pixels, centered on the line (default 1). */
  strokeWidth?: number;
  type: 'line';
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Progress bar widget. */
export interface ProgressElement extends BaseElement {
  h: number;
  label?: string;
  max: number;
  palette?: PaletteName;
  trackColor?: string;
  type: 'progress';
  value: number;
  w: number;
  x: number;
  y: number;
}

/** Sparkline widget. */
export interface SparklineElement extends BaseElement {
  color?: string;
  data: number[];
  h: number;
  kind?: 'line' | 'bar';
  max?: number;
  min?: number;
  type: 'sparkline';
  w: number;
  x: number;
  y: number;
}

/** Bitmap element (palette indices). */
export interface BitmapElement extends BaseElement {
  palette: string[];
  rows: string[];
  type: 'bitmap';
  x: number;
  y: number;
}

/** Sparse pixels element. */
export interface PixelsElement extends BaseElement {
  data: Array<{ x: number; y: number; color: string }>;
  type: 'pixels';
}

/** Image element. */
export interface ImageElement extends BaseElement {
  /** Palette finish applied to the loaded image before it is drawn. */
  finish?: Finish;
  fit?: 'contain' | 'cover' | 'fill';
  h?: number;
  kernel?: 'nearest' | 'lanczos3' | 'mitchell';
  source: string;
  type: 'image';
  w?: number;
  x?: number;
  y?: number;
}

/** Sprite element. */
export interface SpriteElement extends BaseElement {
  bodyColor?: string;
  cols: number;
  darkColor?: string;
  path: string;
  rows: number;
  scale?: number;
  type: 'sprite';
  x?: SemanticX;
  y?: number;
}

export type SceneElement =
  | TextElement
  | IconElement
  | RectElement
  | CircleElement
  | LineElement
  | ProgressElement
  | SparklineElement
  | BitmapElement
  | PixelsElement
  | ImageElement
  | SpriteElement;

/** A sprite sheet downsampled to its cell grid. */
type SpriteSheet = Awaited<ReturnType<typeof downsampleSprite>>;

/**
 * Pre-loaded asset cache for images and sprites. Images are keyed by element: the
 * loader bakes an image's fit, kernel, size, and position into its canvas, and a
 * `finish` is applied to a copy of it, so elements share a canvas only when they share
 * a source, all of those, and a finish. Sprites are keyed by {@link spriteKey}.
 */
export interface AssetCache {
  images: Map<ImageElement, SceneImage>;
  sprites: Map<string, SpriteSheet>;
}

/** The cache key of a sprite sheet: its path and grid, which fix the downsample. */
function spriteKey(el: SpriteElement): string {
  return `${el.path}:${el.cols}:${el.rows}`;
}

/**
 * Confirm a local image or sprite-sheet path is readable before the toolkit's
 * loader reaches it — the loader fails a missing file with an unclassified error.
 *
 * @throws {McpError} NotFound with `reason: 'asset_not_found'` when the path is missing
 *   or unreadable; the framework fills in the calling tool's declared recovery.
 */
async function assertReadableAsset(assetPath: string, label: string): Promise<void> {
  try {
    await fs.access(assetPath, fs.constants.R_OK);
  } catch (err) {
    throw notFound(
      `${label} not found or unreadable: "${assetPath}".`,
      { reason: 'asset_not_found', path: assetPath },
      { cause: err },
    );
  }
}

/**
 * The message for an image source that was read but did not decode: the source as the
 * caller passed it, then the decoder's reason. Only the reason's first line is kept —
 * libvips repeats itself across several lines on a corrupt header.
 */
export function decodeFailureMessage(label: string, source: string, err: unknown): string {
  const reason = (err instanceof Error ? err.message : String(err)).split('\n')[0];
  return `${label} "${source}" could not be decoded: ${reason}.`;
}

/**
 * The error for an image source or sprite sheet that was read but did not decode — a
 * text file, an HTML page, a truncated download. The framework fills in the calling
 * tool's declared `invalid_image` recovery.
 */
function undecodableAsset(el: ImageElement | SpriteElement, err: unknown): McpError {
  const [label, field, value] =
    el.type === 'image' ? ['Image source', 'source', el.source] : ['Sprite image', 'path', el.path];
  return invalidParams(
    decodeFailureMessage(label, value, err),
    { reason: 'invalid_image', [field]: value },
    { cause: err },
  );
}

/**
 * An image source as `loadImage` takes it: a URL's fetched bytes, or a local path
 * confirmed readable.
 */
async function readImageSource(source: string, ctx: Context): Promise<string | Uint8Array> {
  if (isRemoteSource(source)) return fetchRemoteImageBytes(source, ctx);
  await assertReadableAsset(source, 'Image file');
  return source;
}

/**
 * Downsample a sprite element's sheet to its grid. The sheet must be a local file;
 * a URL is refused without being fetched.
 */
async function loadSpriteSheet(el: SpriteElement): Promise<SpriteSheet> {
  if (isRemoteSource(el.path)) {
    throw notFound(`Sprite path "${el.path}" is a URL. Sprites take an absolute local path.`, {
      reason: 'asset_not_found',
      path: el.path,
    });
  }
  await assertReadableAsset(el.path, 'Sprite image');
  return downsampleSprite(el.path, el.cols, el.rows).catch((err: unknown) => {
    throw undecodableAsset(el, err);
  });
}

/**
 * The in-flight load for `key`, started by `load` on first request. Every caller
 * awaits the same promise, so a failed load rejects each of them with one error.
 */
function loadOnce<T>(
  loads: Map<string, Promise<T>>,
  key: string,
  load: () => Promise<T>,
): Promise<T> {
  let pending = loads.get(key);
  if (!pending) {
    pending = load();
    loads.set(key, pending);
  }
  return pending;
}

/**
 * Preload all async assets referenced in elements. Images load onto a `size` canvas,
 * the scene's own, so an image with no `w`/`h` fits the display.
 *
 * Each distinct load runs once per call, however many elements share it: a URL is
 * fetched once, a sprite sheet decodes once per grid, and an image decodes once per
 * placement — source, fit, kernel, position, and size, all of which `loadFrames` bakes
 * into its canvases. The toolkit decodes and places in one call, so a source placed two
 * ways decodes twice. An image's `finish` runs once per placement and finish, on the
 * placement's canvas, which it never mutates: elements differing only in `finish` share
 * the decode and nothing after it.
 *
 * `ctx` is threaded through so a remote image fetch correlates to the originating
 * request in logs and traces, and stops when that request is cancelled.
 *
 * @throws {McpError} NotFound with `reason: 'asset_not_found'` for a missing or
 *   unreadable path, a sprite path given as a URL, or a URL that cannot be fetched.
 * @throws {McpError} InvalidParams with `reason: 'invalid_image'` for an image source
 *   or sprite sheet that was read but did not decode.
 * @throws {Error} The toolkit's `Unknown color` error for an unresolvable `finish`
 *   palette entry.
 */
export async function preloadAssets(
  elements: SceneElement[],
  ctx: Context,
  size: PixooSize,
  frameCount = 1,
  speedMs = 150,
): Promise<AssetCache> {
  const cache: AssetCache = { images: new Map(), sprites: new Map() };
  const sourceLoads = new Map<string, Promise<string | Uint8Array>>();
  const imageLoads = new Map<string, Promise<LoadedAnimation>>();
  const placements = new Map<string, Promise<SceneImage>>();
  const sheetLoads = new Map<string, Promise<SpriteSheet>>();

  // Each animation decodes a stack of full-size pages before sampling. Bound simultaneous stacks.
  const concurrency = 4;
  const assets = elements.filter((el) => el.type === 'image' || el.type === 'sprite');
  for (let start = 0; start < assets.length; start += concurrency) {
    ctx.signal.throwIfAborted();
    await Promise.all(
      assets.slice(start, start + concurrency).map(async (el) => {
        if (el.type === 'image') {
          const placement: Parameters<typeof loadFrames>[1] = {
            size,
            fit: el.fit ?? 'contain',
            kernel: el.kernel ?? 'nearest',
            x: typeof el.x === 'number' ? el.x : 0,
            y: typeof el.y === 'number' ? el.y : 0,
          };
          if (el.w !== undefined) placement.width = el.w;
          if (el.h !== undefined) placement.height = el.h;
          const placed = JSON.stringify([el.source, placement]);
          const load = () =>
            loadOnce(imageLoads, placed, async () => {
              const image = await loadOnce(sourceLoads, el.source, () =>
                readImageSource(el.source, ctx),
              );
              ctx.signal.throwIfAborted();
              return loadFrames(image, placement, frameCount === 1 ? 1 : MAX_FRAMES).catch(
                (err: unknown) => {
                  ctx.signal.throwIfAborted();
                  throw undecodableAsset(el, err);
                },
              );
            });
          const { finish } = el;
          const key = finish ? JSON.stringify([el.source, placement, finish]) : placed;
          cache.images.set(
            el,
            await loadOnce(placements, key, async () => {
              const loaded = await load();
              ctx.signal.throwIfAborted();
              const frames = finish ? finishFrames(loaded.frames, finish) : loaded.frames;
              return sceneImage({ ...loaded, frames }, frameCount, speedMs);
            }),
          );
        } else {
          const key = spriteKey(el);
          cache.sprites.set(key, await loadOnce(sheetLoads, key, () => loadSpriteSheet(el)));
        }
      }),
    );
  }

  return cache;
}

/** Apply a background spec to a canvas. */
export function applyBackground(canvas: Canvas, bg: BackgroundSpec): void {
  if (typeof bg === 'string') {
    if (bg === 'transparent' || bg === '') {
      canvas.clear();
    } else {
      canvas.clear(resolveColor(bg));
    }
    return;
  }

  if (bg.theme) {
    const theme = THEMES[bg.theme];
    if (!theme) {
      throw invalidParams(
        `Unknown theme "${bg.theme}". Valid themes: ${Object.keys(THEMES).join(', ')}.`,
      );
    }
    const bk = theme.background;
    if (bk.type === 'gradient-v') {
      canvas.gradientV(resolveColor(bk.from), resolveColor(bk.to));
    } else {
      canvas.clear(resolveColor(bk.color));
    }
    return;
  }

  if (bg.gradient) {
    const grad = bg.gradient;
    const from_ = resolveColor(grad.from);
    const to_ = resolveColor(grad.to);
    if (grad.type === 'v') {
      canvas.gradientV(from_, to_);
    } else if (grad.type === 'h') {
      canvas.gradientH(from_, to_);
    } else if (grad.type === 'r') {
      canvas.gradientRadial(canvas.width / 2, canvas.height / 2, canvas.width / 2, from_, to_);
    }
    return;
  }

  canvas.clear();
}

/** A scene element's layout entry: elements are placed as given and never refit. */
export type SceneLayoutEntry = LayoutEntry & { action: 'none' };

/**
 * The layout entry for an element drawn over `box` — its placed pixels, `dx`/`dy` included.
 * The element fits when the box lies wholly on the canvas.
 */
function placedEntry(
  element: number,
  type: SceneElement['type'],
  box: LayoutEntry['box'],
  canvas: Canvas,
): SceneLayoutEntry {
  return { element, type, box, fits: boxFits(box, canvas.width, canvas.height), action: 'none' };
}

/** A `line` or outline `circle` stroke, as the toolkit's `drawLine`/`drawCircle` take it. */
interface Stroke {
  antialias: boolean;
  width: number;
}

/** The element's stroke, each option at its default when omitted. */
function strokeOf(el: LineElement | CircleElement): Stroke {
  return { width: el.strokeWidth ?? 1, antialias: el.antialias ?? false };
}

/**
 * Whether the toolkit draws `stroke` as a band rather than a 1px Bresenham line or
 * midpoint circle, whose pixels stay within the endpoints or the diameter.
 */
function isBand({ width, antialias }: Stroke): boolean {
  return width > 1 || antialias;
}

/**
 * The box of every pixel a band line lights, on the canvas or off it — the toolkit's stroke
 * geometry: the major axis steps from one endpoint's pixel to the other's, and each step
 * covers `width/2 · √(1 + slope²)` either side of the centerline. Aliased, the endpoints
 * are floored and a pixel lights when its center lies in that half-open span; anti-aliased,
 * the endpoints are exact and a pixel lights when it overlaps the span at all.
 */
function bandLineBox(
  ex0: number,
  ey0: number,
  ex1: number,
  ey1: number,
  { width, antialias }: Stroke,
): LayoutEntry['box'] {
  const snap = antialias ? (v: number) => v : Math.floor;
  const [x0, y0, x1, y1] = [snap(ex0), snap(ey0), snap(ex1), snap(ey1)];
  const xMajor = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
  const [a0, b0, a1, b1] = xMajor ? [x0, y0, x1, y1] : [y0, x0, y1, x1];
  const slope = a1 === a0 ? 0 : (b1 - b0) / (a1 - a0);
  const half = (width / 2) * Math.sqrt(1 + slope * slope);
  const first = Math.floor(Math.min(a0, a1));
  const last = Math.floor(Math.max(a0, a1));
  // The centerline is straight, so its first and last steps bound it
  const [m0, m1] = [b0 + (first - a0) * slope, b0 + (last - a0) * slope];
  const lo = Math.min(m0, m1) - half;
  const hi = Math.max(m0, m1) + half;
  const minorFirst = antialias ? Math.floor(lo - 0.5) + 1 : Math.ceil(lo);
  const minorSpan = (antialias ? Math.ceil(hi + 0.5) : Math.ceil(hi)) - minorFirst;
  const majorSpan = last - first + 1;
  return xMajor
    ? { x: first, y: minorFirst, w: majorSpan, h: minorSpan }
    : { x: minorFirst, y: first, w: minorSpan, h: majorSpan };
}

/**
 * The box of every pixel a band ring lights: each pixel center nearer the circle's center
 * than `radius + width/2`, or `radius + width/2 + ½` anti-aliased, where the band's
 * coverage runs out.
 */
function bandRingBox(cx: number, cy: number, radius: number, stroke: Stroke): LayoutEntry['box'] {
  const reach = radius + stroke.width / 2 + (stroke.antialias ? 0.5 : 0);
  const x = Math.floor(cx - reach) + 1;
  const y = Math.floor(cy - reach) + 1;
  return { x, y, w: Math.ceil(cx + reach) - x, h: Math.ceil(cy + reach) - y };
}

/**
 * Composite an element's own scratch layer onto the canvas. `normal` lands each pixel
 * source-over at its alpha × `opacity`, so a soft edge keeps its falloff as the element
 * fades. Any other mode scales the layer's alpha by `opacity`, then blits the layer in
 * that mode.
 */
function compositeLayer(canvas: Canvas, layer: Canvas, opacity: number, blend: BlendMode): void {
  const fade = opacity / 100;
  if (blend === 'normal') {
    for (let y = 0; y < layer.height; y++) {
      for (let x = 0; x < layer.width; x++) {
        const [r, g, b, a] = layer.getPixelRgba(x, y);
        if (a > 0) canvas.blendPixel(x, y, [r, g, b], (a / 255) * fade);
      }
    }
    return;
  }
  if (fade < 1) {
    const { buffer } = layer;
    for (let i = 3; i < buffer.length; i += 4) buffer[i] = Math.round((buffer[i] ?? 0) * fade);
  }
  canvas.blit(layer, 0, 0, { mode: blend });
}

/** Render a single element onto a canvas at a specific frame. */
export function renderElement(
  canvas: Canvas,
  el: SceneElement,
  elIdx: number,
  frameIdx: number,
  totalFrames: number,
  assets: AssetCache,
  layoutEntries: SceneLayoutEntry[],
): void {
  // Compute keyframes / effects
  const kf: KeyframeMap | undefined = el.animate
    ? el.animate
    : el.effect
      ? compileEffect(el.effect.name, el.effect, totalFrames, elIdx)
      : undefined;

  const visible = kf
    ? Boolean(getKeyframeValue(kf, 'visible', frameIdx, el.visible ?? true))
    : (el.visible ?? true);
  if (!visible) return;

  const opacity = Math.max(
    0,
    Math.min(
      100,
      Number(
        kf ? getKeyframeValue(kf, 'opacity', frameIdx, el.opacity ?? 100) : (el.opacity ?? 100),
      ),
    ),
  );

  const dxAnim = Number(getKeyframeValue(kf, 'dx', frameIdx, 0));
  const dyAnim = Number(getKeyframeValue(kf, 'dy', frameIdx, 0));
  const dx = (el.dx ?? 0) + dxAnim;
  const dy = (el.dy ?? 0) + dyAnim;

  // A keyframed `color` stands in for the element's own `color` on this frame.
  const colorFrames = kf?.['color'];
  const keyframedColor = colorFrames ? interpolateColorKeyframe(colorFrames, frameIdx) : undefined;

  // Under opacity or a blend mode, the element draws on its own layer, composited at the end
  const blend = el.blend ?? 'normal';
  const target = opacity < 100 || blend !== 'normal' ? new Canvas(canvas.width) : canvas;

  switch (el.type) {
    case 'text': {
      // A copy: the per-frame color must not stick to the caller's style object.
      const style: TextStyle = { ...el.style };
      const color = keyframedColor ?? el.color;
      if (!style.color && color) style.color = color;
      const fontVariant = el.font ?? 'standard';
      const box = drawPlacedText(target, el.text, el.x, el.y, style, fontVariant, dx, dy);
      layoutEntries.push({
        ...placedEntry(elIdx, 'text', box, canvas),
        font: fontVariant,
        scale: style.scale ?? 1,
      });
      break;
    }

    case 'icon': {
      let paths: IconPaths;
      let viewBox: string;

      if (el.name) {
        // Own keys only: an Object.prototype name such as "constructor" is not an icon.
        const iconEntry = Object.hasOwn(ICONS, el.name) ? ICONS[el.name] : undefined;
        if (!iconEntry) {
          throw invalidParams(
            `Unknown icon "${el.name}". Use pixoo://reference/icons to browse available icons.`,
            { reason: 'unknown_icon' },
          );
        }
        paths = iconEntry;
        viewBox = iconEntry.viewBox;
      } else if (el.d) {
        paths = { fill: el.d };
        viewBox = el.viewBox ?? '0 0 16 16';
      } else {
        throw invalidParams('Icon element requires either "name" or "d" property.');
      }

      const box = drawPlacedIcon(
        target,
        paths,
        viewBox,
        el.x,
        el.y,
        {
          w: el.w,
          h: el.h,
          // Resolved even under a palette, so a bad color still fails as invalid_color.
          color: keyframedColor ?? el.color,
          palette: el.palette ? PALETTES[el.palette] : undefined,
        },
        dx,
        dy,
      );
      layoutEntries.push(placedEntry(elIdx, 'icon', box, canvas));
      break;
    }

    case 'rect': {
      const x = el.x + dx;
      const y = el.y + dy;
      const fill = keyframedColor ?? el.color;
      if (el.gradient) {
        const from_ = resolveColor(el.gradient.from);
        const to_ = resolveColor(el.gradient.to);
        // Fill row by row for gradient
        if (el.gradient.type === 'v') {
          for (let row = 0; row < el.h; row++) {
            const t = el.h <= 1 ? 0 : row / (el.h - 1);
            const c = lerpColor(from_, to_, t);
            target.drawLineH(x, y + row, el.w, c);
          }
        } else {
          for (let col = 0; col < el.w; col++) {
            const t = el.w <= 1 ? 0 : col / (el.w - 1);
            const c = lerpColor(from_, to_, t);
            target.drawLineV(x + col, y, el.h, c);
          }
        }
      } else if (fill) {
        target.fillRect(x, y, el.w, el.h, resolveColor(fill));
      }
      if (el.borderColor) {
        target.drawRect(x, y, el.w, el.h, resolveColor(el.borderColor), {
          width: el.strokeWidth ?? 1,
        });
      }
      layoutEntries.push(placedEntry(elIdx, 'rect', { x, y, w: el.w, h: el.h }, canvas));
      break;
    }

    case 'circle': {
      const cx = el.cx + dx;
      const cy = el.cy + dy;
      const colorSpec = keyframedColor ?? el.color;
      const color = colorSpec ? resolveColor(colorSpec) : ([255, 255, 255] as RGB);
      const stroke = strokeOf(el);
      if (el.fill !== false) {
        target.fillCircle(cx, cy, el.radius, color);
      } else {
        target.drawCircle(cx, cy, el.radius, color, stroke);
      }
      // The circle covers its center pixel plus `radius` on each side; a band ring reaches past it.
      const diameter = el.radius * 2 + 1;
      const box =
        el.fill === false && isBand(stroke)
          ? bandRingBox(cx, cy, el.radius, stroke)
          : { x: cx - el.radius, y: cy - el.radius, w: diameter, h: diameter };
      layoutEntries.push(placedEntry(elIdx, 'circle', box, canvas));
      break;
    }

    case 'line': {
      const colorSpec = keyframedColor ?? el.color;
      const color = colorSpec ? resolveColor(colorSpec) : ([255, 255, 255] as RGB);
      const x0 = el.x0 + dx;
      const y0 = el.y0 + dy;
      const x1 = el.x1 + dx;
      const y1 = el.y1 + dy;
      const stroke = strokeOf(el);
      target.drawLine(x0, y0, x1, y1, color, stroke);
      // A 1px line draws both endpoints, so it spans one pixel more than their distance.
      const box = isBand(stroke)
        ? bandLineBox(x0, y0, x1, y1, stroke)
        : {
            x: Math.min(x0, x1),
            y: Math.min(y0, y1),
            w: Math.abs(x1 - x0) + 1,
            h: Math.abs(y1 - y0) + 1,
          };
      layoutEntries.push(placedEntry(elIdx, 'line', box, canvas));
      break;
    }

    case 'progress': {
      const x = el.x + dx;
      const y = el.y + dy;
      const fillW = Math.round((Math.min(el.value, el.max) / el.max) * el.w);
      const trackColor = el.trackColor ? resolveColor(el.trackColor) : ([30, 30, 30] as RGB);
      target.fillRect(x, y, el.w, el.h, trackColor);

      if (fillW > 0) {
        if (el.palette) {
          const pal = PALETTES[el.palette];
          const from_ = resolveColor(pal.from);
          const to_ = resolveColor(pal.to);
          for (let col = 0; col < fillW; col++) {
            const t = fillW <= 1 ? 0 : col / (fillW - 1);
            const c = lerpColor(from_, to_, t);
            target.drawLineV(x + col, y, el.h, c);
          }
        } else {
          target.fillRect(x, y, fillW, el.h, [0, 200, 100]);
        }
      }

      let box = { x, y, w: el.w, h: el.h };
      if (el.label) {
        const width = measureText(el.label, { font: FONT_3x5 });
        const labelX = x + Math.floor(el.w / 2) - Math.floor(width / 2);
        const labelY = y + Math.floor((el.h - FONT_3x5.height) / 2);
        drawText(target, el.label, labelX, labelY, [200, 200, 200], { font: FONT_3x5 });
        const left = Math.min(x, labelX);
        const top = Math.min(y, labelY);
        box = {
          x: left,
          y: top,
          w: Math.max(x + el.w, labelX + width) - left,
          h: Math.max(y + el.h, labelY + FONT_3x5.height) - top,
        };
      }

      layoutEntries.push(placedEntry(elIdx, 'progress', box, canvas));
      break;
    }

    case 'sparkline': {
      const x = el.x + dx;
      const y = el.y + dy;
      const data = el.data;
      if (data.length < 2) break;

      const low = el.min ?? data.reduce((a, b) => Math.min(a, b));
      const high = el.max ?? data.reduce((a, b) => Math.max(a, b));
      const fraction = (v: number) => {
        if (high <= low) return el.max === undefined ? 0 : 1;
        if (v <= low) return 0;
        if (v >= high) return 1;
        const span = high - low;
        return Number.isFinite(span) ? (v - low) / span : (v / 2 - low / 2) / (high / 2 - low / 2);
      };
      const colorSpec = keyframedColor ?? el.color;
      const color = colorSpec ? resolveColor(colorSpec) : ([100, 200, 255] as RGB);

      if (el.kind === 'bar') {
        const gap = el.w >= 2 * data.length ? 1 : 0;
        for (const [i, value] of data.entries()) {
          const left = Math.floor((i * el.w) / data.length);
          const right = Math.floor(((i + 1) * el.w) / data.length);
          const h = Math.max(1, Math.round(fraction(value) * el.h));
          target.fillRect(x + left, y + el.h - h, Math.max(1, right - left - gap), h, color);
        }
      } else {
        // Scaled over w − 1 and h − 1, so the line fills exactly its w × h box.
        const stepX = (el.w - 1) / (data.length - 1);
        const bottom = y + el.h - 1;
        const rowOf = (v: number) => bottom - Math.round(fraction(v) * (el.h - 1));
        for (let i = 0; i < data.length - 1; i++) {
          const x0 = Math.round(x + i * stepX);
          const y0 = rowOf(data[i] ?? 0);
          const x1 = Math.round(x + (i + 1) * stepX);
          const y1 = rowOf(data[i + 1] ?? 0);
          target.drawLine(x0, y0, x1, y1, color);
        }
      }

      layoutEntries.push(placedEntry(elIdx, 'sparkline', { x, y, w: el.w, h: el.h }, canvas));
      break;
    }

    case 'bitmap': {
      const x = el.x + dx;
      const y = el.y + dy;
      for (let row = 0; row < el.rows.length; row++) {
        const rowStr = el.rows[row];
        if (!rowStr) continue;
        for (let col = 0; col < rowStr.length; col++) {
          const ch = rowStr[col];
          if (!ch || ch === ' ' || ch === '.') continue;
          const palIdx = Number.parseInt(ch, 16);
          const colorStr: string | undefined = el.palette[palIdx];
          assert(colorStr !== undefined, 'Missing bitmap palette entry');
          target.setPixel(x + col, y + row, resolveColor(colorStr));
        }
      }
      const widest = el.rows.reduce((max, row) => Math.max(max, row.length), 0);
      layoutEntries.push(
        placedEntry(elIdx, 'bitmap', { x, y, w: widest, h: el.rows.length }, canvas),
      );
      break;
    }

    case 'pixels': {
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const pt of el.data) {
        const x = pt.x + dx;
        const y = pt.y + dy;
        target.setPixel(x, y, resolveColor(keyframedColor ?? pt.color));
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
      const box =
        el.data.length === 0
          ? { x: 0, y: 0, w: 0, h: 0 }
          : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
      layoutEntries.push(placedEntry(elIdx, 'pixels', box, canvas));
      break;
    }

    case 'image': {
      const image = assets.images.get(el);
      if (image) {
        const frame = image.frames[image.frames.length === 1 ? 0 : frameIdx];
        assert(frame, 'Missing sampled scene frame');
        target.blit(frame, dx, dy);
      }
      const box = {
        x: (el.x ?? 0) + dx,
        y: (el.y ?? 0) + dy,
        w: el.w ?? canvas.width,
        h: el.h ?? canvas.height,
      };
      layoutEntries.push(placedEntry(elIdx, 'image', box, canvas));
      break;
    }

    case 'sprite': {
      const sprite = assets.sprites.get(spriteKey(el));
      if (sprite) {
        const scale = el.scale ?? 1;
        const spriteW = sprite.cols * scale;
        const spriteH = sprite.rows * scale;
        const px = el.x ?? 'center';
        const py = el.y ?? 0;
        const resolvedX = resolveX(px, spriteW, canvas.width, dx);
        const resolvedY = resolveY(py, spriteH, canvas.height, dy);

        const bodyColor = el.bodyColor ? resolveColor(el.bodyColor) : sprite.bodyColor;
        const darkColor = el.darkColor ? resolveColor(el.darkColor) : sprite.darkColor;

        renderSprite(target, sprite.grid, {
          scale,
          x: resolvedX,
          y: resolvedY,
          bodyColor,
          darkColor,
          originalBodyColor: sprite.bodyColor,
          originalDarkColor: sprite.darkColor,
        });

        const box = { x: resolvedX, y: resolvedY, w: spriteW, h: spriteH };
        layoutEntries.push(placedEntry(elIdx, 'sprite', box, canvas));
      }
      break;
    }
  }

  if (target !== canvas) compositeLayer(canvas, target, opacity, blend);
}

/** Render a complete frame. */
export function renderFrame(
  frameIdx: number,
  totalFrames: number,
  background: BackgroundSpec,
  elements: SceneElement[],
  assets: AssetCache,
  size: 16 | 32 | 64 = 64,
): { canvas: Canvas; layoutEntries: SceneLayoutEntry[] } {
  const canvas = new Canvas(size);
  const layoutEntries: SceneLayoutEntry[] = [];

  applyBackground(canvas, background);

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el) renderElement(canvas, el, i, frameIdx, totalFrames, assets, layoutEntries);
  }

  return { canvas, layoutEntries };
}

/** Render all frames of a scene. */
export async function renderScene(
  background: BackgroundSpec,
  elements: SceneElement[],
  frameCount: number,
  ctx: Context,
  size: PixooSize = 64,
  speedMs = 150,
): Promise<{ frames: Canvas[]; layoutEntries: SceneLayoutEntry[]; notices: string[] }> {
  const prepared = elements.map((el, index) => {
    if (el.animate) return { ...el, animate: orderedTracks(el.animate) };
    if (el.effect)
      return { ...el, animate: compileEffect(el.effect.name, el.effect, frameCount, index) };
    return el;
  });
  const assets = await preloadAssets(prepared, ctx, size, frameCount, speedMs);
  const firstDraw = new Map<number, SceneLayoutEntry>();
  const frames: Canvas[] = [];

  for (let i = 0; i < frameCount; i++) {
    ctx.signal.throwIfAborted();
    const { canvas, layoutEntries } = renderFrame(
      i,
      frameCount,
      background,
      prepared,
      assets,
      size,
    );
    frames.push(canvas);
    for (const entry of layoutEntries) {
      const index = entry.element;
      if (firstDraw.has(index)) continue;
      const element = prepared[index];
      assert(element, 'Missing scene element for layout entry');
      if (drawsOnFrame(element, index, i, frameCount)) firstDraw.set(index, entry);
    }
  }

  const notices: string[] = [];
  for (const [index, el] of prepared.entries()) {
    if (el.type === 'image') {
      const notice = assets.images.get(el)?.notice;
      if (notice) notices.push(`Image element ${index} ${notice}`);
    }
    if (el.type === 'sparkline' && (el.min !== undefined || el.max !== undefined)) {
      let count = 0;
      for (const v of el.data) {
        if ((el.min !== undefined && v < el.min) || (el.max !== undefined && v > el.max)) count++;
      }
      if (count)
        notices.push(
          `Sparkline element ${index} clamped ${count} value${count === 1 ? '' : 's'} to the chart range.`,
        );
    }
  }
  if (frameCount > 1 && firstDraw.size < prepared.length) {
    const hidden = prepared.flatMap((el, i) =>
      firstDraw.has(i) ? [] : [`element ${i} (${el.type})`],
    );
    notices.push(`Never drawn in this scene: ${hidden.join(', ')}. Check visibility and opacity.`);
  }
  return {
    frames,
    layoutEntries: [...firstDraw.values()].sort((a, b) => a.element - b.element),
    notices,
  };
}
