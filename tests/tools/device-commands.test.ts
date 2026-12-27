/**
 * @fileoverview Device commands at the toolkit's HTTP boundary.
 * @module tests/tools/device-commands.test
 */

import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { pixooDeviceStatusResource } from '@/mcp-server/resources/definitions/pixoo-device-status.resource.js';
import { pixooControlDevice } from '@/mcp-server/tools/definitions/pixoo-control-device.tool.js';
import { pixooDesignBrief } from '@/mcp-server/tools/definitions/pixoo-design-brief.tool.js';
import { pixooOverlayText } from '@/mcp-server/tools/definitions/pixoo-overlay-text.tool.js';
import { initPixooService } from '@/services/pixoo/pixoo-service.js';
import { resultText } from '../helpers/device-failure.js';

const requests: unknown[] = [];
let config: Record<string, unknown>;
let index: number;

beforeEach(() => {
  vi.stubEnv('PIXOO_IP', '127.0.0.1');
  vi.stubEnv('PIXOO_SIZE', '64');
  resetServerConfig();
  initPixooService(
    {} as Parameters<typeof initPixooService>[0],
    {} as Parameters<typeof initPixooService>[1],
  );
  index = 3;
  config = { Brightness: 11, LightSwitch: 1, CurClockId: 0 };
  requests.length = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    expect(String(url)).toBe('http://127.0.0.1/post');
    const request = JSON.parse(String(init?.body));
    requests.push(request);
    if (request.Command === 'Channel/GetIndex')
      return Response.json({ error_code: 0, SelectIndex: index });
    if (request.Command === 'Channel/GetAllConf')
      return Response.json({ error_code: 0, ...config });
    return Response.json({ error_code: 0 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetServerConfig();
});

const set = { mode: 'set', id: 3, text: 'A' } as const;

it('keeps text defaults, direction, color and alignment on the plain-text command', async () => {
  const result = await runToolContract(pixooOverlayText, {
    ...set,
    direction: 'right',
    align: 'center',
    color: 'orange',
  });
  expect(requests[0]).toEqual({
    Command: 'Draw/SendHttpText',
    TextId: 3,
    TextString: 'A',
    dir: 1,
    x: 0,
    y: 0,
    font: 0,
    TextWidth: 64,
    speed: 50,
    color: '#ffa500',
    align: 2,
  });
  expect(result.structuredContent).toMatchObject({ mode: 'set', id: 3, acknowledged: true });
  expect(result.structuredContent).not.toHaveProperty('notice');
});

it.each([{ font: 8 }, { width: 15 }, { text: 'é'.repeat(256) }])(
  'rejects out-of-contract plain text %o',
  async (input) => {
    const result = await runToolContract(pixooOverlayText, { ...set, ...input });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain(Object.keys(input)[0]);
    expect(requests).toEqual([]);
  },
);

it.each([0, 19])('clears all overlays regardless of id %i', async (id) => {
  const result = await runToolContract(pixooOverlayText, { mode: 'clear', id, width: 0, font: 18 });
  expect(requests).toEqual([{ Command: 'Draw/ClearHttpText' }]);
  expect(result.structuredContent).toMatchObject({
    mode: 'clear',
    id,
    notice: expect.stringMatching(/all overlays/i),
  });
  expect(resultText(result)).toMatch(/all overlays/i);
});

it('accepts 511 bytes and the inclusive plain text bounds', async () => {
  const result = await runToolContract(pixooOverlayText, {
    ...set,
    text: 'é'.repeat(255) + 'A',
    font: 7,
    width: 16,
    speed: 100,
  });
  expect(requests[0]).toMatchObject({ font: 7, TextWidth: 16, speed: 100 });
  expect(result.structuredContent).toMatchObject({
    deviceState: { channel: 'custom', clockId: 0 },
  });
  expect(resultText(result)).toContain('Clock: 0');
});

it.each([
  ['time', 5],
  ['time-seconds', 6],
  ['date', 11],
  ['weekday', 14],
  ['temperature', 17],
  ['temperature-high', 18],
  ['temperature-low', 19],
  ['weather', 20],
] as const)('sets %s on the display list', async (content, type) => {
  index = 0;
  config = { Brightness: 10, LightSwitch: 0 };
  const result = await runToolContract(pixooOverlayText, {
    mode: 'set',
    id: 1,
    content,
    x: 12,
    y: 48,
    color: '#fc0',
  });
  expect(requests).toEqual([
    {
      Command: 'Draw/SendHttpItemList',
      ItemList: [
        {
          TextId: 1,
          type,
          x: 12,
          y: 48,
          TextWidth: 52,
          Textheight: 16,
          font: 2,
          align: 1,
          dir: 0,
          color: '#ffcc00',
          speed: 50,
        },
      ],
    },
    { Command: 'Channel/GetIndex' },
    { Command: 'Channel/GetAllConf' },
  ]);
  expect(result.structuredContent).toMatchObject({
    acknowledged: true,
    content,
    deviceState: { channel: 'faces', brightness: 10, screenOn: false },
    notice: expect.stringMatching(
      /clock, location and units.*screen is off.*brightness is 10.*push a render first/,
    ),
  });
  expect(resultText(result)).toMatch(
    /clock, location and units.*screen is off.*brightness is 10.*push a render first/,
  );
});

it.each([
  { text: '' },
  { width: 0 },
  { x: 63, width: 2 },
  { y: 49 },
  { height: 0 },
  { content: 'text', height: 16, text: 'A' },
  { content: 'text', text: '' },
])('rejects incompatible item fields %o before the device', async (input) => {
  const result = await runToolContract<Parameters<typeof runToolContract>[0]>(pixooOverlayText, {
    mode: 'set',
    id: 3,
    content: 'time',
    ...input,
  });
  expect(result.isError).toBe(true);
  expect(requests).toEqual([]);
});

it('honors list font and box overrides at the last pixel', async () => {
  const result = await runToolContract<Parameters<typeof runToolContract>[0]>(pixooOverlayText, {
    mode: 'set',
    id: 19,
    content: ' TIME ',
    x: 63,
    y: 63,
    width: 1,
    height: 1,
    font: 18,
  });
  expect(result.isError).toBeFalsy();
  expect(requests[0]).toMatchObject({ ItemList: [{ TextWidth: 1, Textheight: 1, font: 18 }] });
});

it('retains the acknowledgement when read-back fails and never reads after a rejection', async () => {
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({ error_code: 0 }))
    .mockResolvedValueOnce(Response.json({ error_code: 3 }));
  const result = await runToolContract(pixooOverlayText, set);
  expect(result.structuredContent).toMatchObject({
    acknowledged: true,
    deviceState: { reachable: false, failure: { reason: 'device_rejected' } },
  });
  expect(resultText(result)).toContain('device_rejected');
  expect(result.structuredContent).not.toHaveProperty('notice');
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error_code: 3 }));
  const failure = await runToolContract(pixooOverlayText, {
    mode: 'set',
    id: 0,
    content: 'weather',
  });
  expect(failure.isError).toBe(true);
  expect(resultText(failure)).toContain('device_rejected');
  expect(fetch).toHaveBeenCalledTimes(3);
});

it.each([
  ['no_device_configured', undefined],
  ['device_invalid_response', () => new Response('invalid')],
  ['device_http_error', () => new Response('', { status: 404 })],
  ['device_rejected', () => Response.json({ error_code: 4 })],
] as const)('reports %s on control, brief and resource reads', async (reason, reply) => {
  if (reply) vi.mocked(fetch).mockImplementation(async () => reply());
  else vi.stubEnv('PIXOO_IP', '');
  const control = await runToolContract(pixooControlDevice, {});
  const brief = await runToolContract(pixooDesignBrief, { topic: 'troubleshooting' });
  const resource = await pixooDeviceStatusResource.handler({}, createMockContext());
  expect(resource).toMatchObject({
    reachable: false,
    failure: { reason, message: expect.any(String) },
  });
  expect(control.structuredContent).toMatchObject({ applied: [], failure: resource.failure });
  expect(brief.structuredContent).toMatchObject({ deviceContext: { failure: resource.failure } });
  for (const result of [control, brief]) {
    expect(resultText(result)).toContain(reason);
    expect(resultText(result)).toContain(resource.failure?.message);
  }
});

it.each([0, 1, 2, 3])(
  'maps display settings and rotation mode %i on the wire and in read-back',
  async (mode) => {
    const bit = mode % 2;
    const settings = {
      hourFormat: bit ? '24h' : '12h',
      temperatureUnit: bit ? 'fahrenheit' : 'celsius',
      rotation: ([0, 90, 180, 270] as const)[mode],
      mirror: Boolean(bit),
    } as const;
    config = { Time24Flag: bit, TemperatureMode: bit, GyrateAngle: mode, MirrorFlag: bit };
    const result = await runToolContract(pixooControlDevice, { brightness: 30, ...settings });
    expect(requests).toEqual([
      expect.objectContaining({ Command: 'Channel/SetBrightness' }),
      { Command: 'Device/SetTime24Flag', Mode: bit },
      { Command: 'Device/SetDisTempMode', Mode: bit },
      { Command: 'Device/SetScreenRotationAngle', Mode: mode },
      { Command: 'Device/SetMirrorMode', Mode: bit },
      { Command: 'Channel/GetIndex' },
      { Command: 'Channel/GetAllConf' },
    ]);
    expect(result.structuredContent).toMatchObject({
      ...settings,
      applied: [
        'brightness:30',
        `hourFormat:${settings.hourFormat}`,
        `temperatureUnit:${settings.temperatureUnit}`,
        `rotation:${settings.rotation}`,
        `mirror:${settings.mirror}`,
      ],
    });
    expect(resultText(result)).toContain(`Mirror: ${settings.mirror}`);
    expect(resultText(result)).toContain(`Rotation: ${settings.rotation}°`);
    expect(await pixooDeviceStatusResource.handler({}, createMockContext())).toMatchObject(
      settings,
    );
  },
);

it('omits unknown settings and combines failed setters beside an applied one', async () => {
  config = { Time24Flag: 3, TemperatureMode: -1, GyrateAngle: 90, MirrorFlag: 2 };
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({ error_code: 1 }))
    .mockResolvedValueOnce(Response.json({ error_code: 1 }));
  const result = await runToolContract(pixooControlDevice, {
    screen: 'on',
    rotation: 90,
    mirror: false,
  });
  expect(result.structuredContent).toEqual({
    reachable: true,
    channel: 'custom',
    applied: ['mirror:false'],
    notice: expect.stringMatching(/screen:on failed.*rotation:90 failed/),
  });
  expect(resultText(result)).toMatch(/screen:on failed.*rotation:90 failed/);
});
