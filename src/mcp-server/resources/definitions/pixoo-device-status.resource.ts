/**
 * @fileoverview pixoo://device/status resource — live device snapshot.
 * @module mcp-server/resources/definitions/pixoo-device-status.resource
 */

import { resource, z } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from '@/config/server-config.js';
import { statusSchema } from '@/mcp-server/tools/device-state.js';
import { getPixooService } from '@/services/pixoo/pixoo-service.js';

export const pixooDeviceStatusResource = resource('pixoo://device/status', {
  name: 'device-status',
  title: 'Pixoo Device Status',
  description:
    'Read channel, brightness, screen state, clock face, hour format, temperature unit, rotation, mirroring and display size. An unsuccessful channel read returns reachable: false with a failure reason and next step.',
  mimeType: 'application/json',
  params: z.object({}),
  // No cacheHint: this is live device state, so every read must reach the device.

  output: statusSchema.extend({
    displaySize: z.number().describe('Configured display size in pixels (16, 32, or 64).'),
    configuredIp: z
      .string()
      .nullable()
      .describe('Configured PIXOO_IP value, or null when the server has no device configured.'),
  }),

  async handler(_params, ctx) {
    const cfg = getServerConfig();
    const svc = getPixooService();
    const status = await svc.getStatus(ctx, true);
    return {
      ...status,
      displaySize: cfg.pixooSize,
      configuredIp: cfg.pixooIp ?? null,
    };
  },

  list: async () => ({
    resources: [
      {
        uri: 'pixoo://device/status',
        name: 'device-status',
        mimeType: 'application/json',
        description: 'Live panel status, settings and failure details when unreachable.',
      },
    ],
  }),
});
