/**
 * @fileoverview pixoo_compose_scene tool — full scene composition with layered elements.
 * @module mcp-server/tools/definitions/pixoo-compose-scene.tool
 */

import * as path from 'node:path';
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { Canvas, NAMED_COLORS, type PixooSize, savePng } from '@cyanheads/pixoo-toolkit';
import { getServerConfig } from '@/config/server-config.js';
import { ImageSourceSchema, SpritePathSchema } from '@/mcp-server/tools/asset-source-schema.js';
import { pushKeepingPreview, visibilityNotice } from '@/mcp-server/tools/device-push.js';
import { formatDeviceState, pushDeviceStateSchema } from '@/mcp-server/tools/device-state.js';
import { FinishSchema } from '@/mcp-server/tools/finish-schema.js';
import { ICONS } from '@/renderer/icons.js';
import { numericValue } from '@/renderer/keyframes.js';
import { MAX_FRAMES } from '@/renderer/load-frames.js';
import {
  autoSavePreview,
  buildContactSheet,
  encodePanelGif,
  type PreviewWriter,
  saveGifPreview,
  savePanelGif,
  savePngPreview,
} from '@/renderer/preview.js';
import { renderScene } from '@/renderer/scene-renderer.js';
import {
  describeMissingNumerals,
  FONT_FACES,
  FONT_VARIANTS,
  fallbackGlyphNotice,
  missingGlyphs,
} from '@/renderer/text-engine.js';
import { validateIcon } from '@/renderer/validate-icons.js';
import {
  type DeviceStateSnapshot,
  getPixooService,
  MAX_FRAME_PUSH,
} from '@/services/pixoo/pixoo-service.js';

// --- Shared sub-schemas ---

/*
 * Every input object is a z.strictObject: an unknown key fails validation by its full
 * path, naming the keys that object accepts, instead of being dropped.
 */

const EffectSchema = z
  .strictObject({
    name: z
      .enum([
        'float',
        'scroll-left',
        'scroll-right',
        'pulse',
        'blink',
        'twinkle',
        'drift',
        'fade-in',
        'fade-out',
      ])
      .describe('Named animation preset.'),
    amplitude: z
      .number()
      .optional()
      .describe(
        'Effect intensity (default 2 for motion effects). float: vertical swing of ±amplitude px. drift: horizontal swing of ±4 × amplitude px. scroll-left, scroll-right: speed — the element moves 2 × amplitude px per frame from where it is placed and never wraps, so start it at the edge it enters from and give it enough frames to cross. pulse, twinkle: 0–1 depth of the opacity dip below 100 (default 0.5 and 0.6). Other effects ignore it.',
      ),
    period: z
      .number()
      .optional()
      .describe(
        'Cycle length in frames. Defaults to the scene frame count. Set at least 2 for blink and a positive value for float, drift, pulse or twinkle. Ignored by scroll-left, scroll-right, fade-in and fade-out.',
      ),
    phase: z
      .number()
      .optional()
      .describe(
        'Phase offset 0–1 to stagger this element relative to others (0.5 = half-cycle offset). Ignored by scroll-left, scroll-right, fade-in and fade-out.',
      ),
  })
  .superRefine(({ name, period }, ctx) => {
    if (period === undefined || name.startsWith('scroll-') || name.startsWith('fade-')) return;
    if (name === 'blink' ? period < 2 : period <= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['period'],
        message:
          name === 'blink'
            ? 'Set blink period to at least 2 frames.'
            : `Set ${name} period to a value greater than 0.`,
      });
    }
  })
  .describe('Named animation effect preset.');

/** A `[[frame, value], ...]` track of at least one keyframe, each value checked by `value`. */
function keyframeTrack<T extends z.ZodType>(value: T, description: string) {
  return z
    .array(z.tuple([z.number().describe('Frame index.'), value]))
    .min(
      1,
      'A keyframe track needs at least one [frame, value] entry; omit the property to leave it unanimated.',
    )
    .describe(description);
}

const NUMERIC_KEYFRAME_ERROR = 'Expected a number or a numeric string such as "40" or "-2.5".';

const NumericKeyframeValue = z
  .union([z.number(), z.string()], { error: NUMERIC_KEYFRAME_ERROR })
  .refine((value) => numericValue(value) !== undefined, NUMERIC_KEYFRAME_ERROR)
  .describe('Value at this frame: a number, or a numeric string such as "40" read as that number.');

const AnimateSchema = z
  .strictObject({
    dx: keyframeTrack(
      NumericKeyframeValue,
      'X offset keyframes in pixels, added to dx and interpolated between keyframes.',
    ).optional(),
    dy: keyframeTrack(
      NumericKeyframeValue,
      'Y offset keyframes in pixels, added to dy and interpolated between keyframes.',
    ).optional(),
    opacity: keyframeTrack(
      NumericKeyframeValue,
      'Opacity keyframes 0–100, interpolated between keyframes.',
    ).optional(),
    visible: keyframeTrack(
      z.boolean().describe('Whether the element shows at this frame.'),
      'Visibility keyframes: true or false, switching at the midpoint between keyframes.',
    ).optional(),
    color: keyframeTrack(
      z.union([z.number(), z.string(), z.boolean()]).describe('Color at this frame.'),
      "Color keyframes (hex or named), interpolated through RGB; each frame's value stands in for the element's color (on pixels, every point's color).",
    ).optional(),
  })
  .describe(
    'Raw keyframe tracks by property: { dx | dy | opacity | visible | color: [[frame, value], ...] }.',
  );

/** Keyframe tracks for an element with no color field: bitmap, progress, image, sprite. */
const ColorlessAnimateSchema = AnimateSchema.omit({ color: true }).describe(
  'Raw keyframe tracks by property: { dx | dy | opacity | visible: [[frame, value], ...] }. This element has no color field, so there is no color track.',
);

const BaseElementProps = {
  visible: z.boolean().optional().describe('Whether the element is visible (default: true).'),
  opacity: z.number().int().min(0).max(100).optional().describe('Opacity 0–100 (default: 100).'),
  blend: z
    .enum(['normal', 'add', 'screen', 'multiply'])
    .optional()
    .describe(
      'How the element combines with what lies beneath it (default: normal, drawn over it). add sums the light of both, clamped at full brightness — for glows and light beams; screen brightens more gently; multiply darkens.',
    ),
  dx: z.number().int().optional().describe('X offset nudge in pixels.'),
  dy: z.number().int().optional().describe('Y offset nudge in pixels.'),
  effect: EffectSchema.optional().describe(
    'Named animation preset for this element; its motion needs 2 or more frames. Set either effect or animate, not both.',
  ),
};

/** Shared props, spread last, for an element whose color an animate track can drive. */
const ColoredElementProps = {
  ...BaseElementProps,
  animate: AnimateSchema.optional().describe(
    'Raw keyframe animation map for this element. Set either effect or animate, not both.',
  ),
};

/** Shared props, spread last, for an element with no color field. */
const ColorlessElementProps = {
  ...BaseElementProps,
  animate: ColorlessAnimateSchema.optional().describe(
    'Raw keyframe animation map for this element (no color track). Set either effect or animate, not both.',
  ),
};

const XPosSchema = z
  .union([
    z.number().describe('Absolute pixel X coordinate (0 = left edge).'),
    z.enum(['left', 'center', 'right']).describe('Semantic horizontal alignment.'),
  ])
  .describe('X position: integer pixel or semantic alignment.');

const YPosSchema = z
  .union([
    z.number().describe('Absolute pixel Y coordinate (0 = top edge).'),
    z.enum(['top', 'center', 'bottom']).describe('Semantic vertical alignment.'),
  ])
  .describe('Y position: integer pixel or semantic alignment.');

const StyleSchema = z
  .strictObject({
    palette: z
      .union([
        z
          .enum(['ember', 'ice', 'neon', 'fire', 'lavender', 'claude', 'mono'])
          .describe('Named built-in color palette for the vertical ramp.'),
        z
          .strictObject({
            from: z.string().describe('Top color.'),
            to: z.string().describe('Bottom color.'),
          })
          .describe('Custom gradient stop: specify top and bottom colors directly.'),
      ])
      .optional()
      .describe('Palette name or custom gradient stop for vertical color ramp.'),
    shadow: z.boolean().optional().describe('Drop shadow.'),
    outline: z.boolean().optional().describe('1px outline.'),
    scale: z.number().int().min(1).max(8).optional().describe('Integer pixel scale multiplier.'),
    color: z.string().optional().describe('Flat color override.'),
  })
  .describe('Text style options.');

// --- Element schemas ---

const TextElementSchema = z
  .strictObject({
    type: z.literal('text').describe('Text element type.'),
    text: z.string().describe('Text content to render.'),
    x: XPosSchema.optional().describe('X position (default: 0).'),
    y: YPosSchema.optional().describe('Y position (default: 0).'),
    color: z.string().optional().describe('Flat text color.'),
    font: z
      .enum(FONT_VARIANTS)
      .optional()
      .describe(
        'Font variant (default: standard): standard (5×7) or compact (3×5), each printable ASCII plus ° ← ↑ → ↓ ▲ ▼ ♥ · …; or numerals (11×18 digits for clocks and readouts), which draws only 0–9, space, and : . - + / % ° ?, so text holding any other character is rejected — put units and labels in a separate standard or compact text element.',
      ),
    style: StyleSchema.optional().describe('Text style options.'),
    ...ColoredElementProps,
  })
  .superRefine((el, ctx) => {
    if (el.font !== 'numerals') return;
    const missing = missingGlyphs(el.text, FONT_FACES.numerals);
    if (missing.length === 0) return;
    ctx.addIssue({
      code: 'custom',
      path: ['text'],
      message: `${describeMissingNumerals(missing)} Put units and labels in a separate text element in the standard or compact font.`,
    });
  });

const IconElementSchema = z.strictObject({
  type: z.literal('icon').describe('Icon element type.'),
  name: z
    .string()
    .optional()
    .describe(
      'Built-in icon name (see pixoo://reference/icons). Supply exactly one of name and d.',
    ),
  d: z
    .string()
    .optional()
    .describe('Custom filled SVG path d attribute instead of a built-in name.'),
  viewBox: z
    .string()
    .optional()
    .describe(
      'Custom path coordinates: minX minY width height, separated by spaces or commas. Width and height must be positive. Defaults to "0 0 16 16".',
    ),
  x: XPosSchema.optional().describe('X position.'),
  y: YPosSchema.optional().describe('Y position.'),
  w: z.number().int().min(1).max(256).optional().describe('Render width in pixels (default: 12).'),
  h: z.number().int().min(1).max(256).optional().describe('Render height in pixels (default: 12).'),
  color: z.string().optional().describe('Icon color (default: white).'),
  palette: z
    .enum(['ember', 'ice', 'neon', 'fire', 'lavender', 'claude', 'mono'])
    .optional()
    .describe(
      "Named palette painted as a top-to-bottom color ramp from the icon's top row to its bottom row. Takes precedence over color.",
    ),
  ...ColoredElementProps,
});

const RectElementSchema = z
  .strictObject({
    type: z.literal('rect').describe('Rectangle element type.'),
    x: z.number().int().describe('X coordinate.'),
    y: z.number().int().describe('Y coordinate.'),
    w: z.number().int().min(1).describe('Width in pixels.'),
    h: z.number().int().min(1).describe('Height in pixels.'),
    color: z.string().optional().describe('Fill color.'),
    gradient: z
      .strictObject({
        type: z.enum(['v', 'h']).describe('v = vertical, h = horizontal.'),
        from: z.string().describe('Start color.'),
        to: z.string().describe('End color.'),
      })
      .optional()
      .describe('Gradient fill.'),
    borderColor: z
      .string()
      .optional()
      .describe('Border color. The border is drawn inside the rect, strokeWidth pixels thick.'),
    strokeWidth: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        'Border thickness in whole pixels, growing inward from the rect edge (default: 1). Requires borderColor.',
      ),
    ...ColoredElementProps,
  })
  .refine((el) => el.strokeWidth === undefined || Boolean(el.borderColor), {
    error:
      'strokeWidth sets the thickness of the borderColor border; set borderColor, or drop strokeWidth.',
    path: ['strokeWidth'],
  });

/** The error for a stroke field on a circle that fills, which draws no outline. */
const filledCircleError = (field: string) =>
  `${field} applies to an outline circle only; set fill: false, or drop ${field}.`;

const CircleElementSchema = z
  .strictObject({
    type: z.literal('circle').describe('Circle element type.'),
    cx: z.number().int().describe('Center X coordinate.'),
    cy: z.number().int().describe('Center Y coordinate.'),
    radius: z.number().int().min(1).describe('Radius in pixels.'),
    color: z.string().optional().describe('Circle color.'),
    fill: z.boolean().optional().describe('Filled or outline only (default: true).'),
    strokeWidth: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        'Outline thickness in whole pixels, centered on the circle (default: 1). Outline circles only (fill: false).',
      ),
    antialias: z
      .boolean()
      .optional()
      .describe(
        'Shade each outline pixel by how much of it the ring covers, for a smooth curve (default: false, hard pixel edges). Outline circles only (fill: false).',
      ),
    ...ColoredElementProps,
  })
  .refine((el) => el.fill === false || el.strokeWidth === undefined, {
    error: filledCircleError('strokeWidth'),
    path: ['strokeWidth'],
  })
  .refine((el) => el.fill === false || el.antialias === undefined, {
    error: filledCircleError('antialias'),
    path: ['antialias'],
  });

const LineElementSchema = z.strictObject({
  type: z.literal('line').describe('Line element type.'),
  x0: z.number().int().describe('Start X coordinate.'),
  y0: z.number().int().describe('Start Y coordinate.'),
  x1: z.number().int().describe('End X coordinate.'),
  y1: z.number().int().describe('End Y coordinate.'),
  color: z.string().optional().describe('Line color.'),
  strokeWidth: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe('Line thickness in whole pixels, centered on the line (default: 1).'),
  antialias: z
    .boolean()
    .optional()
    .describe(
      'Shade each pixel by how much of it the line covers, for smooth diagonals (default: false, hard pixel edges).',
    ),
  ...ColoredElementProps,
});

const ProgressElementSchema = z.strictObject({
  type: z.literal('progress').describe('Progress bar widget type.'),
  x: z.number().int().describe('X coordinate.'),
  y: z.number().int().describe('Y coordinate.'),
  w: z.number().int().min(1).describe('Width in pixels.'),
  h: z.number().int().min(1).describe('Height in pixels.'),
  value: z.number().describe('Current value.'),
  max: z.number().describe('Maximum value.'),
  palette: z
    .enum(['ember', 'ice', 'neon', 'fire', 'lavender', 'claude', 'mono'])
    .optional()
    .describe('Named palette for gradient fill.'),
  trackColor: z.string().optional().describe('Background track color.'),
  label: z
    .string()
    .optional()
    .describe(
      'Label centered in the 3×5 font. It can extend beyond the bar and is included in the layout box.',
    ),
  ...ColorlessElementProps,
});

const SparklineElementSchema = z
  .strictObject({
    type: z.literal('sparkline').describe('Sparkline chart widget type.'),
    x: z.number().int().describe('X coordinate.'),
    y: z.number().int().describe('Y coordinate.'),
    w: z.number().int().min(2).describe('Width in pixels.'),
    h: z.number().int().min(2).describe('Height in pixels.'),
    data: z
      .array(z.number())
      .min(2)
      .describe(
        'Data points scaled to their own range unless min or max is set. Out-of-range values draw at the nearest edge.',
      ),
    min: z
      .number()
      .optional()
      .describe('Lower edge of the chart, defaulting to the smallest value.'),
    max: z
      .number()
      .optional()
      .describe(
        'Upper edge of the chart, defaulting to the largest value. Must exceed an explicit min.',
      ),
    color: z.string().optional().describe('Line or bar color.'),
    kind: z.enum(['line', 'bar']).optional().describe('Chart style (default: line).'),
    ...ColoredElementProps,
  })
  .refine(({ min, max }) => min === undefined || max === undefined || min < max, {
    path: ['max'],
    error: 'Set max greater than min, or omit one bound to scale from the data.',
  });

const BitmapElementSchema = z
  .strictObject({
    type: z.literal('bitmap').describe('Bitmap element using palette indices.'),
    x: z.number().int().describe('X coordinate.'),
    y: z.number().int().describe('Y coordinate.'),
    rows: z
      .array(z.string())
      .describe(
        'Row strings of hex palette indices (0–F, either case). A space or "." is transparent.',
      ),
    palette: z
      .array(z.string())
      .describe('Colors indexed by hex digit. Only the first 16 entries are addressable.'),
    ...ColorlessElementProps,
  })
  .superRefine(({ rows, palette }, ctx) => {
    for (const [row, text] of rows.entries()) {
      for (const [column, char] of Array.from(text).entries()) {
        if (char === ' ' || char === '.' || Number.parseInt(char, 16) < palette.length) continue;
        const last = Math.min(15, palette.length - 1)
          .toString(16)
          .toUpperCase();
        const recovery =
          palette.length === 0
            ? 'An empty palette accepts only transparent cells.'
            : `Use ${last === '0' ? '0' : `0–${last}`} for this ${palette.length}-color palette.`;
        ctx.addIssue({
          code: 'custom',
          path: ['rows', row],
          message: `At column ${column}, ${JSON.stringify(char)} is not a palette index. ${recovery} Use a space or "." for transparent.`,
        });
        return;
      }
    }
  });

const PixelsElementSchema = z.strictObject({
  type: z.literal('pixels').describe('Sparse pixel dots element.'),
  data: z
    .array(
      z
        .strictObject({
          x: z.number().int().describe('Pixel X coordinate.'),
          y: z.number().int().describe('Pixel Y coordinate.'),
          color: z.string().describe('Pixel color.'),
        })
        .describe('A single pixel: position and color.'),
    )
    .describe('Array of pixel positions and colors.'),
  ...ColoredElementProps,
});

const ImageElementSchema = z.strictObject({
  type: z.literal('image').describe('Image element (absolute local path or https URL).'),
  source: ImageSourceSchema.describe(
    'Absolute local file path or https (not http) URL. Animated GIF and WebP images loop at their source delays, sampled at scene speed. A one-frame scene uses the first image.',
  ),
  x: z.number().int().optional().describe('X offset on canvas (default: 0).'),
  y: z.number().int().optional().describe('Y offset on canvas (default: 0).'),
  w: z.number().int().min(1).max(256).optional().describe('Target width (default: canvas width).'),
  h: z
    .number()
    .int()
    .min(1)
    .max(256)
    .optional()
    .describe('Target height (default: canvas height).'),
  fit: z
    .enum(['contain', 'cover', 'fill'])
    .optional()
    .describe('Resize fit mode (default: contain).'),
  kernel: z
    .enum(['nearest', 'lanczos3', 'mitchell'])
    .optional()
    .describe('Resize kernel: nearest for pixel art, lanczos3 for photos (default: nearest).'),
  finish: FinishSchema.optional(),
  ...ColorlessElementProps,
});

const SpriteElementSchema = z.strictObject({
  type: z.literal('sprite').describe('One image reduced to body and dark colors.'),
  path: SpritePathSchema.describe(
    'Absolute local path to one image. The visible bounds are sampled as a whole. Transparent and near-white samples leave empty cells.',
  ),
  cols: z
    .number()
    .int()
    .min(1)
    .max(64)
    .describe('Output cells across, equal to pixel width at scale 1.'),
  rows: z
    .number()
    .int()
    .min(1)
    .max(64)
    .describe('Output cells down, equal to pixel height at scale 1.'),
  x: XPosSchema.optional().describe('X position (default: center).'),
  y: z.number().int().optional().describe('Y position (default: 0).'),
  scale: z
    .number()
    .int()
    .min(1)
    .max(64)
    .optional()
    .describe('Pixel scale factor: each sprite cell renders as a scale × scale block.'),
  bodyColor: z
    .string()
    .optional()
    .describe('Override the body color for all visible cells except dark ones.'),
  darkColor: z
    .string()
    .optional()
    .describe('Override the second color, used for dark cells such as eyes.'),
  ...ColorlessElementProps,
});

const ElementSchema = z
  .discriminatedUnion('type', [
    TextElementSchema.describe('Styled text element rendered at a position.'),
    IconElementSchema.describe('Built-in or custom SVG icon element.'),
    RectElementSchema.describe('Filled, gradient, or bordered rectangle element.'),
    CircleElementSchema.describe('Filled or outline circle element.'),
    LineElementSchema.describe('Straight line element, 1px wide unless strokeWidth is set.'),
    ProgressElementSchema.describe('Horizontal progress bar widget.'),
    SparklineElementSchema.describe('Sparkline chart widget (line or bar).'),
    BitmapElementSchema.describe('Bitmap element using explicit palette indices.'),
    PixelsElementSchema.describe('Sparse scatter of individually colored pixels.'),
    ImageElementSchema.describe('External image element (absolute local path or https URL).'),
    SpriteElementSchema.describe(
      'Reduce one image to a two-color sprite. Use image for full-color art.',
    ),
  ])
  .superRefine((el, ctx) => {
    // The renderer compiles effect only when animate is absent, so both would drop the effect.
    if (el.effect === undefined || el.animate === undefined) return;
    ctx.addIssue({
      code: 'custom',
      path: ['effect'],
      message:
        'Set either effect or animate on an element, not both: effect is a named preset, animate holds raw keyframe tracks. Drop one.',
    });
  })
  .describe('A scene element.');

const LayoutEntrySchema = z
  .object({
    element: z.number().describe('Zero-based index of the element in the input array.'),
    type: z.string().describe('Element type.'),
    box: z
      .object({
        x: z.number().describe('X coordinate of bounding box.'),
        y: z.number().describe('Y coordinate of bounding box.'),
        w: z.number().describe('Width of bounding box.'),
        h: z.number().describe('Height of bounding box.'),
      })
      .describe('Resolved bounding box after layout.'),
    fits: z
      .boolean()
      .describe(
        'Whether the box fits on the canvas on the first frame the element draws. Later motion may carry it off the panel.',
      ),
    action: z
      .enum(['none'])
      .describe(
        'Always none: scene elements are placed as given and never refit, shrunk, or scrolled. Read fits to learn whether an element runs off the panel.',
      ),
    font: z.enum(FONT_VARIANTS).optional().describe('Font variant used (text only).'),
    scale: z.number().optional().describe('Scale factor applied (text only).'),
  })
  .describe('Layout report entry.');

/**
 * The notice for a one-frame scene whose elements ask for motion: each element with an
 * `effect`, or an `animate` track of 2 or more keyframes, by index, type, and preset, marking
 * those that frame does not draw. A one-keyframe track holds one value, so it is not motion.
 * `undefined` when no element asks for motion. It names an example frame count, not a
 * minimum: at 2 frames `pulse` samples its sine at 0 and π and renders two identical frames,
 * and no notice fires there.
 */
function singleFrameMotionNotice(
  elements: ReadonlyArray<z.infer<typeof ElementSchema>>,
  layout: ReadonlyArray<{ element: number }>,
): string | undefined {
  const named = elements.flatMap((el, index) => {
    const keyframed = Object.values(el.animate ?? {}).some((track) => (track?.length ?? 0) >= 2);
    if (!el.effect && !keyframed) return [];
    const motion = el.effect ? `effect ${el.effect.name}` : 'animate';
    const hidden = layout.some((entry) => entry.element === index)
      ? ''
      : ', not drawn on that frame';
    return [`element ${index} (${el.type}, ${motion}${hidden})`];
  });
  if (named.length === 0) return;
  return `Rendered 1 frame (frames defaults to 1), so nothing animates: ${named.join('; ')}. Set frames, for example to 20, to animate.`;
}

export const pixooComposeScene = tool('pixoo_compose_scene', {
  title: 'pixoo_compose_scene',
  description:
    'Compose a full scene: layered elements (text, icons, widgets, shapes, bitmaps, images, sprites) with per-element effects and keyframes, static or animated. Returns the rendered scene as an image content block for immediate inspection. Elements render back-to-front in array order. For text-only display use pixoo_display_text; run pixoo_design_brief with topic "scene" or "dashboard" for layout and palette guidance.',
  annotations: { idempotentHint: true, destructiveHint: false },

  input: z.object({
    background: z
      .union([
        z.string().describe('Solid CSS hex color.'),
        /*
         * One object rather than a union of two, so an unknown key fails by its path
         * (background.gradeint) and a call naming both keys fails instead of dropping one.
         */
        z
          .strictObject({
            gradient: z
              .strictObject({
                type: z.enum(['v', 'h', 'r']).describe('v = vertical, h = horizontal, r = radial.'),
                from: z.string().describe('Gradient start color.'),
                to: z.string().describe('Gradient end color.'),
              })
              .optional()
              .describe('Gradient background: type and two colors.'),
            theme: z
              .enum(['midnight', 'ember', 'claude', 'ice', 'neon', 'forest', 'mono'])
              .optional()
              .describe("Named theme: uses the theme's preset background."),
          })
          .refine((bg) => (bg.gradient === undefined) !== (bg.theme === undefined), {
            error: 'Set exactly one of gradient or theme.',
          })
          .describe('Gradient or named-theme background: set exactly one of gradient or theme.'),
      ])
      .describe(
        'Scene background: a solid color string, or an object holding exactly one of gradient or theme.',
      ),
    elements: z
      .array(ElementSchema)
      .max(50)
      .describe(
        "Scene elements rendered back-to-front. Up to 50 elements. Each element takes either effect or animate, not both. An element's animate keyframes can drive dx, dy, and opacity (numbers or numeric strings, interpolated), visible (true or false, switching at the midpoint between keyframes), and color on any element with a color field (interpolated through RGB).",
      ),
    frames: z
      .number()
      .int()
      .min(1)
      .max(MAX_FRAMES)
      .default(1)
      .describe(
        'Number of animation frames (1–800, default: 1). Motion from effect or animate needs 2 or more. 20 frames at 150ms ≈ 3s loop. Up to 40 push frame by frame; more play as one GIF the device downloads from this host, so the device must reach it (behind NAT or a firewall, set PIXOO_SERVE_HOST and PIXOO_SERVE_PORT), and speed rounds to the nearest 10 ms.',
      ),
    speed: z
      .number()
      .int()
      .min(10)
      .max(2000)
      .default(150)
      .describe('Milliseconds per frame for animations (default: 150ms).'),
    push: z.boolean().default(true).describe('Push to device (default: true).'),
    output: z
      .string()
      .optional()
      .describe(
        'Absolute, already-normalized path to save the first frame to as a PNG. Replaces the PIXOO_OUTPUT_DIR auto-save for this call, so outputFiles holds only this path.',
      ),
  }),

  output: z.object({
    pushed: z
      .boolean()
      .describe(
        'True when the device acknowledged the push; past 40 frames, once it accepted the GIF play, requested the file, and the whole file was handed to the OS to send (the device does not confirm receipt). False when push: false.',
      ),
    frames: z
      .number()
      .describe('Number of frames in the rendered output (1 for static, 2–800 for animations).'),
    layout: z
      .array(LayoutEntrySchema)
      .describe(
        'Box for each element on its first visible frame with positive opacity, in input order.',
      ),
    deviceState: pushDeviceStateSchema,
    outputFiles: z
      .array(z.string())
      .optional()
      .describe(
        'Absolute paths to saved output files: the output path when set, otherwise the PIXOO_OUTPUT_DIR auto-save (PNG for static; for animations an 8× GIF, or past 40 frames the panel-size GIF the device downloads). Absent when neither applies.',
      ),
  }),

  enrichment: {
    notice: z
      .string()
      .optional()
      .describe('Warning or informational notice about the render or push.'),
  },

  errors: [
    {
      reason: 'device_unreachable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Device is not reachable over the network.',
      retryable: true,
      recovery:
        'Check power and network access. If pixoo_discover_devices lists the panel, match PIXOO_HARDWARE to its hardware. Retry in a few seconds.',
      thrownBy: 'service',
    },
    {
      reason: 'device_http_error',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The device answered with a non-2xx HTTP status (retryable for 408, 429, 500, and 502–504).',
      recovery:
        'The device may be busy or rebooting; wait a few seconds and retry. If it persists, run pixoo_discover_devices to confirm PIXOO_IP points at the Pixoo.',
      thrownBy: 'service',
    },
    {
      reason: 'device_rejected',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Device firmware returned a non-zero error code.',
      recovery: 'Note the device error code and check the Pixoo documentation.',
      thrownBy: 'service',
    },
    {
      reason: 'device_invalid_response',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The reply at PIXOO_IP lacks a valid Pixoo acknowledgement (numeric error_code, or ReturnCode on hardware 96).',
      retryable: false,
      recovery:
        "Something other than a Pixoo is answering at PIXOO_IP. Run pixoo_discover_devices to find the Pixoo's IP, then set PIXOO_IP to it.",
      thrownBy: 'service',
    },
    {
      reason: 'gif_serve_failed',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'An animation of more than 40 frames could not be served to the device: its listener failed to open, its URL ran past 255 bytes, or the device did not request the GIF within 10 s of the play, stalled its transfer for 10 s, or dropped it.',
      recovery:
        'Make sure the device can reach this host at the address and port in the message (behind NAT or a firewall, set PIXOO_SERVE_HOST and PIXOO_SERVE_PORT), that PIXOO_SERVE_PORT is free, and that PIXOO_SERVE_HOST is short; or use 40 frames or fewer, which the device needs no download for.',
      thrownBy: 'service',
    },
    {
      reason: 'no_device_configured',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'PIXOO_IP is not set and push was requested.',
      recovery: 'Run pixoo_discover_devices to find the device IP, then set PIXOO_IP.',
      thrownBy: 'service',
    },
    {
      reason: 'asset_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'An image source or sprite path could not be read, a sprite path was a URL, or an image URL could not be fetched.',
      recovery:
        'Pass an absolute path to an existing, readable image file, or for an image source a reachable https URL serving 10 MiB or less. Sprites take an absolute local path.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_image',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'An image source or sprite path was read but did not decode as an image.',
      recovery:
        'Each image source and sprite path must be a complete PNG, JPEG, GIF, WebP, AVIF, TIFF, or SVG image; a text file, an HTML page, or a truncated download will not decode.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_color',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'A color value could not be resolved.',
      recovery:
        'Use a hex color (#RRGGBB or #RGB, with or without the #) or a case-insensitive named color such as white, orange, or claude. See pixoo://reference/themes for palette colors.',
    },
    {
      reason: 'invalid_icon',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'An icon has both name and d or neither, an empty name, an invalid viewBox, or no fillable path.',
      recovery:
        'Supply exactly one built-in name or a filled SVG path d. For a custom path, omit viewBox or give four finite numbers (minX minY width height) with positive width and height.',
      thrownBy: 'service',
    },
    {
      reason: 'unknown_icon',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'Icon name not found in the registry.',
      recovery: 'Check pixoo://reference/icons for available icon names and categories.',
    },
    {
      reason: 'invalid_output_path',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'The output path is relative or contains traversal segments.',
      recovery:
        'Pass an absolute, already-normalized path (for example /tmp/scene.png), or omit output to use PIXOO_OUTPUT_DIR.',
    },
  ],

  async handler(input, ctx) {
    const cfg = getServerConfig();
    const size = cfg.pixooSize as PixooSize;

    // Validate the requested output path before rendering: a bad path must not
    // cost a full render, an emitted content block, and a PIXOO_OUTPUT_DIR write
    // before it is reported. The string is checked as given — path.resolve()
    // would silently absolutize a relative path against the process cwd and
    // collapse traversal segments, passing everything.
    if (
      input.output &&
      (!path.isAbsolute(input.output) || path.normalize(input.output) !== input.output)
    ) {
      throw ctx.fail(
        'invalid_output_path',
        `Invalid output path: "${input.output}". Must be an absolute path with no traversal segments.`,
      );
    }

    input.elements.forEach((element, index) => {
      if (element.type === 'icon') validateIcon(element, index);
    });

    ctx.log.info('Rendering scene', {
      elements: input.elements.length,
      frames: input.frames,
      push: input.push,
    });

    // Render — catch color/icon resolution errors and route through the error contract
    const validColorNames = Object.keys(NAMED_COLORS).join(', ');
    const validIconNames = Object.keys(ICONS).join(', ');
    let renderedFrames: Awaited<ReturnType<typeof renderScene>>['frames'];
    let layoutEntries: Awaited<ReturnType<typeof renderScene>>['layoutEntries'];
    let sceneNotices: string[];
    try {
      ({
        frames: renderedFrames,
        layoutEntries,
        notices: sceneNotices,
      } = await renderScene(
        input.background,
        // biome-ignore lint: elements are validated by zod discriminated union
        input.elements as any,
        input.frames,
        ctx,
        size,
        input.speed,
      ));
    } catch (err) {
      /*
       * The toolkit's color error is a plain Error. An McpError's message can quote a
       * caller's path or name, so the text match never reads one.
       */
      if (
        err instanceof Error &&
        !(err instanceof McpError) &&
        err.message.includes('Unknown color')
      ) {
        throw ctx.fail('invalid_color', `${err.message}. Valid named colors: ${validColorNames}.`);
      }
      if (err instanceof McpError && err.data?.['reason'] === 'unknown_icon') {
        throw ctx.fail('unknown_icon', `${err.message} Valid icons: ${validIconNames}.`);
      }
      throw err;
    }

    // The rendered scene (a grid of the frames for animations) rides content[] as an
    // image block. It is deliberately absent from `output` — routing it through
    // ctx.content carries the base64 once instead of duplicating it into structuredContent.
    const isAnimation = renderedFrames.length > 1;
    const firstFrame = renderedFrames[0] ?? new Canvas(size);
    ctx.content.image((await buildContactSheet(renderedFrames)).data, 'image/png');

    const baseName = `scene-${Date.now()}`;
    // Past MAX_FRAME_PUSH the device downloads the panel-size GIF, so that GIF is the
    // file kept: encoded at most once, on first use, for the save and the push alike.
    const viaGif = renderedFrames.length > MAX_FRAME_PUSH;
    let gif: Uint8Array | undefined;
    const panelGif = () => {
      gif ??= encodePanelGif(renderedFrames, input.speed);
      return gif;
    };
    const writePreview: PreviewWriter = (dir) => {
      if (!isAnimation) return savePngPreview(firstFrame, dir, baseName);
      if (viaGif) return savePanelGif(panelGif(), dir, baseName);
      return saveGifPreview(renderedFrames, input.speed, dir, baseName);
    };

    // An explicit output path (validated at handler entry) replaces the auto-save.
    let outputFiles: string[];
    if (input.output) {
      await savePng(firstFrame, input.output);
      outputFiles = [input.output];
    } else {
      outputFiles = await autoSavePreview(writePreview);
    }

    const notices: string[] = [];
    const fallback = fallbackGlyphNotice(
      input.elements.flatMap((el, element) => {
        if (el.type === 'text') return [{ element, text: el.text }];
        if (el.type === 'progress' && el.label !== undefined) return [{ element, text: el.label }];
        return [];
      }),
    );
    if (fallback) notices.push(fallback);
    const motion = isAnimation ? undefined : singleFrameMotionNotice(input.elements, layoutEntries);
    if (motion) notices.push(motion);
    notices.push(...sceneNotices);
    let pushed = false;
    let deviceState: DeviceStateSnapshot | undefined;
    if (input.push) {
      const svc = getPixooService();
      deviceState = await pushKeepingPreview(
        () =>
          isAnimation
            ? svc.pushAnimation(renderedFrames, input.speed, ctx, viaGif ? panelGif() : undefined)
            : svc.pushFrame(firstFrame, ctx),
        outputFiles,
        writePreview,
        ctx.signal,
      );
      pushed = true;
      const visibility = visibilityNotice(deviceState);
      if (visibility) notices.push(visibility);
    }
    // ctx.enrich.notice is last-wins, so every notice for this call lands as one string.
    if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

    return {
      pushed,
      frames: renderedFrames.length,
      layout: layoutEntries,
      deviceState,
      outputFiles: outputFiles.length > 0 ? outputFiles : undefined,
    };
  },

  format: (result) => {
    const lines: string[] = [];
    lines.push(`**Pushed:** ${result.pushed ? 'Yes' : 'No'} | **Frames:** ${result.frames}`);

    if (result.deviceState) lines.push(formatDeviceState(result.deviceState));

    lines.push('\n**Layout:**');
    for (const entry of result.layout) {
      const fontInfo = entry.font ? ` font:${entry.font}` : '';
      const scaleInfo = entry.scale !== undefined ? ` scale:${entry.scale}` : '';
      lines.push(
        `  [${entry.element}] ${entry.type} @ (${entry.box.x},${entry.box.y}) ${entry.box.w}×${entry.box.h} fits:${entry.fits} action:${entry.action}${fontInfo}${scaleInfo}`,
      );
    }

    if (result.outputFiles?.length) {
      lines.push(`\n**Saved:** ${result.outputFiles.map(escapeMarkdownInline).join(', ')}`);
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
