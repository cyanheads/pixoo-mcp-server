/**
 * @fileoverview Exercise both Pixoo wire protocols at the HTTP boundary.
 * @module tests/services/pixoo/hardware.test
 */
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { Canvas } from '@cyanheads/pixoo-toolkit';
import { afterEach, expect, it, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { PixooService } from '@/services/pixoo/pixoo-service.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetServerConfig();
});

function panel(hardware: string, reply: object) {
  vi.stubEnv('PIXOO_IP', '127.0.0.1');
  vi.stubEnv('PIXOO_HARDWARE', hardware);
  const calls: Array<{ url: string; payload: Record<string, unknown> }> = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), payload: JSON.parse(String(init.body)) });
    return Response.json(reply);
  });
  return calls;
}

it('stops hardware 96 at an aborted animation frame', async () => {
  panel('96', { ReturnCode: 0 });
  const controller = new AbortController();
  const commands: string[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const command = JSON.parse(String(init.body)).Command;
    commands.push(command);
    if (command === 'Draw/SendHttpGif') {
      controller.abort();
      init.signal?.throwIfAborted();
    }
    return Response.json({ ReturnCode: 0, SelectIndex: 3 });
  });
  await expect(
    new PixooService().pushAnimation(
      [new Canvas(64), new Canvas(64)],
      120,
      createMockContext({ signal: controller.signal }),
    ),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(commands).toEqual(['Channel/GetIndex', 'Draw/ResetHttpGifId', 'Draw/SendHttpGif']);
});

it.each(['-1', '96.5', '96abc', '0x60', '1e2'])('rejects hardware %s', (hardware) => {
  panel(hardware, { error_code: 0 });
  expect(() => new PixooService().setBrightness(3, createMockContext())).toThrow();
});

it.each(['', '90', '92', '97'])('keeps /post and error_code for hardware %s', async (hardware) => {
  const calls = panel(hardware, { error_code: 0 });
  expect(await new PixooService().setBrightness(3, createMockContext())).toMatchObject({
    ok: true,
  });
  expect(calls).toEqual([
    { url: 'http://127.0.0.1/post', payload: { Command: 'Channel/SetBrightness', Brightness: 3 } },
  ]);
});

it('routes hardware 96 reads, resets, frames and settings without adding a port to PIXOO_IP', async () => {
  const calls = panel('96', { ReturnCode: 0, SelectIndex: 3, Brightness: 67 });
  const svc = new PixooService();
  const ctx = createMockContext();
  await svc.setBrightness(67, ctx);
  await expect(
    svc.pushAnimation([new Canvas(64), new Canvas(64)], 120, ctx),
  ).resolves.toMatchObject({ reachable: true, brightness: 67 });
  expect(calls.map((c) => c.payload['Command'])).toEqual([
    'Channel/SetBrightness',
    'Channel/GetIndex',
    'Draw/ResetHttpGifId',
    'Draw/SendHttpGif',
    'Draw/SendHttpGif',
    'Channel/GetIndex',
    'Channel/GetAllConf',
  ]);
  for (const call of calls) {
    expect(call.url).toBe('http://127.0.0.1:9000/divoom_api');
    expect(call.payload['ReturnCode']).toBe(0);
  }
});

it('reports a hardware 96 rejection without inventing an error_code field', async () => {
  panel('96', { ReturnCode: 7 });
  const result = new PixooService().pushFrame(new Canvas(64), createMockContext());
  await expect(result).rejects.toMatchObject({
    message: expect.stringContaining('code 7'),
    data: { deviceCode: 7, reason: 'device_rejected' },
  });
  await expect(result).rejects.not.toThrow('error_code');
});

it.each([
  [{ ReturnCode: 2 }, 'device'],
  [{ ReturnCode: 0, error_code: 4 }, 'device'],
  [{ error_code: 0, ReturnCode: 5 }, 'device'],
  [{ ReturnCode: '0' }, 'response'],
  [{}, 'response'],
] as const)('refuses hardware 96 reply %j', async (reply, kind) => {
  const calls = panel('96', reply);
  expect(await new PixooService().setScreen(true, createMockContext())).toMatchObject({
    ok: false,
    kind,
  });
  expect(calls).toHaveLength(1);
});

it.each([{ ReturnCode: 0 }, { error_code: 0 }, { ReturnCode: 0, error_code: 0 }])(
  'accepts a documented acknowledgement %j',
  async (reply) => {
    panel('96', reply);
    expect(await new PixooService().setScreen(false, createMockContext())).toMatchObject({
      ok: true,
    });
  },
);
