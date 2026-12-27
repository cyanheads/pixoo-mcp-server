/**
 * @fileoverview pixoo_discover_devices tool — find Pixoo devices on the LAN.
 * @module mcp-server/tools/definitions/pixoo-discover-devices.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdown } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '@/config/server-config.js';
import { getPixooService } from '@/services/pixoo/pixoo-service.js';

export const pixooDiscoverDevices = tool('pixoo_discover_devices', {
  title: 'pixoo_discover_devices',
  description:
    "Find local panels through Divoom's cloud (app.divoom-gz.com, requires internet). Set PIXOO_IP to the panel address and PIXOO_HARDWARE to 96 if discovery reports hardware 96. Use pixoo_control_device for ongoing control. Previews and clock face searches need no device.",
  annotations: { readOnlyHint: true, openWorldHint: true },

  input: z.object({
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30000)
      .default(5000)
      .describe('Discovery timeout in milliseconds (default: 5000ms).'),
  }),

  output: z.object({
    devices: z
      .array(
        z
          .object({
            name: z
              .string()
              .optional()
              .describe('Device display name when reported (e.g. "Pixoo64").'),
            id: z
              .number()
              .optional()
              .describe('Numeric device ID when available. Use ip for PIXOO_IP.'),
            hardware: z
              .number()
              .int()
              .optional()
              .describe(
                'Hardware version when reported by discovery. Version 96 requires PIXOO_HARDWARE=96.',
              ),
            ip: z
              .string()
              .describe('Device IP address on the local network. Set this as PIXOO_IP.'),
          })
          .describe('A discovered Pixoo device on the local network.'),
      )
      .describe('Discovered Pixoo devices on the local network.'),
    configuredIp: z
      .string()
      .optional()
      .describe('Currently configured PIXOO_IP value (absent if not set).'),
    configuredIpFound: z
      .boolean()
      .optional()
      .describe(
        'Whether the configured address was found. Absent if PIXOO_IP is unset or an incomplete list prevents ruling out a match.',
      ),
  }),

  enrichment: {
    notice: z
      .string()
      .optional()
      .describe('Setup guidance, hardware mismatches or incomplete discovery results.'),
  },

  errors: [
    {
      reason: 'discovery_failed',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Divoom is unreachable or its device list cannot be read.',
      retryable: true,
      recovery:
        'Ensure this server has internet access for the Divoom discovery endpoint, or set PIXOO_IP manually.',
      thrownBy: 'service',
    },
  ],

  async handler(input, ctx) {
    const cfg = getServerConfig();
    const svc = getPixooService();

    const { devices, omitted } = await svc.discoverDevices(input.timeoutMs, ctx);

    const configuredIp = cfg.pixooIp;
    let configuredIpFound: boolean | undefined;

    const match = devices.find((device) => device.ip === configuredIp);
    const notices: string[] = [];
    if (omitted)
      notices.push(
        `Skipped ${omitted} discovery record(s) without a usable IP. Retry discovery for the full list.`,
      );
    if (configuredIp) {
      if (match || !omitted) configuredIpFound = match !== undefined;
      if (configuredIpFound === false)
        notices.push(
          `PIXOO_IP is set to "${escapeMarkdownInline(configuredIp)}" but that IP was not found in discovery results. Check the device is on and connected to the same network, or update PIXOO_IP to a discovered address.`,
        );
      else if (
        match?.hardware !== undefined &&
        (match.hardware === 96) !== (cfg.pixooHardware === 96)
      ) {
        notices.push(
          `This panel reports hardware ${match.hardware}. Set PIXOO_HARDWARE=${match.hardware} and restart the server. Pushes will use the wrong endpoint until then.`,
        );
      }
    } else if (devices.length === 0) {
      notices.push(
        'No devices found. Check the device is powered on and connected to the same network as this server. If discovery fails consistently, set PIXOO_IP manually to the device address.',
      );
    } else if (devices[0]?.hardware !== 96 && devices[0]) {
      notices.push(
        `Found ${devices.length} device(s). Set PIXOO_IP=${devices[0].ip} to configure the server.`,
      );
    }
    for (const device of devices) {
      if (device.hardware === 96 && device.ip !== configuredIp) {
        notices.push(`Set PIXOO_IP=${device.ip} and PIXOO_HARDWARE=96 to use that panel.`);
      }
    }
    if (notices.length) ctx.enrich.notice(notices.join(' '));

    return {
      devices,
      ...(configuredIp === undefined ? {} : { configuredIp }),
      ...(configuredIpFound === undefined ? {} : { configuredIpFound }),
    };
  },

  format: (result) => {
    const lines: string[] = [];

    if (result.devices.length === 0) {
      lines.push('No Pixoo devices found on the local network.');
    } else {
      lines.push(`Found **${result.devices.length}** device(s):\n`);
      for (const d of result.devices) {
        lines.push(
          `- ${d.name === undefined ? 'Unnamed device' : `**${escapeMarkdownInline(d.name)}**`}${d.id === undefined ? '' : ` (ID: ${d.id})`} — IP: ${markdown().inlineCode(d.ip).build()}${d.hardware === undefined ? '' : ` · Hardware: ${d.hardware}`}`,
        );
      }
    }

    if (result.configuredIp) {
      lines.push(
        `\n**Configured PIXOO_IP:** ${markdown().inlineCode(result.configuredIp).build()}` +
          (result.configuredIpFound !== undefined
            ? ` (${result.configuredIpFound ? '✓ found in results' : '✗ not found in results'})`
            : ''),
      );
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
