/**
 * @fileoverview Check custom icon geometry before scene asset loads and frame rendering.
 * @module renderer/validate-icons
 */
import { invalidParams } from '@cyanheads/mcp-ts-core/errors';
import { type Point, parseSvgPathSubpaths } from '@cyanheads/pixoo-toolkit/core';
import { parseViewBox } from './icon-draw.js';

/** A path can have empty subpaths, holes, and self-intersections. Test each ring separately. */
function spansArea(points: Point[]): boolean {
  const first = points[0];
  if (!first) return false;
  const second = points.find((p) => p.x !== first.x || p.y !== first.y);
  if (!second) return false;
  // Normalize each vector before the cross product so tiny SVG units don't underflow.
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  const scale = Math.max(Math.abs(dx), Math.abs(dy));
  return points.some((point) => {
    const x = point.x - first.x;
    const y = point.y - first.y;
    const length = Math.max(Math.abs(x), Math.abs(y));
    return length > 0 && (x / length) * (dy / scale) !== (y / length) * (dx / scale);
  });
}

/**
 * The toolkit samples arcs at unit scale when parsing and at target scale when
 * rendering. A small arc can collapse to its chord only during validation. To
 * distinguish it from a straight line, retest complete nonzero arcs with a large
 * sweep. Preserve endpoints so coincident ones still contribute no segment.
 */
function expandArcs(path: string): string {
  const number = /[\s,]*([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)/y;
  const flag = /[\s,]*([01])/y;
  return path.replace(/[Aa]([^MmLlHhVvZzCcSsQqTtAa]*)/g, (command: string, args: string) => {
    let offset = 0;
    let expanded = command.charAt(0);
    while (offset < args.length) {
      const values: string[] = [];
      for (const token of [number, number, number, flag, flag, number, number]) {
        token.lastIndex = offset;
        const value = token.exec(args)?.[1];
        if (value === undefined) return expanded;
        values.push(value);
        offset = token.lastIndex;
      }
      const [rx, ry, , , , x, y] = values;
      expanded += Number(rx) && Number(ry) ? ` 2 2 0 1 1 ${x} ${y}` : ` ${values.join(' ')}`;
    }
    return expanded;
  });
}

/** Reject invalid icon inputs with their scene index, even on hidden or clipped layers. */
export function validateIcon(
  icon: {
    name?: string | undefined;
    d?: string | undefined;
    viewBox?: string | undefined;
    w?: number | undefined;
    h?: number | undefined;
  },
  index: number,
): void {
  const invalid = (message: string) =>
    invalidParams(`elements[${index}]: ${message}`, { reason: 'invalid_icon' });
  if ((icon.name !== undefined) === (icon.d !== undefined) || icon.name?.trim() === '') {
    throw invalid('Specify exactly one icon name or path d.');
  }
  if (icon.d === undefined) return;
  const [x, y, w, h] = parseViewBox(icon.viewBox ?? '0 0 16 16');
  const width = icon.w ?? 12;
  const height = icon.h ?? 12;
  if (!(w > 0 && h > 0) || ![w, h, (x / w) * width, (y / h) * height].every(Number.isFinite)) {
    throw invalid('Invalid SVG viewBox. Expected minX minY width height with positive dimensions.');
  }
  const rings = parseSvgPathSubpaths(icon.d);
  if (
    rings.some((ring) =>
      ring.some((p) => !Number.isFinite((p.x / w) * width) || !Number.isFinite((p.y / h) * height)),
    )
  ) {
    throw invalid('The SVG path has non-finite coordinates.');
  }
  if (
    !rings.some(spansArea) &&
    !(/[Aa]/.test(icon.d) && parseSvgPathSubpaths(expandArcs(icon.d)).some(spansArea))
  )
    throw invalid('The SVG path d has no fillable shape.');
}
