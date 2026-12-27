/**
 * @fileoverview Shared schemas and text for a device read-back.
 * @module mcp-server/tools/device-state
 */
import { z } from '@cyanheads/mcp-ts-core';
import {
  DEVICE_FAILURE_MESSAGES,
  HOUR_FORMATS,
  ROTATIONS,
  TEMPERATURE_UNITS,
} from '@/services/pixoo/device-settings.js';

/** Fields available after every command, even if the status read failed. */
export const deviceStateSchema = z.object({
  reachable: z
    .boolean()
    .describe(
      'True when the channel read returned a successful Pixoo reply. When false see failure, and use push: false for previews.',
    ),
  failure: z
    .object({
      reason: z
        .enum(Object.keys(DEVICE_FAILURE_MESSAGES) as (keyof typeof DEVICE_FAILURE_MESSAGES)[])
        .describe('Why the channel could not be read.'),
      message: z.string().describe('Next step for diagnosing the status failure.'),
    })
    .optional()
    .describe('Status read failure, present only when unreachable.'),
  channel: z.string().optional().describe('Current channel name, when reported.'),
  brightness: z.number().optional().describe('Current brightness (0–100), when reported.'),
  screenOn: z.boolean().optional().describe('True if the screen is on, when reported.'),
  clockId: z
    .number()
    .optional()
    .describe(
      'Selected clock face ID when reported, even on other channels. Use pixoo_list_clock_faces to look up faces and pixoo_control_device with channel "faces" and clockFaceId to select one.',
    ),
});

/** Full status reads also include settings that reset at power-off. */
export const statusSchema = deviceStateSchema.extend({
  hourFormat: z
    .enum(HOUR_FORMATS)
    .optional()
    .describe(
      'Clock format for device faces. Does not change rendered pixels. Resets at power-off.',
    ),
  temperatureUnit: z
    .enum(TEMPERATURE_UNITS)
    .optional()
    .describe(
      'Temperature unit for device faces. Does not change rendered pixels. Resets at power-off.',
    ),
  rotation: z
    .literal(ROTATIONS)
    .optional()
    .describe('Panel rotation in degrees. Resets at power-off.'),
  mirror: z
    .boolean()
    .optional()
    .describe('Whether panel mirroring is enabled. Resets at power-off.'),
});

/** Only pushes perform a pre-switch channel read. */
export const pushDeviceStateSchema = deviceStateSchema
  .extend({
    previousChannel: z
      .string()
      .optional()
      .describe(
        'Channel before the push, when known. To restore it, pass it as channel to pixoo_control_device.',
      ),
  })
  .optional()
  .describe('Device state after the push. Absent when push: false.');

/** Keep reason and recovery together on every tool’s text surface. */
export function formatFailure(
  failure: NonNullable<z.infer<typeof deviceStateSchema>['failure']>,
): string {
  return `Status failure (${failure.reason}): ${failure.message}`;
}

/** Render all known device fields, leaving missing values out. */
export function formatDeviceState(ds: NonNullable<z.infer<typeof pushDeviceStateSchema>>): string {
  const parts = [`**Device:** ${ds.reachable ? 'Reachable' : 'Unreachable'}`];
  if (ds.channel) parts.push(`Channel: ${ds.channel}`);
  if (ds.brightness !== undefined) parts.push(`Brightness: ${ds.brightness}`);
  if (ds.screenOn !== undefined) parts.push(`Screen: ${ds.screenOn ? 'On' : 'Off'}`);
  if (ds.clockId !== undefined) parts.push(`Clock: ${ds.clockId}`);
  if (ds.previousChannel) parts.push(`Previous channel: ${ds.previousChannel}`);
  if (ds.failure) parts.push(formatFailure(ds.failure));
  return parts.join(' | ');
}
