/**
 * @fileoverview The post-render push path shared by the four push tools: keep the
 * rendered preview when a push fails, and flag a successful push the panel won't show.
 * @module mcp-server/tools/device-push
 */

import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { type PreviewWriter, saveTempPreview } from '@/renderer/preview.js';
import type { DeviceStateSnapshot } from '@/services/pixoo/pixoo-service.js';

/** Brightness at or below this reads as dark on the panel. */
export const DIM_BRIGHTNESS = 10;

/**
 * Run a device push. A failed push rethrows its typed error — code, `reason`,
 * `retryable`, and recovery hint untouched — with the preview's path added as
 * `data.outputFiles` and named in the message: the files this call already saved, or
 * a copy written under the OS temp dir when it saved none. Error results carry no
 * `ctx.content` blocks, so the file is how the render outlives the failure. Once the
 * call's `signal` has aborted, the error goes back untouched whatever its type: a
 * cancelled call is not a failed push, and keeps no preview.
 */
export async function pushKeepingPreview(
  push: () => Promise<DeviceStateSnapshot>,
  savedFiles: string[],
  writePreview: PreviewWriter,
  signal: AbortSignal,
): Promise<DeviceStateSnapshot> {
  try {
    return await push();
  } catch (err) {
    if (!(err instanceof McpError) || signal.aborted) throw err;
    const outputFiles = savedFiles.length > 0 ? savedFiles : [await saveTempPreview(writePreview)];
    throw new McpError(
      err.code,
      `${err.message.replace(/[^.!?]$/, '$&.')} Rendered preview saved to ${outputFiles.join(', ')}.`,
      { ...err.data, outputFiles },
      { cause: err },
    );
  }
}

/**
 * Name every reason a pushed render may not show on the panel, each with the call
 * that fixes it. Undefined when the device reads as visible, or when the read-back
 * never reached it and there is nothing to judge.
 */
export function visibilityNotice(
  state: DeviceStateSnapshot,
  operation: 'push' | 'overlay' | 'tool' = 'push',
): string | undefined {
  if (!state.reachable) return;
  const problems: string[] = [];
  if (state.screenOn === false) {
    problems.push('the screen is off (pixoo_control_device with screen: "on")');
  }
  if (state.brightness !== undefined && state.brightness <= DIM_BRIGHTNESS) {
    problems.push(`brightness is ${state.brightness} (pixoo_control_device with brightness: 80)`);
  }
  if (operation !== 'tool' && state.channel !== undefined && state.channel !== 'custom') {
    problems.push(
      operation === 'overlay'
        ? `the device is on the ${state.channel} channel (push a render first, then set the overlay again)`
        : `the device is on the ${state.channel} channel (pixoo_control_device with channel: "custom")`,
    );
  }
  if (problems.length === 0) return;
  const subject =
    operation === 'push'
      ? 'Pushed, but the render'
      : operation === 'overlay'
        ? 'Set, but the overlay'
        : 'The device tool';
  return `${subject} may not be visible: ${problems.join('; ')}.`;
}
