/**
 * @fileoverview Run one built-in Pixoo device tool without switching channels.
 * @module mcp-server/tools/definitions/pixoo-run-device-tool.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { deviceActionInput, parseDeviceAction } from '@/services/pixoo/device-action.js';
import { getPixooService } from '@/services/pixoo/pixoo-service.js';
import { visibilityNotice } from '../device-push.js';
import { deviceStateSchema, formatDeviceState } from '../device-state.js';

/** Acknowledgement confirms the command, not a running tool or an automatic return on stop. */
export const pixooRunDeviceTool = tool('pixoo_run_device_tool', {
  title: 'pixoo_run_device_tool',
  description:
    'Run a built-in Pixoo countdown timer, stopwatch, scoreboard or noise meter, or sound the buzzer. Display tools may replace what is showing. Stopping does not guarantee restoration. Check the read-back before switching channels with pixoo_control_device. Repeating a start may restart it.',
  annotations: { idempotentHint: false, destructiveHint: true },
  input: deviceActionInput,
  output: z.object({
    acknowledged: z.boolean().describe('True when the panel acknowledged the command.'),
    applied: deviceActionInput.describe('Command and settings acknowledged by the panel.'),
    deviceState: deviceStateSchema.describe(
      'Status read after the command. Does not indicate whether a built-in tool is running.',
    ),
  }),
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe('Screen or brightness issues that may hide the display tool.'),
  },
  errors: [
    {
      reason: 'no_device_configured',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'PIXOO_IP is not set.',
      recovery: 'Run pixoo_discover_devices, set PIXOO_IP and restart the server.',
      thrownBy: 'service',
    },
    {
      reason: 'device_unreachable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The network request failed or timed out.',
      recovery:
        'Check the panel before repeating a command. Match PIXOO_IP and PIXOO_HARDWARE to pixoo_discover_devices.',
      thrownBy: 'service',
    },
    {
      reason: 'device_http_error',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The panel endpoint returned a non-2xx HTTP status.',
      recovery:
        'Check the panel before repeating the command and verify PIXOO_HARDWARE with pixoo_discover_devices.',
      thrownBy: 'service',
    },
    {
      reason: 'device_invalid_response',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The reply was not a Pixoo acknowledgement.',
      recovery: 'Match PIXOO_IP and PIXOO_HARDWARE to the panel in pixoo_discover_devices.',
      thrownBy: 'service',
    },
    {
      reason: 'device_rejected',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The panel rejected the device command.',
      recovery:
        'Check that the panel supports this built-in tool and accepts the requested settings.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const applied = parseDeviceAction(input);
    const deviceState = await getPixooService().runDeviceTool(applied, ctx);
    if (applied.tool !== 'buzzer') {
      const notice = visibilityNotice(deviceState, 'tool');
      if (notice) ctx.enrich.notice(notice);
    }
    return { acknowledged: true, applied, deviceState };
  },
  format: ({ acknowledged, applied, deviceState }) => [
    {
      type: 'text',
      text: `Acknowledged: ${acknowledged}\nApplied: \`${JSON.stringify(applied)}\`\n${formatDeviceState(deviceState)}`,
    },
  ],
});
