/**
 * @fileoverview Retain the hardware revision from Divoom's LAN discovery service.
 * @module services/pixoo/discovery
 */
import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

const discovery = z.object({
  ReturnCode: z.literal(0).optional(),
  DeviceList: z.array(z.unknown()),
});
const identifier = z
  .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.int().nonnegative());
const panel = z
  .object({
    DevicePrivateIP: z.string().trim().min(1),
    DeviceName: z.string().min(1).optional().catch(undefined),
    DeviceId: identifier.optional().catch(undefined),
    Hardware: identifier.optional().catch(undefined),
  })
  .transform(({ DevicePrivateIP: ip, DeviceName, DeviceId, Hardware }) => ({
    ip,
    ...(DeviceName === undefined ? {} : { name: DeviceName }),
    ...(DeviceId === undefined ? {} : { id: DeviceId }),
    ...(Hardware === undefined ? {} : { hardware: Hardware }),
  }));

/** An incomplete list cannot establish that a configured panel is missing. */
export interface Discovery {
  devices: z.infer<typeof panel>[];
  omitted: number;
}

/** Query the cloud once. No device writes or guessed values for absent identifiers. */
export async function discoverPanels(timeoutMs: number, signal: AbortSignal): Promise<Discovery> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  try {
    const response = await fetch('https://app.divoom-gz.com/Device/ReturnSameLANDevice', {
      method: 'POST',
      signal: deadline,
    });
    if (response.ok) {
      const result = discovery.safeParse(await response.json());
      if (result.success) {
        const devices = result.data.DeviceList.flatMap((row) => {
          const parsed = panel.safeParse(row);
          return parsed.success ? [parsed.data] : [];
        });
        const omitted = result.data.DeviceList.length - devices.length;
        if (devices.length || !omitted) return { devices, omitted };
      }
    } else await response.body?.cancel();
  } catch (error) {
    signal.throwIfAborted();
    if (
      !(
        error instanceof TypeError ||
        error instanceof SyntaxError ||
        (error instanceof Error && 'code' in error)
      )
    )
      throw error;
  }
  throw serviceUnavailable(
    'Could not read the device list from Divoom. Check your internet connection or set PIXOO_IP manually.',
    { reason: 'discovery_failed', retryable: true },
  );
}
