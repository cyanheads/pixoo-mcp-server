/**
 * @fileoverview Built-in tool validation, payloads, retry behavior and read-back.
 * @module tests/tools/pixoo-run-device-tool.tool.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { pixooRunDeviceTool } from '@/mcp-server/tools/definitions/pixoo-run-device-tool.tool.js';
import { initPixooService } from '@/services/pixoo/pixoo-service.js';
import {
  expectDeviceFailure,
  type FakePixoo,
  pixooReply,
  resultText,
  startFakePixoo,
} from '../helpers/device-failure.js';
import { expectForwardedRecovery } from '../helpers/expect-forwarded-recovery.js';

let device: FakePixoo | undefined;

beforeEach(() => {
  vi.stubEnv('PIXOO_IP', '127.0.0.1');
  resetServerConfig();
  initPixooService(
    {} as Parameters<typeof initPixooService>[0],
    {} as Parameters<typeof initPixooService>[1],
  );
});

afterEach(async () => {
  await device?.close();
  device = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetServerConfig();
});

const timer = { tool: 'timer', action: 'start', seconds: 601 } as const;
const buzzer = { tool: 'buzzer', onMs: 100, offMs: 0, totalMs: 500 } as const;

it.each([
  [timer, { Command: 'Tools/SetTimer', Status: 1, Minute: 10, Second: 1 }],
  [
    { tool: 'timer', action: 'stop' },
    { Command: 'Tools/SetTimer', Status: 0, Minute: 0, Second: 0 },
  ],
  [
    { tool: 'stopwatch', action: 'start' },
    { Command: 'Tools/SetStopWatch', Status: 1 },
  ],
  [
    { tool: 'stopwatch', action: 'stop' },
    { Command: 'Tools/SetStopWatch', Status: 0 },
  ],
  [
    { tool: 'stopwatch', action: 'reset' },
    { Command: 'Tools/SetStopWatch', Status: 2 },
  ],
  [
    { tool: 'scoreboard', blue: 0, red: 999 },
    { Command: 'Tools/SetScoreBoard', BlueScore: 0, RedScore: 999 },
  ],
  [
    { tool: 'noise_meter', action: 'start' },
    { Command: 'Tools/SetNoiseStatus', NoiseStatus: 1 },
  ],
  [
    { tool: 'noise_meter', action: 'stop' },
    { Command: 'Tools/SetNoiseStatus', NoiseStatus: 0 },
  ],
  [
    buzzer,
    { Command: 'Device/PlayBuzzer', ActiveTimeInCycle: 100, OffTimeInCycle: 0, PlayTotalTime: 500 },
  ],
] as const)('sends %o and reads back without switching channels', async (input, wire) => {
  device = await startFakePixoo((command) =>
    command === 'Channel/GetAllConf'
      ? { body: '{"error_code":0,"LightSwitch":0,"Brightness":10}' }
      : pixooReply(command, 0),
  );
  const result = await runToolContract(pixooRunDeviceTool, input);
  expect(device.commands).toEqual([wire.Command, 'Channel/GetIndex', 'Channel/GetAllConf']);
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body))).toEqual(wire);
  expect(result.structuredContent).toMatchObject({
    acknowledged: true,
    applied: input,
    deviceState: { reachable: true, channel: 'faces', brightness: 10, screenOn: false },
  });
  const text = resultText(result);
  expect(text).toContain('Acknowledged: true');
  expect(text).toContain('Channel: faces');
  for (const [key, val] of Object.entries(input))
    expect(text).toContain(`"${key}":${JSON.stringify(val)}`);
  if (input.tool === 'buzzer') expect(result.structuredContent).not.toHaveProperty('notice');
  else {
    expect(result.structuredContent).toMatchObject({
      notice: expect.stringMatching(/screen is off.*brightness is 10/),
    });
    expect(text).toMatch(/screen is off.*brightness is 10/);
  }
  expect(text).not.toContain('custom');
});

it.each([
  {},
  { tool: 'timer', action: 'start' },
  { ...timer, seconds: 0 },
  { ...timer, action: 'reset' },
  { ...timer, action: 'stop' },
  { ...timer, red: 3 },
  { tool: 'stopwatch' },
  { tool: 'noise_meter', action: 'reset' },
  { tool: 'scoreboard', blue: -1, red: 0 },
  { tool: 'scoreboard', blue: 0, red: 1000 },
  { tool: 'scoreboard', blue: 0 },
  { ...buzzer, totalMs: 0 },
  { ...buzzer, onMs: 0 },
  { ...buzzer, offMs: -1 },
  { tool: 'buzzer', onMs: 1 },
])('rejects %o before any request', async (input) => {
  const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error_code: 0 }));
  const result = await runToolContract<Parameters<typeof runToolContract>[0]>(
    pixooRunDeviceTool,
    input,
  );
  expect(result.isError).toBe(true);
  expect(spy).not.toHaveBeenCalled();
});

it.each([
  [{ status: 500, body: '' }, 'device_http_error', true],
  [{ status: 404, body: '' }, 'device_http_error', false],
  [{ body: '{}' }, 'device_invalid_response', false],
  [{ body: '{"error_code":2}' }, 'device_rejected', undefined],
] as const)('returns %s without a second beep', async (reply, reason, retryable) => {
  device = await startFakePixoo(() => reply);
  const result = await runToolContract(pixooRunDeviceTool, buzzer);
  expect(device.commands).toEqual(['Device/PlayBuzzer']);
  expectDeviceFailure(result, pixooRunDeviceTool.errors, reason, retryable);
  expectForwardedRecovery(result, pixooRunDeviceTool.errors, reason);
});

it('does not restart a timer after a network failure', async () => {
  const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('connection dropped'));
  const result = await runToolContract(pixooRunDeviceTool, timer);
  expect(spy).toHaveBeenCalledTimes(1);
  expectDeviceFailure(result, pixooRunDeviceTool.errors, 'device_unreachable', true);
  expectForwardedRecovery(result, pixooRunDeviceTool.errors, 'device_unreachable');
});

it('returns the configuration recovery with no panel configured', async () => {
  vi.stubEnv('PIXOO_IP', '');
  const result = await runToolContract(pixooRunDeviceTool, timer);
  expectForwardedRecovery(result, pixooRunDeviceTool.errors, 'no_device_configured');
});

it('keeps the acknowledged action if the channel read fails', async () => {
  device = await startFakePixoo((command) =>
    command === 'Channel/GetIndex' ? { body: '{}' } : pixooReply(command),
  );
  const result = await runToolContract<Parameters<typeof runToolContract>[0]>(pixooRunDeviceTool, {
    tool: 'TIMER',
    action: ' start ',
    seconds: '601',
  });
  expect(result.structuredContent).toMatchObject({
    acknowledged: true,
    applied: timer,
    deviceState: { reachable: false, failure: { reason: 'device_invalid_response' } },
  });
  expect(resultText(result)).toContain('device_invalid_response');
  expect(result.structuredContent).not.toHaveProperty('notice');
});
