/**
 * @fileoverview Select the device transport while retaining the toolkit's frame queue.
 * @module services/pixoo/device-client
 */
import { z } from '@cyanheads/mcp-ts-core';
import { invalidParams } from '@cyanheads/mcp-ts-core/errors';
import { type PixooCallOptions, PixooClient, type PixooResult } from '@cyanheads/pixoo-toolkit';
import { getServerConfig } from '@/config/server-config.js';

const acknowledgement = z
  .looseObject({
    ReturnCode: z.number().optional(),
    error_code: z.number().optional(),
  })
  .refine((reply) => reply.ReturnCode !== undefined || reply.error_code !== undefined);

/**
 * All high-level PixooClient operations go through send, including each animation frame.
 * Hardware 96 has a different route and acknowledgement. Do not replay a command
 * after a lost reply, since it may have reached the panel.
 */
class Hardware96Client extends PixooClient {
  override readonly url = `http://${this.ip}:9000/divoom_api`;

  override send<T = Record<string, unknown>>(
    command: string,
    params?: Record<string, unknown>,
    options?: PixooCallOptions,
  ): Promise<PixooResult<T>>;
  override async send(
    command: string,
    params: Record<string, unknown> = {},
    { signal }: PixooCallOptions = {},
  ): Promise<PixooResult<unknown>> {
    signal?.throwIfAborted();
    const body = JSON.stringify({ ...params, Command: command, ReturnCode: 0 });
    const timeout = AbortSignal.timeout(5000);
    let reply: unknown;
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) {
        await response.body?.cancel();
        return {
          ok: false,
          kind: 'http',
          status: response.status,
          message: `HTTP ${response.status}`,
        };
      }
      reply = await response.json();
    } catch (error) {
      signal?.throwIfAborted();
      if (timeout.aborted)
        return { ok: false, kind: 'timeout', message: 'Device request timed out' };
      if (error instanceof SyntaxError)
        return { ok: false, kind: 'response', message: 'Device reply is not JSON' };
      if (error instanceof TypeError || (error instanceof Error && 'code' in error))
        return { ok: false, kind: 'network', message: 'Could not reach the device' };
      throw error;
    }
    const parsed = acknowledgement.safeParse(reply);
    if (!parsed.success)
      return {
        ok: false,
        kind: 'response',
        message: 'Expected a numeric ReturnCode or error_code from the device',
      };
    const { ReturnCode, error_code } = parsed.data;
    const code = ReturnCode || error_code;
    if (code)
      return {
        ok: false,
        kind: 'device',
        deviceCode: code,
        message: `Device rejected ${command} (code ${code})`,
      };
    return { ok: true, data: { ...parsed.data, error_code: 0 } };
  }
}

/** Create a client for the configured display. Throws no_device_configured before any request. */
export function createPixooClient(retries: number): PixooClient {
  const { pixooHardware, pixooIp, pixooSize } = getServerConfig();
  if (!pixooIp)
    throw invalidParams(
      'No device configured — PIXOO_IP is not set. Run pixoo_discover_devices to find your device IP.',
      { reason: 'no_device_configured' },
    );
  const Client = pixooHardware === 96 ? Hardware96Client : PixooClient;
  return new Client(pixooIp, { size: pixooSize, timeout: 5000, retries });
}
