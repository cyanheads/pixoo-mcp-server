/**
 * @fileoverview pixoo_control_device tool — read or change device state.
 * @module mcp-server/tools/definitions/pixoo-control-device.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import type { PixooResult } from '@cyanheads/pixoo-toolkit';
import { formatFailure, statusSchema } from '@/mcp-server/tools/device-state.js';
import { HOUR_FORMATS, ROTATIONS, TEMPERATURE_UNITS } from '@/services/pixoo/device-settings.js';
import { getPixooService } from '@/services/pixoo/pixoo-service.js';

export const pixooControlDevice = tool('pixoo_control_device', {
  title: 'pixoo_control_device',
  description:
    'Read state with no arguments or set brightness, screen, channel, clock face, hour format, temperature unit, rotation and mirroring before reading back. See applied and notice for setter results. If unreachable, failure explains the status read. Use pixoo_discover_devices to find the panel before setting PIXOO_IP.',
  annotations: { idempotentHint: true, destructiveHint: false },

  input: z.object({
    brightness: z
      .number()
      .int()
      .min(0)
      .max(100)
      .optional()
      .describe('Set display brightness (0–100).'),
    screen: z.enum(['on', 'off']).optional().describe('Turn the display screen on or off.'),
    channel: z
      .enum(['faces', 'cloud', 'visualizer', 'custom'])
      .optional()
      .describe('Switch to a channel: faces, cloud, visualizer, or custom.'),
    clockFaceId: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Select a clock face by ID from pixoo_list_clock_faces (channel must be faces).'),
    hourFormat: statusSchema.shape.hourFormat,
    temperatureUnit: statusSchema.shape.temperatureUnit,
    rotation: statusSchema.shape.rotation,
    mirror: statusSchema.shape.mirror,
  }),

  output: statusSchema.extend({
    applied: z
      .array(z.string())
      .describe(
        'Settings successfully applied in this call (e.g. "brightness:80", "screen:on"). Empty when called with no params or all changes failed. A requested setting that failed is absent here and reported in a notice instead.',
      ),
  }),

  enrichment: {
    notice: z
      .string()
      .optional()
      .describe(
        'Requested settings that failed, each with its failure kind and message (e.g. "brightness:80 failed (network): …"), joined by "; ". Absent when every requested setting applied.',
      ),
  },

  errors: [
    {
      reason: 'no_device_configured',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'PIXOO_IP is not set.',
      recovery: 'Run pixoo_discover_devices to find the device IP, then set PIXOO_IP.',
      thrownBy: 'service',
    },
  ],

  async handler(input, ctx) {
    const svc = getPixooService();
    const applied: string[] = [];
    const failed: string[] = [];

    const record = (setting: string, res: PixooResult) => {
      if (res.ok) applied.push(setting);
      // The notice renders as live Markdown; the device's message is not ours to format.
      else failed.push(`${setting} failed (${res.kind}): ${escapeMarkdownInline(res.message)}`);
    };

    // Apply changes
    if (input.brightness !== undefined) {
      record(`brightness:${input.brightness}`, await svc.setBrightness(input.brightness, ctx));
    }
    if (input.screen !== undefined) {
      record(`screen:${input.screen}`, await svc.setScreen(input.screen === 'on', ctx));
    }
    if (input.channel) {
      record(`channel:${input.channel}`, await svc.setChannel(input.channel, ctx));
    }
    if (input.clockFaceId !== undefined) {
      record(`clockFace:${input.clockFaceId}`, await svc.setClock(input.clockFaceId, ctx));
    }

    if (input.hourFormat !== undefined)
      record(
        `hourFormat:${input.hourFormat}`,
        await svc.setMode('Device/SetTime24Flag', HOUR_FORMATS.indexOf(input.hourFormat), ctx),
      );
    if (input.temperatureUnit !== undefined)
      record(
        `temperatureUnit:${input.temperatureUnit}`,
        await svc.setMode(
          'Device/SetDisTempMode',
          TEMPERATURE_UNITS.indexOf(input.temperatureUnit),
          ctx,
        ),
      );
    if (input.rotation !== undefined)
      record(
        `rotation:${input.rotation}`,
        await svc.setMode('Device/SetScreenRotationAngle', ROTATIONS.indexOf(input.rotation), ctx),
      );
    if (input.mirror !== undefined)
      record(
        `mirror:${input.mirror}`,
        await svc.setMode('Device/SetMirrorMode', Number(input.mirror), ctx),
      );

    // ctx.enrich.notice is last-wins, so every failure goes out in one call.
    if (failed.length > 0) ctx.enrich.notice(failed.join('; '));
    return { ...(await svc.getStatus(ctx, true)), applied };
  },

  format: (result) => {
    const lines: string[] = [];
    lines.push(`**Device Status**`);
    lines.push(`Reachable: ${result.reachable}`);
    if (result.channel) lines.push(`Channel: ${result.channel}`);
    if (result.brightness !== undefined) lines.push(`Brightness: ${result.brightness}`);
    if (result.screenOn !== undefined) lines.push(`Screen: ${result.screenOn ? 'On' : 'Off'}`);
    if (result.clockId !== undefined) lines.push(`Clock Face: ${result.clockId}`);
    if (result.failure) lines.push(formatFailure(result.failure));
    if (result.hourFormat !== undefined) lines.push(`Hour format: ${result.hourFormat}`);
    if (result.temperatureUnit !== undefined)
      lines.push(`Temperature unit: ${result.temperatureUnit}`);
    if (result.rotation !== undefined) lines.push(`Rotation: ${result.rotation}°`);
    if (result.mirror !== undefined) lines.push(`Mirror: ${result.mirror}`);
    if (result.applied.length > 0) {
      lines.push(`\nApplied: ${result.applied.join(', ')}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
