/**
 * @fileoverview pixoo_overlay_text tool — device-native scrolling text overlay.
 * @module mcp-server/tools/definitions/pixoo-overlay-text.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, validationError } from '@cyanheads/mcp-ts-core/errors';
import { type PixooResult, resolveColor } from '@cyanheads/pixoo-toolkit';
import { getServerConfig } from '@/config/server-config.js';
import { classifyDeviceFailure, getPixooService } from '@/services/pixoo/pixoo-service.js';
import { visibilityNotice } from '../device-push.js';
import { deviceStateSchema, formatDeviceState } from '../device-state.js';

const itemTypes = {
  time: 5,
  'time-seconds': 6,
  date: 11,
  weekday: 14,
  temperature: 17,
  'temperature-high': 18,
  'temperature-low': 19,
  weather: 20,
};

export const pixooOverlayText = tool('pixoo_overlay_text', {
  title: 'pixoo_overlay_text',
  description:
    'Set one device-rendered ticker, live clock, date or weather item over a pushed render. Push the background first. No preview or channel change. Clear removes all overlays regardless of id. Use pixoo_display_text for styled, previewable text.',
  annotations: { idempotentHint: true, destructiveHint: true },

  input: z.object({
    mode: z
      .enum(['set', 'clear'])
      .describe('Set one overlay or clear all overlays, including live items.'),
    id: z
      .number()
      .int()
      .min(0)
      .max(19)
      .describe(
        'Overlay slot (0–19) to set. Required but ignored on clear, which removes all overlays.',
      ),
    content: z
      .enum([
        'text',
        'time',
        'time-seconds',
        'date',
        'weekday',
        'temperature',
        'temperature-high',
        'temperature-low',
        'weather',
      ])
      .default('text')
      .describe(
        'Plain text or a live panel value. Time includes minutes, time-seconds adds seconds, date shows month and day, weekday uses three letters, weather is a condition word.',
      ),
    text: z
      .string()
      .optional()
      .describe('Required only for plain text. Use fewer than 512 UTF-8 bytes.'),
    height: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Live item height in pixels, default 16. Plain text is fixed at 16.'),
    x: z
      .number()
      .int()
      .min(0)
      .max(64)
      .default(0)
      .describe('X start position, 0 to display size − 1 (63 on a 64px display; default: 0).'),
    y: z
      .number()
      .int()
      .min(0)
      .max(64)
      .default(0)
      .describe('Y start position, 0 to display size − 1 (63 on a 64px display; default: 0).'),
    font: z
      .number()
      .int()
      .min(0)
      .max(114)
      .optional()
      .describe(
        'Plain text uses animation font 0–7 (default 0). Live items use a separate display-list font ID (default 2 from Divoom’s example). Glyph support depends on the panel.',
      ),
    color: z
      .string()
      .default('#ffffff')
      .describe(
        'Text color: hex (#RRGGBB or #RGB) or a named color such as orange (default: white).',
      ),
    speed: z
      .number()
      .int()
      .min(0)
      .max(100)
      .default(50)
      .describe('Milliseconds per scroll step (0–100, default 50). Higher is slower.'),
    direction: z
      .enum(['left', 'right'])
      .default('left')
      .describe('Scroll direction (default: left).'),
    align: z
      .enum(['left', 'center', 'right'])
      .default('left')
      .describe('Text alignment (default: left).'),
    width: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        'Width in pixels. Plain text accepts 16 through the display size and defaults to full width. A live item defaults to the remaining width and must fit the display.',
      ),
  }),

  output: z.object({
    acknowledged: z
      .boolean()
      .describe('True if the panel acknowledged the command, independent of visibility.'),
    mode: z.string().describe('Set one overlay or clear all overlays.'),
    id: z
      .number()
      .describe('Requested ID. Echoed for clear even though it does not limit the operation.'),
    content: z.string().optional().describe('Content selected on set.'),
    deviceState: deviceStateSchema
      .optional()
      .describe('Device read-back after an acknowledged set.'),
  }),
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe('Global clear scope, panel data sources, or visibility problems after set.'),
  },

  errors: [
    {
      reason: 'device_unreachable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Device is not reachable over the network.',
      retryable: true,
      recovery:
        'Check the panel is on and reachable. Match PIXOO_IP and PIXOO_HARDWARE to pixoo_discover_devices.',
    },
    {
      reason: 'device_http_error',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The device answered with a non-2xx HTTP status (retryable for 408, 429, 500, and 502–504).',
      recovery:
        'The device may be busy or rebooting; wait a few seconds and retry. If it persists, run pixoo_discover_devices to confirm PIXOO_IP points at the Pixoo.',
    },
    {
      reason: 'device_rejected',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Device firmware rejected the command.',
      recovery: 'Check the overlay ID is valid (0–19) and the device is in a ready state.',
    },
    {
      reason: 'device_invalid_response',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The reply lacks a numeric error_code or, on hardware 96, a numeric ReturnCode or error_code.',
      retryable: false,
      recovery:
        "Something other than a Pixoo is answering at PIXOO_IP. Run pixoo_discover_devices to find the Pixoo's IP, then set PIXOO_IP to it.",
    },
    {
      reason: 'no_device_configured',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'PIXOO_IP is not set.',
      recovery: 'Run pixoo_discover_devices to find the device IP, then set PIXOO_IP.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_color',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'The color value could not be resolved.',
      recovery:
        'Use a hex color (#RRGGBB or #RGB, with or without the #) or a case-insensitive named color such as white, orange, or claude.',
    },
  ],

  async handler(input, ctx) {
    const svc = getPixooService();

    // Direction and align map to device integers
    const dirMap = { left: 0, right: 1 };
    const alignMap = { left: 1, center: 2, right: 3 };

    if (input.mode === 'clear') {
      ctx.log.info('Clearing all overlays');
      const result = await svc.clearText(ctx);
      if (!result.ok) {
        const { reason, retryable } = classifyDeviceFailure(result);
        throw ctx.fail(reason, `Clear overlay failed (${result.kind}): ${result.message}`, {
          ...(retryable !== undefined && { retryable }),
        });
      }
      ctx.enrich.notice('Cleared all overlays. Set any overlays you want to keep again.');
      return { acknowledged: true, mode: 'clear', id: input.id };
    }

    // The schema's ceiling is fixed at import; the configured display sets the real edge.
    const size = getServerConfig().pixooSize;
    for (const [axis, value] of [
      ['x', input.x],
      ['y', input.y],
    ] as const) {
      if (value >= size) {
        throw validationError(
          `${axis} must be 0–${size - 1} on a ${size}px display (PIXOO_SIZE=${size}); received ${value}.`,
          { [axis]: value, max: size - 1 },
        );
      }
    }
    const { content, text, x, y } = input;
    const width = input.width ?? (content === 'text' ? size : size - x);
    const height = input.height ?? 16;

    ctx.log.info('Setting overlay', { id: input.id, content });

    let color: ReturnType<typeof resolveColor>;
    try {
      color = resolveColor(input.color);
    } catch (err) {
      throw ctx.fail('invalid_color', `Invalid color "${input.color}".`, {}, { cause: err });
    }

    const shared = {
      x,
      y,
      dir: dirMap[input.direction],
      speed: input.speed,
      align: alignMap[input.align],
    };
    let result: PixooResult;
    if (content === 'text') {
      if (!text)
        throw validationError('text is required when mode is "set" and content is "text".');
      if (Buffer.byteLength(text, 'utf8') >= 512)
        throw validationError('text must be fewer than 512 UTF-8 bytes.');
      if (input.font !== undefined && input.font > 7)
        throw validationError('font must be 0–7 for plain text.');
      if (width < 16 || width > size)
        throw validationError(
          `width must be 16–${size} on a ${size}px display (PIXOO_SIZE=${size}); received ${width}.`,
          { width, min: 16, max: size },
        );
      if (input.height !== undefined)
        throw validationError(
          'height applies only to live items. Plain text has a fixed height of 16.',
        );

      result = await svc.sendText(
        { ...shared, id: input.id, text, font: input.font ?? 0, color, width },
        ctx,
      );
    } else {
      if (text !== undefined) throw validationError('text is only accepted for content "text".');
      if (width < 1 || width > size - x)
        throw validationError(`width must be 1–${size - x} at x=${x}.`);
      if (height > size - y) throw validationError(`height must be 1–${size - y} at y=${y}.`);
      result = await svc.sendItem(
        {
          ...shared,
          TextId: input.id,
          type: itemTypes[content],
          TextWidth: width,
          Textheight: height,
          font: input.font ?? 2,
          color: `#${Buffer.from(color).toString('hex')}`,
        },
        ctx,
      );
    }

    if (!result.ok) {
      const { reason, retryable } = classifyDeviceFailure(result);
      throw ctx.fail(reason, `Set overlay failed (${result.kind}): ${result.message}`, {
        ...(retryable !== undefined && { retryable }),
      });
    }

    const deviceState = await svc.getStatus(ctx);
    const notices = [];
    if (content !== 'text') notices.push('Live items use the panel’s clock, location and units.');
    const visibility = visibilityNotice(deviceState, 'overlay');
    if (visibility) notices.push(visibility);
    if (notices.length) ctx.enrich.notice(notices.join(' '));
    return { acknowledged: true, mode: 'set', id: input.id, content, deviceState };
  },

  format: (result) => {
    const scope =
      result.mode === 'clear'
        ? `All overlays (ignored id ${result.id})`
        : `Overlay ${result.id} (${result.content})`;
    const lines = [`**${scope}** | Mode: ${result.mode} | Acknowledged: ${result.acknowledged}`];
    if (result.deviceState) lines.push(formatDeviceState(result.deviceState));
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
