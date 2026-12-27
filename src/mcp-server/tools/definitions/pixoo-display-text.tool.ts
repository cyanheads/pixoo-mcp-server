/**
 * @fileoverview pixoo_display_text tool — the 80% case: render styled text and push it.
 * @module mcp-server/tools/definitions/pixoo-display-text.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { Canvas, NAMED_COLORS, type PixooSize } from '@cyanheads/pixoo-toolkit';
import { getServerConfig } from '@/config/server-config.js';
import { pushKeepingPreview, visibilityNotice } from '@/mcp-server/tools/device-push.js';
import { formatDeviceState, pushDeviceStateSchema } from '@/mcp-server/tools/device-state.js';
import {
  autoSavePreview,
  buildContactSheet,
  type PreviewWriter,
  saveGifPreview,
  savePngPreview,
} from '@/renderer/preview.js';
import {
  type AssetCache,
  applyBackground,
  type BackgroundSpec,
  renderFrame,
  type TextElement,
} from '@/renderer/scene-renderer.js';
import {
  boxFits,
  describeMissingNumerals,
  drawStyledText,
  FONT_FACES,
  FONT_VARIANTS,
  type FontVariant,
  fallbackGlyphNotice,
  fitTextWidth,
  type LayoutEntry,
  missingGlyphs,
  renderAutoFitText,
  resolveX,
  scrollCycle,
  type TextStyle,
} from '@/renderer/text-engine.js';
import { THEMES, type ThemeName } from '@/renderer/themes.js';
import { type DeviceStateSnapshot, getPixooService } from '@/services/pixoo/pixoo-service.js';

/** Frame delay for effect animations — the pixoo_compose_scene default. */
const ANIMATION_SPEED_MS = 150;

/** Length of a float or pulse loop, in frames. */
const EFFECT_FRAMES = 20;

/** Where one line of text sits in the static render. */
interface LinePlacement {
  font: FontVariant;
  text: string;
  w: number;
  x: number;
  y: number;
}

/** Offset of a line `lineW` wide within a block `blockW` wide. */
function alignOffset(align: 'left' | 'center' | 'right', blockW: number, lineW: number): number {
  if (align === 'left') return 0;
  if (align === 'right') return blockW - lineW;
  return Math.floor((blockW - lineW) / 2);
}

/** Text elements load no images or sprites, so every frame renders against empty caches. */
const NO_ASSETS: AssetCache = { images: new Map(), sprites: new Map() };

/** One scroll cycle: the lines move left together from just past the right edge. */
function scrollFrames(
  placements: LinePlacement[],
  style: TextStyle,
  bg: BackgroundSpec,
  size: PixooSize,
): Canvas[] {
  const left = Math.min(...placements.map((p) => p.x));
  const blockW = Math.max(...placements.map((p) => p.x + p.w)) - left;
  const { frames, step } = scrollCycle(blockW, size);
  return Array.from({ length: frames }, (_, i) => {
    const elements: TextElement[] = placements.map((p) => ({
      type: 'text',
      text: p.text,
      x: size - i * step + p.x - left,
      y: p.y,
      font: p.font,
      style,
    }));
    return renderFrame(i, frames, bg, elements, NO_ASSETS, size).canvas;
  });
}

/** A float or pulse loop: the effect compiles to keyframes, as it does on a scene element. */
function effectFrames(
  placements: LinePlacement[],
  style: TextStyle,
  bg: BackgroundSpec,
  size: PixooSize,
  name: 'float' | 'pulse',
): Canvas[] {
  const elements: TextElement[] = placements.map((p) => ({
    type: 'text',
    text: p.text,
    x: p.x,
    y: p.y,
    font: p.font,
    style,
    effect: { name },
  }));
  return Array.from(
    { length: EFFECT_FRAMES },
    (_, i) => renderFrame(i, EFFECT_FRAMES, bg, elements, NO_ASSETS, size).canvas,
  );
}

/*
 * Every input object is a z.strictObject: an unknown key fails validation by its full
 * path, naming the keys that object accepts, instead of being dropped. The root stays a
 * plain z.object because the framework closes it.
 */

const StyleSchema = z
  .strictObject({
    palette: z
      .union([
        z
          .enum(['ember', 'ice', 'neon', 'fire', 'lavender', 'claude', 'mono'])
          .describe('Named built-in color palette for the vertical ramp.'),
        z
          .strictObject({
            from: z.string().describe('Gradient start color (top).'),
            to: z.string().describe('Gradient end color (bottom).'),
          })
          .describe('Custom gradient stop: specify top and bottom colors directly.'),
      ])
      .optional()
      .describe('Named palette or custom gradient stop for vertical color ramp.'),
    shadow: z.boolean().optional().describe('Drop shadow behind the text.'),
    outline: z.boolean().optional().describe('1px contrasting outline for legibility.'),
    scale: z
      .number()
      .int()
      .min(1)
      .max(8)
      .optional()
      .describe('Integer pixel scale multiplier (1 = normal, 2 = chunky block letters).'),
    color: z.string().optional().describe('Flat color when not using a palette.'),
  })
  .describe('Text style options.');

export const pixooDisplayText = tool('pixoo_display_text', {
  title: 'pixoo_display_text',
  description:
    'Render styled text (theme, gradient, shadow, outline, auto-fit) onto the Pixoo display and push it, static or animated with a scroll, float, or pulse effect. Returns the render as an image content block for immediate inspection. The primary tool for text-only display — for layers, icons, widgets, or per-element motion use pixoo_compose_scene. Run pixoo_design_brief with topic "text" first for palette and legibility guidance.',
  annotations: { idempotentHint: true, destructiveHint: false },

  input: z
    .object({
      text: z
        .union([
          z.string().describe('Single string of text to display.'),
          z.array(z.string()).describe('Lines of text.'),
        ])
        .describe('Text to display. String or array of lines.'),
      theme: z
        .enum(['midnight', 'ember', 'claude', 'ice', 'neon', 'forest', 'mono'])
        .optional()
        .describe(
          'Named scene theme. Override its background with background and its text palette with style.color or style.palette. An explicit palette takes precedence over color.',
        ),
      background: z
        .union([
          z.string().describe('Solid CSS hex color.'),
          z
            .strictObject({
              gradient: z
                .strictObject({
                  type: z.enum(['v', 'h']).describe('v = vertical, h = horizontal.'),
                  from: z.string().describe('Gradient start color.'),
                  to: z.string().describe('Gradient end color.'),
                })
                .describe('Gradient background specification.'),
            })
            .describe('Gradient background object.'),
        ])
        .optional()
        .describe('Background color or gradient. Overrides theme background when set.'),
      style: StyleSchema.optional().describe('Text style: color, palette, shadow, outline, scale.'),
      font: z
        .enum(FONT_VARIANTS)
        .optional()
        .describe(
          'An explicit font stays fixed. Standard (5×7) and compact (3×5) draw printable ASCII plus ° ← ↑ → ↓ ▲ ▼ ♥ · … . Numerals (11×18 digits for clocks and readouts) accepts only 0–9, space, and : . - + / % ° ?. With font omitted, all lines switch from standard to compact if any line is too wide and every line fits in compact. Multi-line effect "scroll" defaults to standard.',
        ),
      position: z
        .strictObject({
          x: z
            .union([
              z.number().describe('Absolute pixel X coordinate (0 = left edge).'),
              z.enum(['left', 'center', 'right']).describe('Semantic horizontal alignment.'),
            ])
            .optional()
            .describe('X position or alignment (default: center).'),
          y: z
            .union([
              z.number().describe('Absolute pixel Y coordinate (0 = top edge).'),
              z.enum(['top', 'center', 'bottom']).describe('Semantic vertical alignment.'),
            ])
            .optional()
            .describe('Y position or alignment (default: center).'),
        })
        .optional()
        .describe('Text position on the display.'),
      align: z
        .enum(['left', 'center', 'right'])
        .optional()
        .describe(
          'Multi-line text: align every line within the widest line, then place that block with position.x. Omit to place each line by position.x on its own.',
        ),
      effect: z
        .enum(['none', 'auto', 'scroll', 'float', 'pulse'])
        .optional()
        .describe(
          'Animation effect. scroll runs the text across the display once, in up to 40 frames; auto scrolls only when the text is too wide to fit; float (gentle bob) and pulse (breathing brightness) loop over 20 frames. An animated result is pushed as an animation and previewed as a grid of its frames. none or omitted renders one static frame.',
        ),
      push: z
        .boolean()
        .default(true)
        .describe('Push the rendered frame to the device (default: true).'),
      brightness: z
        .number()
        .int()
        .min(0)
        .max(100)
        .optional()
        .describe('Set device brightness before push (0–100). Failure is a warning, not an error.'),
    })
    .superRefine((input, ctx) => {
      if (input.font !== 'numerals') return;
      const missing = missingGlyphs([input.text].flat().join(''), FONT_FACES.numerals);
      if (missing.length === 0) return;
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: `${describeMissingNumerals(missing)} Set units and labels in the standard or compact font, or use pixoo_compose_scene to place a numerals text element beside a standard or compact label.`,
      });
    }),

  output: z.object({
    pushed: z.boolean().describe('True when the device acknowledged the push.'),
    frames: z
      .number()
      .describe('Number of frames rendered: 1 for static text, 2–40 when an effect animates it.'),
    layout: z
      .array(
        z
          .object({
            element: z
              .number()
              .describe(
                'Zero-based line index: 0 for single-line text, the line position for an array.',
              ),
            type: z.string().describe('Element type.'),
            box: z
              .object({
                x: z.number().describe('X coordinate of bounding box.'),
                y: z.number().describe('Y coordinate of bounding box.'),
                w: z.number().describe('Width of bounding box.'),
                h: z.number().describe('Height of bounding box.'),
              })
              .describe('Resolved bounding box.'),
            fits: z.boolean().describe('Whether the element fits in the canvas.'),
            action: z
              .enum(['none', 'shrunk-to-compact', 'scrolling'])
              .describe(
                'Scrolling when the frames scroll, shrunk-to-compact on every line when the block switched fonts, none otherwise. Without scrolling, an over-wide line (or aligned block) starts at x 0 unless a multi-line position.x specifies a number. Check fits for clipping.',
              ),
            font: z.enum(FONT_VARIANTS).optional().describe('Font variant used.'),
            scale: z.number().optional().describe('Scale factor applied.'),
          })
          .describe('Layout report entry for one element.'),
      )
      .describe('Layout report: every fit decision the renderer made.'),
    deviceState: pushDeviceStateSchema,
    outputFiles: z
      .array(z.string())
      .optional()
      .describe(
        'Absolute paths to saved preview files (PNG, or GIF when an effect animates the text). Present only when PIXOO_OUTPUT_DIR is configured.',
      ),
  }),

  enrichment: {
    notice: z
      .string()
      .optional()
      .describe('Warning or informational message about the render or push.'),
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
      reason: 'no_device_configured',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'PIXOO_IP is not set and push was requested.',
      recovery: 'Run pixoo_discover_devices to find the device IP, then set PIXOO_IP.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_color',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'A color value could not be resolved.',
      recovery:
        'Use a hex color (#RRGGBB or #RGB, with or without the #) or a case-insensitive named color such as white, orange, or claude. See pixoo://reference/themes for palette colors.',
    },
  ],

  async handler(input, ctx) {
    const cfg = getServerConfig();
    const size = cfg.pixooSize as PixooSize;

    // Resolve text lines
    const lines = Array.isArray(input.text) ? input.text : [input.text];
    const combinedText = lines.join(' ');

    // Resolve background
    let bg: BackgroundSpec;
    if (input.background) {
      if (typeof input.background === 'string') {
        bg = input.background;
      } else {
        bg = { gradient: input.background.gradient };
      }
    } else if (input.theme) {
      bg = { theme: input.theme as ThemeName };
    } else {
      bg = '#000000';
    }

    // Resolve style
    const theme = input.theme ? THEMES[input.theme] : undefined;

    const style: TextStyle = {
      shadow: input.style?.shadow ?? theme?.shadow ?? false,
    };
    if (input.style?.outline !== undefined) style.outline = input.style.outline;
    if (input.style?.scale !== undefined) style.scale = input.style.scale;
    if (input.style?.color !== undefined) style.color = input.style.color;
    const resolvedPalette =
      input.style?.palette ?? (style.color === undefined ? theme?.textPalette : undefined);
    if (resolvedPalette !== undefined) style.palette = resolvedPalette;

    // Build canvas — catch resolveColor throws from background/style colors
    const validColorNames = Object.keys(NAMED_COLORS).join(', ');
    // The static render: one frame, and where each line sits in it. Effects animate
    // from these placements, so an effect never changes the layout it starts from.
    const canvas = new Canvas(size);
    const layoutEntries: LayoutEntry[] = [];
    const placements: LinePlacement[] = [];
    try {
      applyBackground(canvas, bg);

      // Render text — support multi-line by stacking
      if (lines.length === 1) {
        // The renderer decides the font only; whether the text scrolls is decided below,
        // with the effect, so the reported action matches the frames returned.
        const entry = renderAutoFitText(
          canvas,
          combinedText,
          input.position?.x ?? 'center',
          input.position?.y ?? 'center',
          0,
          0,
          style,
          0,
          input.font,
        );
        layoutEntries.push(entry);
        const font = entry.font ?? 'standard';

        // A line wider than the panel is drawn from x=0 and cut at the right edge; the
        // layout reports that box whether or not the text then scrolls.
        if (entry.box.w > size) {
          applyBackground(canvas, bg);
          drawStyledText(canvas, combinedText, 0, entry.box.y, style, font);
          entry.box.x = 0;
        }
        placements.push({
          text: combinedText,
          x: entry.box.x,
          y: entry.box.y,
          w: entry.box.w,
          font,
        });
      } else {
        // Multi-line: stack lines vertically
        const scale = style.scale ?? 1;
        const {
          font: fontVariant,
          widths,
          action,
        } = fitTextWidth(
          lines,
          size,
          scale,
          input.font ?? (input.effect === 'scroll' ? 'standard' : undefined),
        );
        const font = FONT_FACES[fontVariant];
        const lineH = font.height * scale + 1;
        const totalH = lines.length * lineH;
        const startY =
          input.position?.y === 'top'
            ? 0
            : input.position?.y === 'bottom'
              ? size - totalH
              : typeof input.position?.y === 'number'
                ? input.position.y
                : Math.floor((size - totalH) / 2);

        const blockW = widths.reduce((max, width) => Math.max(max, width), 0);
        const x = input.position?.x ?? 'center';
        // Scrolling normalizes all x positions together. Clamping one would shift the others.
        const scroll = input.effect === 'scroll' || (input.effect === 'auto' && blockW > size);
        const place = (width: number) =>
          !scroll && width > size && typeof x !== 'number' ? 0 : resolveX(x, width, size);
        const blockX = place(blockW);

        for (let li = 0; li < lines.length; li++) {
          const lineText = lines[li] ?? '';
          const lineW = widths[li] ?? 0;
          const lineX = input.align
            ? blockX + alignOffset(input.align, blockW, lineW)
            : place(lineW);
          const lineY = startY + li * lineH;
          drawStyledText(canvas, lineText, lineX, lineY, style, fontVariant);
          const box = { x: lineX, y: lineY, w: lineW, h: font.height * scale };
          layoutEntries.push({
            element: li,
            type: 'text',
            box,
            fits: boxFits(box, size, size),
            action,
            font: fontVariant,
            scale,
          });
          placements.push({ text: lineText, x: lineX, y: lineY, w: lineW, font: fontVariant });
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('Unknown color')) {
        throw ctx.fail('invalid_color', `${err.message}. Valid named colors: ${validColorNames}.`);
      }
      throw err;
    }

    const scrolls =
      input.effect === 'scroll' || (input.effect === 'auto' && placements.some((p) => p.w > size));
    let frames = [canvas];
    if (scrolls) {
      frames = scrollFrames(placements, style, bg, size);
      for (const entry of layoutEntries) entry.action = 'scrolling';
    } else if (input.effect === 'float' || input.effect === 'pulse') {
      frames = effectFrames(placements, style, bg, size, input.effect);
    }
    const animated = frames.length > 1;

    // The render rides content[] as an image block — the frame itself, or a grid of
    // every frame when animated. It is deliberately absent from `output`: routing it
    // through ctx.content carries the base64 once instead of duplicating it into
    // structuredContent.
    ctx.content.image((await buildContactSheet(frames)).data, 'image/png');

    const baseName = `display-text-${Date.now()}`;
    const writePreview: PreviewWriter = (dir) =>
      animated
        ? saveGifPreview(frames, ANIMATION_SPEED_MS, dir, baseName)
        : savePngPreview(canvas, dir, baseName);
    const outputFiles = await autoSavePreview(writePreview);

    const notices: string[] = [];
    const fallback = fallbackGlyphNotice(lines.map((text, element) => ({ element, text })));
    if (fallback) notices.push(fallback);
    let pushed = false;
    let deviceState: DeviceStateSnapshot | undefined;
    if (input.push) {
      const svc = getPixooService();
      deviceState = await pushKeepingPreview(
        async () => {
          if (input.brightness !== undefined) {
            const brightnessResult = await svc.setBrightness(input.brightness, ctx);
            if (!brightnessResult.ok) {
              notices.push(
                `Brightness set to ${input.brightness} failed (${brightnessResult.kind}): ${escapeMarkdownInline(brightnessResult.message)}. Render and push will continue.`,
              );
            }
          }
          ctx.log.info('Pushing display_text to device', {
            textLength: combinedText.length,
            frames: frames.length,
          });
          return animated
            ? svc.pushAnimation(frames, ANIMATION_SPEED_MS, ctx)
            : svc.pushFrame(canvas, ctx);
        },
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
      frames: frames.length,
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
        `  [${entry.element}] ${entry.type} @ (${entry.box.x},${entry.box.y}) ${entry.box.w}×${entry.box.h}` +
          ` fits:${entry.fits} action:${entry.action}${fontInfo}${scaleInfo}`,
      );
    }

    if (result.outputFiles?.length) {
      lines.push(`\n**Saved:** ${result.outputFiles.map(escapeMarkdownInline).join(', ')}`);
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
