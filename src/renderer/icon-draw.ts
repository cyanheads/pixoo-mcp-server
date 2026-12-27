/**
 * @fileoverview Icon drawing: an icon's SVG paths in one color, or as a top-to-bottom
 * palette ramp, placed the way a scene `icon` element places them. Browser-safe: it imports
 * the toolkit's `/core` entry, never the main barrel (which loads `sharp`), so a page bundle
 * can carry it.
 * @module renderer/icon-draw
 */

import {
  Canvas,
  lerpColor,
  type RGB,
  renderSvgPath,
  resolveColor,
} from '@cyanheads/pixoo-toolkit/core';
import type { IconPaths } from './icons.js';
import { resolveX, resolveY, type SemanticX, type SemanticY } from './text-engine.js';
import type { GradientStop } from './themes.js';

/** Size and ink of a placed icon — a scene `icon` element's, or `pixoo.icon`'s options. */
export interface IconLook {
  /** Ink color (default white). Resolved even under a palette, so a bad one still throws. */
  color?: string | undefined;
  /** Render height in pixels (default 12). */
  h?: number | undefined;
  /** Gradient stop that ramps the icon top to bottom in place of `color`. */
  palette?: GradientStop | undefined;
  /** Render width in pixels (default 12). */
  w?: number | undefined;
}

/**
 * Draw an icon placed the way a scene `icon` element places it: `w`/`h` default to 12,
 * `x`/`y` (default 0) resolve against the canvas for that size, then shift by `dx`/`dy`,
 * and `viewBox` (`"minX minY W H"`) maps the source origin and dimensions into the
 * box. A palette ramps the icon top to bottom; otherwise it draws in `color`. The scene
 * renderer and the `pixoo` page runtime both place icons here. Returns the drawn box.
 */
export function drawPlacedIcon(
  canvas: Canvas,
  paths: IconPaths,
  viewBox: string,
  x: SemanticX = 0,
  y: SemanticY = 0,
  { w = 12, h = 12, color, palette }: IconLook = {},
  dx = 0,
  dy = 0,
): { x: number; y: number; w: number; h: number } {
  const px = resolveX(x, w, canvas.width, dx);
  const py = resolveY(y, h, canvas.height, dy);
  const rgb: RGB = color ? resolveColor(color) : [255, 255, 255];
  const [minX, minY, width, height] = parseViewBox(viewBox);
  const svgViewBox: [number, number] = [width, height];
  // The toolkit scales from (0,0). Translate its drawing origin, never the layout box.
  const targetRect: Rect = [px - (minX / width) * w, py - (minY / height) * h, w, h];
  if (palette) {
    renderIconRamp(canvas, paths, svgViewBox, targetRect, palette);
  } else {
    drawIconPaths(canvas, paths, rgb, svgViewBox, targetRect);
  }
  return { x: px, y: py, w, h };
}

type Rect = [number, number, number, number];

/** Parse a validated SVG viewBox. Keep empty fields between repeated commas invalid. */
export function parseViewBox(value: string): Rect {
  const parts = value.trim().split(/\s*,\s*|\s+/);
  if (parts.length > 4) return [NaN, NaN, NaN, NaN];
  const [x = NaN, y = NaN, w = NaN, h = NaN] = parts.map((part) =>
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(part) ? Number(part) : NaN,
  );
  return [x, y, w, h];
}

/**
 * Strokes floor their coordinates. Center each fill on the resulting pixel, keeping
 * the sun's radius of 3 and the arrowheads' half-span and depth of 5 in a 16-unit box.
 * An odd span and whole-pixel depth keep both sloping edges off pixel centers, where
 * the SVG scanline's inclusive left and exclusive right would break symmetry.
 */
function alignedBox(shape: NonNullable<IconPaths['fillBox']> | 'rays', [x, y, w, h]: Rect): Rect {
  const cx = Math.floor(x + w / 2);
  const cy = Math.floor(y + h / 2);
  if (shape === 'disk' || shape === 'rays') {
    // Opposing rays get the same number of pixels on each side of the disk.
    const rx = Math.floor(shape === 'disk' ? (3 * w) / 16 : Math.max(0, w - 1) / 2);
    const ry = Math.floor(shape === 'disk' ? (3 * h) / 16 : Math.max(0, h - 1) / 2);
    return [cx - rx, cy - ry, 2 * rx + 1, 2 * ry + 1];
  }

  const vertical = shape === 'up' || shape === 'down';
  const radius = Math.ceil((5 * (vertical ? w : h)) / 16) - 1;
  const depth = Math.max(1, Math.round((5 * (vertical ? h : w)) / 16));
  if (vertical) {
    const top = shape === 'up' ? Math.floor(y + h / 8) : Math.ceil(y + (7 * h) / 8) - depth;
    return [cx - radius, top, 2 * radius + 1, depth];
  }
  // Include the shaft's last column so the right head runs all the way into its tip.
  const left = shape === 'left' ? Math.floor(x + w / 8) : Math.floor(x + (7 * w) / 8) + 1 - depth;
  return [left, cy - radius, depth, 2 * radius + 1];
}

/** Draw an icon's filled parts, then its stroked parts, in one color. */
function drawIconPaths(
  canvas: Canvas,
  paths: IconPaths,
  color: RGB,
  svgViewBox: [number, number],
  targetRect: Rect,
): void {
  if (paths.fill) {
    const box = paths.fillBox ? alignedBox(paths.fillBox, targetRect) : targetRect;
    // A circle sampled in a 3×3 box loses all four corners and reads as another ray.
    if (paths.fillBox === 'disk' && box[2] === 3 && box[3] === 3) {
      canvas.fillRect(...box, color);
    } else {
      renderSvgPath(canvas, paths.fill, color, svgViewBox, box);
    }
  }
  if (paths.stroke) {
    const box = paths.fillBox === 'disk' ? alignedBox('rays', targetRect) : targetRect;
    renderSvgPath(canvas, paths.stroke, color, svgViewBox, box, { mode: 'stroke' });
  }
}

/**
 * Render an icon as a top-to-bottom ramp, the way a text palette paints glyphs: the icon's
 * top ink row takes `stop.from`, its bottom ink row `stop.to`, and each row between takes
 * its even step. Only ink that lands on the canvas counts, so an icon clipped by an edge
 * ramps across the rows still visible.
 */
function renderIconRamp(
  canvas: Canvas,
  paths: IconPaths,
  svgViewBox: [number, number],
  targetRect: Rect,
  stop: GradientStop,
): void {
  const mask = new Canvas(canvas.width);
  drawIconPaths(mask, paths, [255, 255, 255], svgViewBox, targetRect);
  const inkAt = (x: number, y: number) => mask.getPixelRgba(x, y)[3] > 0;

  const rows: number[] = [];
  for (let y = 0; y < mask.height; y++) {
    for (let x = 0; x < mask.width; x++) {
      if (inkAt(x, y)) {
        rows.push(y);
        break;
      }
    }
  }
  const top = rows[0];
  const bottom = rows.at(-1);
  if (top === undefined || bottom === undefined) return;

  const from = resolveColor(stop.from);
  const to = resolveColor(stop.to);
  for (const y of rows) {
    const color = lerpColor(from, to, bottom === top ? 0 : (y - top) / (bottom - top));
    for (let x = 0; x < mask.width; x++) {
      if (inkAt(x, y)) canvas.setPixel(x, y, color);
    }
  }
}
