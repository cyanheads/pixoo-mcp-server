/**
 * @fileoverview Tests for the pixoo_compose_scene tool handler.
 * @module tests/tools/pixoo-compose-scene.tool.test
 */

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  createFetchMock,
  createMockContext,
  getContentBlocks,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import {
  type BitmapFont,
  Canvas,
  drawText,
  FONT_3x5,
  FONT_5x7,
  FONT_DIGITS_11x18,
  loadImage,
  measureText,
  type RGB,
  resolveColor,
  savePng,
} from '@cyanheads/pixoo-toolkit';
import sharp from 'sharp';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { pixooComposeScene } from '@/mcp-server/tools/definitions/pixoo-compose-scene.tool.js';
import { ICON_NAMES } from '@/renderer/icons.js';
import { compileEffect, EFFECT_NAMES } from '@/renderer/keyframes.js';
import { buildContactSheet, encodePreviewBlock } from '@/renderer/preview.js';
import { renderScene } from '@/renderer/scene-renderer.js';
import { PALETTE_NAMES, PALETTES } from '@/renderer/themes.js';
import { initPixooService } from '@/services/pixoo/pixoo-service.js';
import { hashOf, inkColors, inkPixels, inkRows, isInk } from '../helpers/canvas-ink.js';
import { resultReadBack } from '../helpers/commonmark.js';
import {
  errorOutputFiles,
  expectDeviceFailure,
  failDevicePush,
  imageKind,
  isolateTmpdir,
  listFiles,
  resultText,
  stubDeviceState,
} from '../helpers/device-failure.js';
import { expectForwardedRecovery } from '../helpers/expect-forwarded-recovery.js';
import {
  expectInvalidImage,
  type ImageSources,
  NOT_IMAGE_REASON,
  TRUNCATED_JPEG_REASON,
  UNREACHABLE_URL,
  withServedSources,
  writeImageSources,
} from '../helpers/image-sources.js';
import {
  expectInvalidColor,
  PROTOTYPE_COLOR_INPUTS,
  PROTOTYPE_NAME_CASES,
} from '../helpers/prototype-color-names.js';

type SceneInput = z.input<typeof pixooComposeScene.input>;

const fakeConfig = {} as Parameters<typeof initPixooService>[0];
const fakeStorage = {} as Parameters<typeof initPixooService>[1];

const fakeDeviceState = {
  reachable: true,
  channel: 'custom',
  brightness: 80,
  screenOn: true,
};

describe('pixooComposeScene', () => {
  beforeEach(() => {
    resetServerConfig();
    process.env['PIXOO_SIZE'] = '64';
    process.env['PIXOO_PUSH_MIN_INTERVAL_MS'] = '0';
    process.env['PIXOO_IP'] = '10.0.0.1';
    initPixooService(fakeConfig, fakeStorage);
  });

  afterEach(() => {
    delete process.env['PIXOO_IP'];
    delete process.env['PIXOO_SIZE'];
    delete process.env['PIXOO_PUSH_MIN_INTERVAL_MS'];
    resetServerConfig();
    vi.restoreAllMocks();
  });

  async function stubPush() {
    const { getPixooService } = await import('@/services/pixoo/pixoo-service.js');
    vi.spyOn(getPixooService(), 'pushFrame').mockResolvedValue(fakeDeviceState);
  }

  async function stubPushAnimation() {
    const { getPixooService } = await import('@/services/pixoo/pixoo-service.js');
    vi.spyOn(getPixooService(), 'pushAnimation').mockResolvedValue(fakeDeviceState);
  }

  it('static scene with push:true calls pushFrame and returns deviceState', async () => {
    await stubPush();
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    const input = pixooComposeScene.input.parse({
      background: '#000000',
      elements: [{ type: 'text', text: 'HI', x: 0, y: 0 }],
      frames: 1,
      push: true,
    });
    const result = await pixooComposeScene.handler(input, ctx);
    expect(result.pushed).toBe(true);
    expect(result.deviceState).toEqual(fakeDeviceState);
  });

  it('static scene with push:false — returns layout[] and frames:1', async () => {
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    const input = pixooComposeScene.input.parse({
      background: '#001020',
      elements: [{ type: 'text', text: 'HI', x: 0, y: 0 }],
      frames: 1,
      push: false,
    });
    const result = await pixooComposeScene.handler(input, ctx);

    expect(result.pushed).toBe(false);
    expect(result.frames).toBe(1);
    expect(Array.isArray(result.layout)).toBe(true);
    expect(result.layout.length).toBeGreaterThan(0);
    expect(result.deviceState).toBeUndefined();
    // The rendered scene rides content[], never structuredContent.
    expect(getContentBlocks(ctx)).toEqual([
      { type: 'image', data: expect.any(String), mimeType: 'image/png' },
    ]);
    expect(result).not.toHaveProperty('previewData');
  });

  it('centers the default arrow on its shaft in the PNG preview', async () => {
    const result = await runToolContract(pixooComposeScene, {
      push: false,
      background: '#000000',
      elements: [{ type: 'icon', name: 'arrow-up', x: 0, y: 0 }],
    });
    expect(result.structuredContent).toMatchObject({
      pushed: false,
      layout: [{ type: 'icon', box: { x: 0, y: 0, w: 12, h: 12 }, fits: true }],
    });
    expect(resultText(result)).toContain('icon @ (0,0) 12×12 fits:true');
    const preview = result.content.find((block) => block.type === 'image');
    expect(preview?.mimeType).toBe('image/png');
    const pixels = await sharp(Buffer.from(preview!.data, 'base64'))
      .resize(64, 64, { kernel: 'nearest' })
      .greyscale()
      .raw()
      .toBuffer();
    const rows = Array.from({ length: 5 }, (_, i) => {
      const start = (i + 1) * 64;
      return Array.from(pixels.subarray(start, start + 12), (p) => (p ? '#' : '.')).join('');
    });
    expect(rows).toEqual([
      '......#.....',
      '.....###....',
      '....#####...',
      '...#######..',
      '......#.....',
    ]);
  });

  it('layout entry has required fields (element, type, box, fits, action)', async () => {
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    const input = pixooComposeScene.input.parse({
      background: '#000000',
      elements: [{ type: 'rect', x: 0, y: 0, w: 10, h: 5, color: '#ff0000' }],
      frames: 1,
      push: false,
    });
    const result = await pixooComposeScene.handler(input, ctx);
    const entry = result.layout[0]!;

    expect(entry).toHaveProperty('element');
    expect(entry).toHaveProperty('type');
    expect(entry).toHaveProperty('box');
    expect(entry.box).toMatchObject({ x: expect.any(Number), y: expect.any(Number), w: 10, h: 5 });
    expect(entry).toHaveProperty('fits');
    expect(entry).toHaveProperty('action');
  });

  it('animation path (frames > 1) — returns frames count and image content block', async () => {
    await stubPushAnimation();
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    const input = pixooComposeScene.input.parse({
      background: { theme: 'midnight' },
      elements: [
        {
          type: 'text',
          text: 'LOOP',
          x: 0,
          y: 0,
          effect: { name: 'float', amplitude: 2 },
        },
      ],
      frames: 4,
      speed: 150,
      push: true,
    });
    const result = await pixooComposeScene.handler(input, ctx);

    expect(result.frames).toBe(4);
    expect(result.pushed).toBe(true);
    expect(result.deviceState).toEqual(fakeDeviceState);
  });

  it('a twinkling scene renders the same preview on every call', async () => {
    const compose = () =>
      runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [
          { type: 'rect', x: 8, y: 8, w: 16, h: 16, color: '#ffffff', effect: { name: 'twinkle' } },
        ],
        frames: 8,
        push: false,
      });
    const first = await compose();
    const second = await compose();
    expect(first.isError).toBeFalsy();
    expect(second.content).toEqual(first.content);
    expect(second.structuredContent).toEqual(first.structuredContent);
  });

  it('animation preview tiles every frame instead of showing the middle one', async () => {
    const client = stubDeviceState();
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    await pixooComposeScene.handler(
      pixooComposeScene.input.parse({
        background: '#000000',
        elements: [{ type: 'text', text: 'HI', effect: { name: 'float', amplitude: 3 } }],
        frames: 4,
        push: true,
      }),
      ctx,
    );
    const frames = client.pushAnimation.mock.calls[0]?.[0] as Canvas[];
    const [preview] = getContentBlocks(ctx) as Array<{ data: string }>;
    for (const frame of frames) expect(preview!.data).not.toBe(encodePreviewBlock(frame).data);
    expect(preview!.data).toBe((await buildContactSheet(frames)).data);
  });

  it('static preview is the single frame at 512px', async () => {
    const client = stubDeviceState();
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    await pixooComposeScene.handler(
      pixooComposeScene.input.parse({
        background: '#000000',
        elements: [{ type: 'text', text: 'HI' }],
        push: true,
      }),
      ctx,
    );
    const frame = client.push.mock.calls[0]?.[0] as Canvas;
    const [preview] = getContentBlocks(ctx) as Array<{ data: string }>;
    expect(preview!.data).toBe(encodePreviewBlock(frame).data);
  });

  it('no_device_configured error when push:true and no PIXOO_IP', async () => {
    resetServerConfig();
    delete process.env['PIXOO_IP'];
    initPixooService(fakeConfig, fakeStorage);

    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    const input = pixooComposeScene.input.parse({
      background: '#000000',
      elements: [{ type: 'text', text: 'HI', x: 0, y: 0 }],
      push: true,
    });
    await expect(pixooComposeScene.handler(input, ctx)).rejects.toMatchObject({
      data: { reason: 'no_device_configured' },
    });
  });

  it('gradient background resolves without throw', async () => {
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    const input = pixooComposeScene.input.parse({
      background: { gradient: { type: 'v', from: '#001020', to: '#000000' } },
      elements: [],
      push: false,
    });
    await expect(pixooComposeScene.handler(input, ctx)).resolves.toMatchObject({ frames: 1 });
  });

  it('format() returns text block containing Pushed and Layout', () => {
    const output = {
      pushed: false,
      frames: 1,
      layout: [
        {
          element: 0 as const,
          type: 'rect',
          box: { x: 0, y: 0, w: 10, h: 5 },
          fits: true,
          action: 'none' as const,
        },
      ],
    };
    const blocks = pixooComposeScene.format!(output);
    expect(blocks.length).toBeGreaterThan(0);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('Pushed');
    expect(text).toContain('Frames');
    expect(text).toContain('Layout');
  });

  it('the effect amplitude description names every effect amplitude changes', () => {
    const readsAmplitude = EFFECT_NAMES.filter(
      (name) =>
        JSON.stringify(compileEffect(name, { amplitude: 0.1 }, 12)) !==
        JSON.stringify(compileEffect(name, { amplitude: 1 }, 12)),
    );
    const descriptions = new Set<string>();
    const collect = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      const { properties } = node as { properties?: { amplitude?: { description?: string } } };
      if (properties?.amplitude?.description) descriptions.add(properties.amplitude.description);
      for (const child of Object.values(node)) collect(child);
    };
    collect(z.toJSONSchema(pixooComposeScene.input));

    expect(descriptions.size).toBe(1);
    const [description] = descriptions;
    expect(readsAmplitude.filter((name) => !description?.includes(name))).toEqual([]);
    expect(description).not.toMatch(/fade/);
  });

  it('invalid_color: data.reason === "invalid_color" and message names a color', async () => {
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    const input = pixooComposeScene.input.parse({
      background: '#000000',
      elements: [{ type: 'text', text: 'Hi', color: 'notacolor' }],
      frames: 1,
      push: false,
    });
    await expect(Promise.resolve(pixooComposeScene.handler(input, ctx))).rejects.toMatchObject({
      data: { reason: 'invalid_color' },
      message: expect.stringMatching(/white|black|red|green|blue/),
    });
  });

  it.each([
    ['relative', 'relative/scene.png'],
    ['traversal', '/tmp/../etc/scene.png'],
  ])('invalid_output_path: a %s output path is rejected', async (_label, output) => {
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    const input = pixooComposeScene.input.parse({
      background: '#000000',
      elements: [{ type: 'rect', x: 0, y: 0, w: 4, h: 4, color: '#ffffff' }],
      frames: 1,
      push: false,
      output,
    });
    await expect(Promise.resolve(pixooComposeScene.handler(input, ctx))).rejects.toMatchObject({
      data: { reason: 'invalid_output_path' },
    });
  });

  it('unknown_icon: data.reason === "unknown_icon"', async () => {
    const ctx = createMockContext({ errors: pixooComposeScene.errors });
    const input = pixooComposeScene.input.parse({
      background: '#000000',
      elements: [{ type: 'icon', name: 'nonexistent_icon_xyz' }],
      frames: 1,
      push: false,
    });
    await expect(Promise.resolve(pixooComposeScene.handler(input, ctx))).rejects.toMatchObject({
      data: { reason: 'unknown_icon' },
    });
  });

  describe('a caller value holding the words "Unknown color" keeps its own reason', () => {
    /** An absolute path named `Unknown color.png` in a fresh directory, written when `contents` is given. */
    async function phrasePath(contents?: string): Promise<string> {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'pixoo-compose-phrase-'));
      onTestFinished(() => rm(dir, { recursive: true, force: true }));
      const file = path.join(dir, 'Unknown color.png');
      if (contents !== undefined) await writeFile(file, contents);
      return file;
    }

    it.each([
      ['a missing file', undefined, 'asset_not_found', JsonRpcErrorCode.NotFound],
      [
        'a non-image file',
        'this is not an image\n',
        'invalid_image',
        JsonRpcErrorCode.InvalidParams,
      ],
    ] as const)(
      '%s as an image source at that path fails with the renderer’s error and message',
      async (_label, contents, reason, code) => {
        const source = await phrasePath(contents);
        const elements: SceneInput['elements'] = [{ type: 'image', source }];
        const thrown: unknown = await renderScene(
          '#000000',
          elements as Parameters<typeof renderScene>[1],
          1,
          createMockContext(),
          64,
        ).catch((err: unknown) => err);
        expect(thrown).toBeInstanceOf(Error);
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          elements,
          push: false,
        });
        expect(result.structuredContent).toMatchObject({
          error: { code, message: (thrown as Error).message, data: { reason } },
        });
        expectForwardedRecovery(result, pixooComposeScene.errors, reason);
      },
    );

    it('an icon by that name fails as unknown_icon, listing icons rather than colors', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [{ type: 'icon', name: 'Unknown color' }],
        push: false,
      });
      expectForwardedRecovery(result, pixooComposeScene.errors, 'unknown_icon');
      const { message } = (result.structuredContent as { error: { message: string } }).error;
      expect(message).toContain('Unknown icon "Unknown color".');
      expect(message).toContain(' Valid icons: ');
      expect(message).not.toContain('Valid named colors');
    });
  });

  describe('device failures on push reach both surfaces through the contract', () => {
    const staticScene: SceneInput = {
      background: '#000000',
      elements: [{ type: 'text', text: 'HI' }],
      push: true,
    };
    const animatedScene: SceneInput = {
      ...staticScene,
      elements: [{ type: 'text', text: 'HI', effect: { name: 'float' } }],
      frames: 3,
    };

    it.each([
      ['static', staticScene],
      ['animated', animatedScene],
    ])('device_unreachable carries retryable: true (%s scene)', async (_label, scene) => {
      failDevicePush({ ok: false, kind: 'network', message: 'connect EHOSTUNREACH' });
      const result = await runToolContract(pixooComposeScene, scene);
      expectDeviceFailure(result, pixooComposeScene.errors, 'device_unreachable', true);
    });

    it.each([
      [503, true],
      [404, false],
    ])('device_http_error (HTTP %i) is declared, retryable: %s', async (status, retryable) => {
      failDevicePush({ ok: false, kind: 'http', status, message: `HTTP ${status}` });
      const result = await runToolContract(pixooComposeScene, animatedScene);
      expectDeviceFailure(result, pixooComposeScene.errors, 'device_http_error', retryable);
    });

    it('device_rejected carries no retryable key', async () => {
      failDevicePush({ ok: false, kind: 'device', deviceCode: 1, message: 'error_code 1' });
      const result = await runToolContract(pixooComposeScene, staticScene);
      expectDeviceFailure(result, pixooComposeScene.errors, 'device_rejected', undefined);
    });

    it('device_invalid_response carries retryable: false', async () => {
      failDevicePush({ ok: false, kind: 'response', message: 'Reply is not JSON — a Pixoo?' });
      const result = await runToolContract(pixooComposeScene, animatedScene);
      expectDeviceFailure(result, pixooComposeScene.errors, 'device_invalid_response', false);
    });
  });

  describe('asset_not_found for a missing local asset', () => {
    it.each<[string, SceneInput['elements'][number]]>([
      ['image', { type: 'image', source: '/nonexistent-pixoo-image.png' }],
      ['sprite', { type: 'sprite', path: '/nonexistent-pixoo-sprite.png', cols: 4, rows: 4 }],
    ])('a missing %s path fails as NotFound on both surfaces', async (_kind, element) => {
      const result = await runToolContract(pixooComposeScene, {
        push: false,
        background: '#000000',
        elements: [element],
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.NotFound, data: { reason: 'asset_not_found' } },
      });
      expectForwardedRecovery(result, pixooComposeScene.errors, 'asset_not_found');
      const text = result.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('\n');
      expect(text).toContain('/nonexistent-pixoo-');
      expect(text).toContain('Recovery: ');
      expect(text.trimEnd().slice(-'(reason asset_not_found)'.length)).toBe(
        '(reason asset_not_found)',
      );
    });

    it('fails before anything is pushed', async () => {
      const { getPixooService } = await import('@/services/pixoo/pixoo-service.js');
      const pushFrame = vi.spyOn(getPixooService(), 'pushFrame');
      const result = await runToolContract(pixooComposeScene, {
        push: true,
        background: '#000000',
        elements: [{ type: 'image', source: '/nonexistent-pixoo-image.png' }],
      });
      expect(result.isError).toBe(true);
      expect(pushFrame).not.toHaveBeenCalled();
    });
  });

  describe('https image elements load from memory, never the temp dir', () => {
    let sources: ImageSources;
    let tmp: Awaited<ReturnType<typeof isolateTmpdir>> | undefined;

    beforeAll(async () => {
      sources = await writeImageSources();
    });

    afterEach(() => {
      tmp?.restore();
      tmp = undefined;
    });

    const scene = (source: string): SceneInput => ({
      background: '#000000',
      elements: [{ type: 'image', source }],
      push: false,
    });

    /** SHA-256 of the preview PNG a push: false scene of one image element returns. */
    async function preview(source: string): Promise<string> {
      const ctx = createMockContext({ errors: pixooComposeScene.errors });
      await pixooComposeScene.handler(pixooComposeScene.input.parse(scene(source)), ctx);
      const [block] = getContentBlocks(ctx);
      const png = Buffer.from((block as { data: string }).data, 'base64');
      return createHash('sha256').update(png).digest('hex');
    }

    it('renders an https source while TMPDIR points at a missing directory', async () => {
      tmp = await isolateTmpdir();
      process.env['TMPDIR'] = path.join(tmp.dir, 'missing');
      const result = await withServedSources(sources, () =>
        runToolContract(pixooComposeScene, scene(sources.png.url)),
      );
      expect(result.isError).toBeFalsy();
      expect(result.content.filter((block) => block.type === 'image')).toHaveLength(1);
    });

    it.each(['png', 'jpeg', 'svg'] as const)(
      'an https %s renders byte-identical to the same local file',
      async (kind) => {
        const local = await preview(sources[kind].file);
        const remote = await withServedSources(sources, () => preview(sources[kind].url));
        expect(remote).toBe(local);
      },
    );

    it('writes nothing to the temp dir, whether the download decodes or not', async () => {
      tmp = await isolateTmpdir();
      const { url } = sources.truncatedJpeg;
      const [decoded, undecodable] = await withServedSources(
        sources,
        async () =>
          [
            await runToolContract(pixooComposeScene, scene(sources.png.url)),
            await runToolContract(pixooComposeScene, scene(url)),
          ] as const,
      );
      expect(decoded.isError).toBeFalsy();
      expect(undecodable.isError).toBe(true);
      // Past the URL itself, the failure names no path.
      const { message } = (undecodable.structuredContent as { error: { message: string } }).error;
      expect(message.split(url).join('')).not.toContain('/');
      expect(await listFiles(tmp.dir)).toEqual([]);
    });
  });

  describe('an image or sprite source that exists but does not decode fails as invalid_image', () => {
    let sources: ImageSources;

    beforeAll(async () => {
      sources = await writeImageSources();
    });

    const render = (elements: SceneInput['elements'], push = false) =>
      withServedSources(sources, () =>
        runToolContract(pixooComposeScene, { background: '#000000', elements, push }),
      );

    it.each([
      ['a local non-image', 'notImage', 'file', NOT_IMAGE_REASON],
      ['a local truncated JPEG', 'truncatedJpeg', 'file', TRUNCATED_JPEG_REASON],
      ['an https non-image body', 'notImage', 'url', NOT_IMAGE_REASON],
      ['an https truncated JPEG', 'truncatedJpeg', 'url', TRUNCATED_JPEG_REASON],
    ] as const)(
      '%s as an image source, naming only the source',
      async (_label, name, via, decoderReason) => {
        const source = sources[name][via];
        const result = await render([{ type: 'image', source }]);
        expectInvalidImage(result, pixooComposeScene.errors, source, decoderReason);
        expect(result.structuredContent).toMatchObject({ error: { data: { source } } });
      },
    );

    it.each([
      ['a local non-image', 'notImage', NOT_IMAGE_REASON],
      ['a local truncated JPEG', 'truncatedJpeg', TRUNCATED_JPEG_REASON],
    ] as const)(
      '%s as a sprite path, naming only the path',
      async (_label, name, decoderReason) => {
        const spritePath = sources[name].file;
        const result = await render([{ type: 'sprite', path: spritePath, cols: 4, rows: 4 }]);
        expectInvalidImage(result, pixooComposeScene.errors, spritePath, decoderReason);
        expect(result.structuredContent).toMatchObject({ error: { data: { path: spritePath } } });
      },
    );

    it('one undecodable sprite among valid images and sprites fails the scene before any push', async () => {
      const client = stubDeviceState();
      const result = await render(
        [
          { type: 'image', source: sources.png.file },
          { type: 'image', source: sources.svg.url },
          { type: 'sprite', path: sources.jpeg.file, cols: 4, rows: 4 },
          { type: 'sprite', path: sources.truncatedJpeg.file, cols: 2, rows: 2 },
        ],
        true,
      );
      expectInvalidImage(
        result,
        pixooComposeScene.errors,
        sources.truncatedJpeg.file,
        TRUNCATED_JPEG_REASON,
      );
      expect(client.push).not.toHaveBeenCalled();
    });

    it.each<[string, SceneInput['elements'][number]]>([
      ['an unreachable https image URL', { type: 'image', source: UNREACHABLE_URL }],
      ['a non-https image URL', { type: 'image', source: 'http://images.test/sources/art.png' }],
      [
        'a sprite path given as a URL',
        { type: 'sprite', path: 'https://images.test/sources/art.png', cols: 4, rows: 4 },
      ],
    ])('%s still fails as asset_not_found, with the declared recovery', async (_label, element) => {
      const result = await render([element]);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.NotFound, data: { reason: 'asset_not_found' } },
      });
      expectForwardedRecovery(result, pixooComposeScene.errors, 'asset_not_found');
    });

    it('an image URL over the 10 MiB download cap fails as asset_not_found, with the declared recovery', async () => {
      const url = 'https://images.test/sources/huge.png';
      const http = createFetchMock([
        {
          match: url,
          respond: () =>
            new Response(new Uint8Array(sources.png.bytes), {
              headers: { 'content-length': String(11 * 1024 * 1024) },
            }),
        },
      ]);
      http.install();
      try {
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          elements: [{ type: 'image', source: url }],
          push: false,
        });
        expectForwardedRecovery(result, pixooComposeScene.errors, 'asset_not_found');
        expect(result.structuredContent).toMatchObject({
          error: {
            code: JsonRpcErrorCode.NotFound,
            message: 'Image response too large (11534336 bytes; limit: 10485760).',
            data: { url, contentLength: 11534336 },
          },
        });
      } finally {
        http.restore();
      }
    });

    it('a sprite path given as a URL says sprites take an absolute local path', async () => {
      const url = 'https://example.com/art.png';
      const result = await render([{ type: 'sprite', path: url, cols: 2, rows: 1 }]);
      const message = `Sprite path "${url}" is a URL. Sprites take an absolute local path.`;
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.NotFound,
          message,
          data: { reason: 'asset_not_found', path: url },
        },
      });
      expect(resultText(result)).toContain(message);
      expectForwardedRecovery(result, pixooComposeScene.errors, 'asset_not_found');
      expect(
        pixooComposeScene.errors?.find((entry) => entry.reason === 'asset_not_found')?.recovery,
      ).toContain('Sprites take an absolute local path');
    });
  });

  describe('an image source or sprite path that is neither absolute nor a URL fails input validation', () => {
    const IMAGE_SOURCE_ERROR =
      'Must be an absolute local path or an https URL, not a relative path, a ~ path, or a file:// URL.';
    const SPRITE_PATH_ERROR =
      'Must be an absolute local path, not a relative path, a ~ path, or a file:// URL.';
    const HTTPS_IMAGE = 'https://images.test/relative-suite/art.png';

    let sources: ImageSources;
    /** A working directory holding the image at every relative spelling below. */
    let cwd: string;
    let previousCwd: string;

    beforeAll(async () => {
      sources = await writeImageSources();
      cwd = await mkdtemp(path.join(os.tmpdir(), 'pixoo-compose-relative-'));
      for (const rel of [
        'art.png',
        '~/art.png',
        'file:/tmp/art.png',
        'assets/clawd.png',
        'x/art.png',
      ]) {
        await mkdir(path.dirname(path.join(cwd, rel)), { recursive: true });
        await writeFile(path.join(cwd, rel), sources.png.bytes);
      }
    });

    afterAll(async () => {
      await rm(cwd, { recursive: true, force: true });
    });

    beforeEach(() => {
      previousCwd = process.cwd();
      process.chdir(cwd);
    });

    afterEach(() => {
      process.chdir(previousCwd);
    });

    const RELATIVE = ['art.png', './art.png', '~/art.png', 'file:///tmp/art.png', ''];

    it.each<[string, SceneInput['elements'][number], string]>([
      ...RELATIVE.map(
        (source) =>
          [`image source ${JSON.stringify(source)}`, { type: 'image', source }, 'source'] as [
            string,
            SceneInput['elements'][number],
            string,
          ],
      ),
      ...[...RELATIVE, 'assets/clawd.png'].map(
        (spritePath) =>
          [
            `sprite path ${JSON.stringify(spritePath)}`,
            { type: 'sprite', path: spritePath, cols: 2, rows: 2 },
            'path',
          ] as [string, SceneInput['elements'][number], string],
      ),
    ])(
      '%s at elements.2 fails -32602 naming the field; no other asset is fetched or read',
      async (_label, element, field) => {
        const client = stubDeviceState();
        const handler = vi.spyOn(pixooComposeScene, 'handler');
        const http = createFetchMock([
          { match: HTTPS_IMAGE, respond: () => new Response(new Uint8Array(sources.png.bytes)) },
        ]);
        http.install();
        try {
          const result = await runToolContract(pixooComposeScene, {
            background: '#000000',
            elements: [
              { type: 'image', source: HTTPS_IMAGE },
              { type: 'sprite', path: sources.png.file, cols: 2, rows: 2 },
              element,
            ],
            push: true,
          });

          const named = `elements.2.${field}: ${field === 'source' ? IMAGE_SOURCE_ERROR : SPRITE_PATH_ERROR}`;
          expect(result.isError).toBe(true);
          expect(result.structuredContent).toMatchObject({
            error: {
              code: JsonRpcErrorCode.InvalidParams,
              data: { reason: 'invalid_arguments', recovery: { hint: named } },
            },
          });
          expect(JsonRpcErrorCode.InvalidParams).toBe(-32602);
          expect(resultReadBack(result)).toContain(named);
          expect(result.content.some((block) => block.type === 'image')).toBe(false);
          expect(handler).not.toHaveBeenCalled();
          expect(http.calls).toHaveLength(0);
          expect(client.push).not.toHaveBeenCalled();
        } finally {
          http.restore();
        }
      },
    );

    it('absolute image sources and sprite paths render, non-normalized ones included', async () => {
      const normalized = path.join(cwd, 'x', 'art.png');
      const traversing = `${cwd}/x/../x/art.png`;
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [
          { type: 'image', source: normalized, w: 8, h: 8 },
          { type: 'image', source: traversing, x: 8, w: 8, h: 8 },
          { type: 'sprite', path: normalized, cols: 2, rows: 2, x: 0, y: 20 },
          { type: 'sprite', path: traversing, cols: 2, rows: 2, x: 8, y: 20 },
        ],
        push: false,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        layout: [{ type: 'image' }, { type: 'image' }, { type: 'sprite' }, { type: 'sprite' }],
      });
      expect(result.content.filter((block) => block.type === 'image')).toHaveLength(1);
    });

    it('an http image source passes validation and still fails as asset_not_found', async () => {
      const source = 'http://images.test/art.png';
      const message = `Only https URLs are supported. Received: "${source}".`;
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [{ type: 'image', source }],
        push: false,
      });
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.NotFound,
          message,
          data: { reason: 'asset_not_found', url: source },
        },
      });
      expect(resultText(result)).toContain(message);
      expectForwardedRecovery(result, pixooComposeScene.errors, 'asset_not_found');
    });

    it.each(['https://images.test/sheet.png', 'http://images.test/sheet.png'])(
      'a sprite path given as the URL %s passes validation and still fails as asset_not_found',
      async (url) => {
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          elements: [{ type: 'sprite', path: url, cols: 2, rows: 1 }],
          push: false,
        });
        const message = `Sprite path "${url}" is a URL. Sprites take an absolute local path.`;
        expect(result.structuredContent).toMatchObject({
          error: {
            code: JsonRpcErrorCode.NotFound,
            message,
            data: { reason: 'asset_not_found', path: url },
          },
        });
        expect(resultText(result)).toContain(message);
      },
    );
  });

  describe('image elements fit PIXOO_SIZE', () => {
    it.each([16, 32])('size %i: the pushed frame holds the whole image', async (size) => {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'pixoo-compose-size-'));
      onTestFinished(() => rm(dir, { recursive: true, force: true }));
      const source = path.join(dir, 'quadrants.png');
      const art = new Canvas(64);
      art.fillRect(0, 0, 64, 32, [255, 0, 0]);
      art.fillRect(32, 32, 32, 32, [255, 255, 0]); // bottom-right quadrant
      await savePng(art, source);

      resetServerConfig();
      process.env['PIXOO_SIZE'] = String(size);
      const client = stubDeviceState();
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [{ type: 'image', source }],
        push: true,
      });

      expect(result.isError).toBeFalsy();
      const frame = client.push.mock.calls[0]?.[0] as Canvas;
      expect(frame.width).toBe(size);
      expect(frame.getPixelRgba(size * 0.75, size * 0.75)).toEqual([255, 255, 0, 255]);
      expect(frame.getPixelRgba(size * 0.25, size * 0.75)).toEqual([0, 0, 0, 255]);
      const { layout } = result.structuredContent as {
        layout: Array<{ type: string; box: { w: number; h: number } }>;
      };
      expect(layout[0]).toMatchObject({ type: 'image', box: { w: size, h: size } });
      expect(resultText(result)).toContain(`image @ (0,0) ${size}×${size}`);
    });
  });

  describe('image and icon w/h stay within 1–256, sprite scale within 1–64', () => {
    let dir: string;
    let source: string;

    // Every case only reads the fixture, so one directory serves the whole block.
    beforeAll(async () => {
      dir = await mkdtemp(path.join(os.tmpdir(), 'pixoo-compose-bounds-'));
      source = path.join(dir, 'fixture.png');
      await savePng(new Canvas(64).clear([0, 128, 255]), source);
    });

    afterAll(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    const element = (type: 'image' | 'icon', dims: { w?: number; h?: number }) =>
      (type === 'image'
        ? { type, source, ...dims }
        : { type, name: 'heart', ...dims }) as SceneInput['elements'][number];

    it.each<['image' | 'icon', 'w' | 'h', number]>([
      ['image', 'w', 0],
      ['image', 'w', -4],
      ['image', 'h', 0],
      ['image', 'h', -4],
      ['icon', 'w', 0],
      ['icon', 'w', -4],
      ['icon', 'h', 0],
      ['icon', 'h', -4],
      ['image', 'w', 257],
      ['image', 'h', 257],
      ['image', 'w', 4000],
      ['icon', 'w', 257],
      ['icon', 'h', 257],
      ['icon', 'h', 40000],
    ])('%s %s: %i fails input validation as InvalidParams', async (type, field, value) => {
      const client = stubDeviceState();
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [element(type, { [field]: value })],
        push: true,
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(result)).toContain(`elements.0.${field}`);
      expect(client.push).not.toHaveBeenCalled();
    });

    it.each<['image' | 'icon', number]>([
      ['image', 1],
      ['icon', 1],
      ['image', 256],
      ['icon', 256],
    ])('%s at %i×%i renders', async (type, size) => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [element(type, { w: size, h: size })],
        push: false,
      });
      expect(result.isError).toBeFalsy();
      const { layout } = result.structuredContent as {
        layout: Array<{ type: string; box: { w: number; h: number } }>;
      };
      expect(layout[0]).toMatchObject({ type, box: { w: size, h: size } });
      expect(resultText(result)).toContain(`${type} @ (`);
      expect(resultText(result)).toContain(`${size}×${size}`);
    });

    const sprite = (scale: number): SceneInput['elements'][number] => ({
      type: 'sprite',
      path: source,
      cols: 2,
      rows: 2,
      x: 0,
      y: 0,
      scale,
    });

    it.each([1, 2, 64])('sprite at scale %i renders at cols × scale', async (scale) => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [sprite(scale)],
        push: false,
      });
      expect(result.isError).toBeFalsy();
      const { layout } = result.structuredContent as {
        layout: Array<{ type: string; box: { w: number; h: number } }>;
      };
      expect(layout[0]).toMatchObject({ type: 'sprite', box: { w: 2 * scale, h: 2 * scale } });
      expect(resultText(result)).toContain(`sprite @ (0,0) ${2 * scale}×${2 * scale}`);
    });

    it.each([65, 1000])(
      'sprite scale %i fails input validation as InvalidParams',
      async (scale) => {
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          elements: [sprite(scale)],
          push: false,
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
        });
        expect(resultText(result)).toContain('elements.0.scale');
      },
    );

    const grid = (cols: number, rows: number): SceneInput['elements'][number] => ({
      type: 'sprite',
      path: source,
      cols,
      rows,
      x: 0,
      y: 0,
    });

    it.each<[number, number]>([
      [1, 1],
      [64, 1],
      [1, 64],
      [64, 64],
    ])('sprite grid %i × %i renders', async (cols, rows) => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [grid(cols, rows)],
        push: false,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        layout: [{ type: 'sprite', box: { w: cols, h: rows } }],
      });
      expect(resultText(result)).toContain(`sprite @ (0,0) ${cols}×${rows}`);
    });

    it.each<['cols' | 'rows', number]>([
      ['cols', 65],
      ['rows', 65],
      ['cols', 1024],
      ['rows', 2048],
    ])(
      'sprite %s %i fails input validation as InvalidParams, naming the field',
      async (field, value) => {
        const client = stubDeviceState();
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          elements: [{ ...grid(4, 4), [field]: value } as SceneInput['elements'][number]],
          push: true,
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
        });
        expect(resultText(result)).toContain(`elements.0.${field}`);
        expect(client.push).not.toHaveBeenCalled();
      },
    );

    it.each<[string, 'image' | 'icon', number, boolean]>([
      ['an image 256×256 at the origin', 'image', 256, false],
      ['an icon 256×256 at the origin', 'icon', 256, false],
      ['an image filling the panel', 'image', 64, true],
    ])('%s: layout reports whether it fits, on both surfaces', async (_label, type, size, fits) => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [
          { ...element(type, { w: size, h: size }), x: 0, y: 0 } as SceneInput['elements'][number],
        ],
        push: false,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ layout: [{ fits }] });
      expect(resultText(result)).toContain(`fits:${fits}`);
    });
  });

  describe('Object.prototype names are not icons', () => {
    it.each(Object.getOwnPropertyNames(Object.prototype))(
      'icon name "%s" fails as unknown_icon with its recovery',
      async (name) => {
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          elements: [{ type: 'icon', name }],
          push: false,
        });
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams },
        });
        expectForwardedRecovery(result, pixooComposeScene.errors, 'unknown_icon');
        expect(resultReadBack(result)).toContain(`Unknown icon "${name}"`);
      },
    );

    it('every registered icon still renders, in one scene', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: ICON_NAMES.map((name, i) => ({
          type: 'icon' as const,
          name,
          x: (i % 5) * 13,
          y: Math.floor(i / 5) * 13,
        })),
        push: false,
      });
      expect(result.isError).toBeFalsy();
      const { layout } = result.structuredContent as { layout: Array<{ type: string }> };
      expect(layout.map((entry) => entry.type)).toEqual(ICON_NAMES.map(() => 'icon'));
    });
  });

  describe('image element finish', () => {
    const BACKGROUND: RGB = [16, 16, 16];
    const PALETTE = ['#000000', '#ffffff', '#ff8800'];
    const PALETTE_RGB = ['0,0,0', '255,255,255', '255,136,0'];
    /** A 32×32 image in the top-left corner, then a rect over the bottom-right. */
    const scene = (finish?: Record<string, unknown>): SceneInput => ({
      background: '#101010',
      elements: [
        {
          type: 'image',
          source: photo,
          x: 0,
          y: 0,
          w: 32,
          h: 32,
          fit: 'fill',
          ...(finish && { finish }),
        } as SceneInput['elements'][number],
        { type: 'rect', x: 40, y: 40, w: 16, h: 16, color: '#00aaff' },
      ],
    });

    let photo: string;

    beforeAll(async () => {
      photo = (await writeImageSources()).png.file;
    });

    beforeEach(() => {
      // TEST-NET-1 address: never routable. The device client is a fake regardless.
      process.env['PIXOO_IP'] = '192.0.2.1';
      resetServerConfig();
      initPixooService(fakeConfig, fakeStorage);
    });

    /** Render `input` and push it to a fake device; return the result and the pushed frame. */
    async function pushScene(input: SceneInput) {
      const client = stubDeviceState();
      const result = await runToolContract(pixooComposeScene, { ...input, push: true });
      return { result, client, frame: client.push.mock.calls[0]?.[0] as Canvas | undefined };
    }

    /** Distinct `r,g,b` of the pixels in the image's 32×32 box. */
    function imageColors(frame: Canvas): Set<string> {
      const colors = new Set<string>();
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 32; x++) colors.add(frame.getPixelRgba(x, y).slice(0, 3).join(','));
      }
      return colors;
    }

    it('without finish, the image renders as the loaded image blitted over the background', async () => {
      const { result, frame } = await pushScene(scene());
      expect(result.isError).toBeFalsy();
      const expected = new Canvas(64).clear(BACKGROUND);
      expected.blit(
        await loadImage(photo, { size: 64, x: 0, y: 0, width: 32, height: 32, fit: 'fill' }),
        0,
        0,
      );
      expected.fillRect(40, 40, 16, 16, [0, 170, 255]);
      expect(hashOf(frame!)).toBe(hashOf(expected));
      const preview = result.content.find((block) => block.type === 'image') as { data: string };
      expect(preview.data).toBe(encodePreviewBlock(expected).data);
    });

    it.each(['none', 'bayer4', 'floyd-steinberg'] as const)(
      'finish: { palette } under dither %s draws only palette colors where the image is opaque; other elements are unaffected',
      async (dither) => {
        const plain = await pushScene(scene());
        const { result, frame } = await pushScene(scene({ palette: PALETTE, dither }));
        expect(result.isError).toBeFalsy();

        const colors = imageColors(frame!);
        expect([...colors].every((rgb) => PALETTE_RGB.includes(rgb))).toBe(true);
        expect(colors.size).toBeGreaterThan(1);
        for (let y = 0; y < 64; y++) {
          for (let x = 0; x < 64; x++) {
            if (x < 32 && y < 32) continue;
            expect(frame!.getPixelRgba(x, y)).toEqual(plain.frame!.getPixelRgba(x, y));
          }
        }
      },
    );

    it('finish: { colors: 4 } leaves at most 4 colors in the image', async () => {
      const plain = await pushScene(scene());
      expect(imageColors(plain.frame!).size).toBeGreaterThan(4);
      const { result, frame } = await pushScene(scene({ colors: 4 }));
      expect(result.isError).toBeFalsy();
      expect(imageColors(frame!).size).toBeLessThanOrEqual(4);
    });

    it.each(['#zzzzzz', 'not-a-color'])(
      'a palette entry %j fails as invalid_color',
      async (entry) => {
        const { result, client } = await pushScene(scene({ palette: ['#000000', entry] }));
        expectInvalidColor(result, pixooComposeScene.errors, entry);
        expect(client.push).not.toHaveBeenCalled();
      },
    );

    it.each<[string, Record<string, unknown>, string]>([
      ['both colors and palette', { colors: 8, palette: PALETTE }, 'elements.0.finish: '],
      ['neither colors nor palette', {}, 'elements.0.finish: '],
      ['colors 1', { colors: 1 }, 'elements.0.finish.colors: Too small'],
      ['colors 257', { colors: 257 }, 'elements.0.finish.colors: Too big'],
      ['an empty palette', { palette: [] }, 'elements.0.finish.palette: Too small'],
      [
        'a 257-entry palette',
        { palette: Array(257).fill('#000000') },
        'elements.0.finish: colors: Invalid input: expected number, received undefined; Unrecognized key: "palette" or palette: Too big',
      ],
    ])('%s fails input validation (-32602) naming finish', async (_label, finish, named) => {
      const { result, client } = await pushScene(scene(finish));
      expect(result.structuredContent).toMatchObject({
        error: { code: -32602, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(result)).toContain(named);
      expect(client.push).not.toHaveBeenCalled();
    });
  });

  describe('rendered pixels, read from the frames the fake device receives', () => {
    const BLACK: RGB = [0, 0, 0];

    beforeEach(() => {
      // TEST-NET-1 address: never routable. The device client is a fake regardless.
      process.env['PIXOO_IP'] = '192.0.2.1';
      resetServerConfig();
      initPixooService(fakeConfig, fakeStorage);
    });

    /** Render `input` through the tool; return the result and every frame pushed. */
    async function renderFrames(input: Omit<SceneInput, 'push'>) {
      const client = stubDeviceState();
      const result = await runToolContract(pixooComposeScene, { ...input, push: true });
      const animation = client.pushAnimation.mock.calls[0]?.[0] as Canvas[] | undefined;
      const frames = animation ?? client.push.mock.calls.map((call) => call[0] as Canvas);
      return { result, frames };
    }

    it.each(['snow', 'arrow-up', 'arrow-down'])(
      'icon "%s" reaches the pushed frame with its stroke-drawn parts',
      async (name) => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          elements: [{ type: 'icon', name, x: 0, y: 0, w: 16, h: 16 }],
        });
        expect(result.isError).toBeFalsy();
        const frame = frames[0]!;
        // A stroke through the icon's center: snow's spoke, the arrow's shaft.
        expect(isInk(frame, 8, 8, BLACK)).toBe(true);
        expect(inkPixels(frame, BLACK).length).toBeGreaterThan(20);
      },
    );

    describe('icon palette', () => {
      const heart = { type: 'icon', name: 'heart', x: 0, y: 0, w: 16, h: 16 } as const;

      it.each(PALETTE_NAMES)(
        'palette %s: the top ink row takes `from`, the bottom ink row `to`',
        async (palette) => {
          const { result, frames } = await renderFrames({
            background: '#000000',
            elements: [{ ...heart, palette }],
          });
          expect(result.isError).toBeFalsy();
          const frame = frames[0]!;
          const rows = inkRows(frame, BLACK);
          expect(rows.length).toBeGreaterThan(2);
          expect(inkColors(frame, rows[0], BLACK)).toEqual([resolveColor(PALETTES[palette].from)]);
          expect(inkColors(frame, rows.at(-1), BLACK)).toEqual([
            resolveColor(PALETTES[palette].to),
          ]);
          expect(result.structuredContent).toMatchObject({
            layout: [{ type: 'icon', box: { x: 0, y: 0, w: 16, h: 16 } }],
          });
          expect(resultText(result)).toContain('icon @ (0,0) 16×16');
        },
      );

      it('an icon with a palette differs from the same icon without one', async () => {
        const plain = await renderFrames({ background: '#000000', elements: [heart] });
        const ramped = await renderFrames({
          background: '#000000',
          elements: [{ ...heart, palette: 'ember' }],
        });
        expect(hashOf(ramped.frames[0]!)).not.toBe(hashOf(plain.frames[0]!));
        expect(inkRows(ramped.frames[0]!, BLACK)).toEqual(inkRows(plain.frames[0]!, BLACK));
      });

      it('palette takes precedence over color', async () => {
        const both = await renderFrames({
          background: '#000000',
          elements: [{ ...heart, palette: 'ice', color: '#ff0000' }],
        });
        const paletteOnly = await renderFrames({
          background: '#000000',
          elements: [{ ...heart, palette: 'ice' }],
        });
        expect(hashOf(both.frames[0]!)).toBe(hashOf(paletteOnly.frames[0]!));
      });

      it('a palette does not excuse an invalid color: it still fails as invalid_color', async () => {
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          elements: [{ ...heart, palette: 'ice', color: 'notacolor' }],
          push: false,
        });
        expectForwardedRecovery(result, pixooComposeScene.errors, 'invalid_color');
      });
    });

    describe('keyframed colors interpolate between keyframes', () => {
      const redToBlue = {
        color: [
          [0, 'red'],
          [2, 'blue'],
        ] as Array<[number, string]>,
      };
      const expected: RGB[][] = [[[255, 0, 0]], [[128, 0, 128]], [[0, 0, 255]]];

      it('a pixels element animated red → blue renders red, purple, then blue', async () => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          frames: 3,
          elements: [
            { type: 'pixels', data: [{ x: 5, y: 5, color: 'white' }], animate: redToBlue },
          ],
        });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({ frames: 3 });
        expect(resultText(result)).toContain('**Frames:** 3');
        expect(frames.map((frame) => frame.getPixelRgba(5, 5))).toEqual([
          [255, 0, 0, 255],
          [128, 0, 128, 255],
          [0, 0, 255, 255],
        ]);
      });

      it.each<
        [
          string,
          Extract<
            SceneInput['elements'][number],
            { type: 'text' | 'icon' | 'rect' | 'circle' | 'line' | 'sparkline' }
          >,
        ]
      >([
        ['text', { type: 'text', text: 'HI', x: 2, y: 2 }],
        ['icon', { type: 'icon', name: 'stop', x: 2, y: 2 }],
        ['rect', { type: 'rect', x: 2, y: 2, w: 8, h: 8 }],
        ['circle', { type: 'circle', cx: 8, cy: 8, radius: 4 }],
        ['line', { type: 'line', x0: 0, y0: 5, x1: 20, y1: 5 }],
        ['sparkline', { type: 'sparkline', x: 2, y: 2, w: 20, h: 8, data: [1, 3, 2, 5] }],
      ])('a %s element animated red → blue renders every frame in its color', async (_type, el) => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          frames: 3,
          elements: [{ ...el, animate: redToBlue }],
        });
        expect(result.isError).toBeFalsy();
        expect(frames.map((frame) => inkColors(frame, undefined, BLACK))).toEqual(expected);
      });

      it.each([1, 2])(
        'a keyframe color past the last of %i frames that is not a color fails as invalid_color',
        async (frames) => {
          const result = await runToolContract(pixooComposeScene, {
            background: '#000000',
            frames,
            push: false,
            elements: [
              {
                type: 'pixels',
                data: [{ x: 5, y: 5, color: 'white' }],
                animate: {
                  color: [
                    [0, 'red'],
                    [5, 'notacolor'],
                  ],
                },
              },
            ],
          });
          expect(result.structuredContent).toMatchObject({
            error: { code: JsonRpcErrorCode.InvalidParams },
          });
          expectForwardedRecovery(result, pixooComposeScene.errors, 'invalid_color');
          expect(resultText(result)).toContain('"notacolor"');
        },
      );

      it('an invalid keyframe color fails as invalid_color with its recovery', async () => {
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          frames: 3,
          push: false,
          elements: [
            {
              type: 'pixels',
              data: [{ x: 5, y: 5, color: 'white' }],
              animate: {
                color: [
                  [0, 'red'],
                  [2, 'notacolor'],
                ],
              },
            },
          ],
        });
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams },
        });
        expectForwardedRecovery(result, pixooComposeScene.errors, 'invalid_color');
      });
    });

    describe('numeric-string keyframes on opacity, dx, and dy read as the same numbers', () => {
      const square = { type: 'rect', x: 0, y: 0, w: 2, h: 2, color: '#ffffff' } as const;

      it.each<[string, Array<[number, number | string]>, number, number[]]>([
        [
          'numbers',
          [
            [0, 0],
            [4, 100],
          ],
          5,
          [0, 64, 128, 191, 255],
        ],
        [
          'hex-looking strings',
          [
            [0, '000'],
            [4, '100'],
          ],
          5,
          [0, 64, 128, 191, 255],
        ],
        [
          'numeric strings',
          [
            [0, '10'],
            [2, '90'],
          ],
          3,
          [26, 128, 230],
        ],
      ])('opacity keyframes as %s ramp frame by frame', async (_label, opacity, frames, reds) => {
        const { result, frames: pushed } = await renderFrames({
          background: '#000000',
          frames,
          elements: [{ ...square, animate: { opacity } }],
        });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({ frames });
        expect(resultText(result)).toContain(`**Frames:** ${frames}`);
        expect(pushed.map((frame) => frame.getPixelRgba(0, 0)[0])).toEqual(reds);
      });

      it.each(['dx', 'dy'] as const)(
        '%s keyframes as numeric strings move the element exactly as numbers do',
        async (prop) => {
          const render = (track: Array<[number, number | string]>) =>
            renderFrames({
              background: '#000000',
              frames: 5,
              elements: [{ ...square, x: 20, y: 20, animate: { [prop]: track } }],
            });
          const numbers = await render([
            [0, -8],
            [4, 8],
          ]);
          const strings = await render([
            [0, '-8'],
            [4, '8'],
          ]);
          expect(strings.result.isError).toBeFalsy();
          expect(new Set(numbers.frames.map(hashOf)).size).toBe(5);
          expect(strings.frames.map(hashOf)).toEqual(numbers.frames.map(hashOf));
        },
      );
    });

    describe('a visible track shows and hides the element on boolean keyframes', () => {
      const square = { type: 'rect', x: 0, y: 0, w: 2, h: 2, color: '#ffffff' } as const;

      it.each<[string, Array<[number, boolean]>, number[]]>([
        [
          'true → false',
          [
            [0, true],
            [4, false],
          ],
          [255, 255, 0, 0, 0],
        ],
        [
          'false → true → false',
          [
            [0, false],
            [2, true],
            [4, false],
          ],
          [0, 255, 255, 0, 0],
        ],
      ])('%s switches at the midpoint between keyframes', async (_label, visible, reds) => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          frames: 5,
          elements: [{ ...square, animate: { visible } }],
        });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({ frames: 5 });
        expect(resultText(result)).toContain('**Frames:** 5');
        expect(frames.map((frame) => frame.getPixelRgba(0, 0)[0])).toEqual(reds);
      });
    });

    describe('line sparkline', () => {
      it('inks exactly its w × h box', async () => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          elements: [{ type: 'sparkline', x: 0, y: 0, w: 20, h: 8, data: [1, 2] }],
        });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({
          layout: [{ type: 'sparkline', box: { x: 0, y: 0, w: 20, h: 8 }, fits: true }],
        });
        expect(resultText(result)).toContain('sparkline @ (0,0) 20×8 fits:true');
        const frame = frames[0]!;
        expect(isInk(frame, 19, 0, BLACK)).toBe(true);
        expect(isInk(frame, 0, 7, BLACK)).toBe(true);
        expect(isInk(frame, 20, 0, BLACK)).toBe(false);
        expect(isInk(frame, 0, 8, BLACK)).toBe(false);
      });

      it('flush to the bottom-right corner, fits and draws its first and last points', async () => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          elements: [{ type: 'sparkline', x: 44, y: 56, w: 20, h: 8, data: [1, 5, 2, 9] }],
        });
        expect(result.structuredContent).toMatchObject({
          layout: [{ type: 'sparkline', box: { x: 44, y: 56, w: 20, h: 8 }, fits: true }],
        });
        expect(resultText(result)).toContain('sparkline @ (44,56) 20×8 fits:true');
        // The lowest value sits on the bottom row, the highest in the top-right corner.
        expect(isInk(frames[0]!, 44, 63, BLACK)).toBe(true);
        expect(isInk(frames[0]!, 63, 56, BLACK)).toBe(true);
      });
    });

    it('the music icon reaches the pushed frame with its beam joining both stems', async () => {
      const { result, frames } = await renderFrames({
        background: '#000000',
        elements: [{ type: 'icon', name: 'music', w: 16, h: 16 }],
      });
      expect(result.structuredContent).toMatchObject({
        layout: [{ type: 'icon', box: { x: 0, y: 0, w: 16, h: 16 }, fits: true }],
      });
      expect(resultText(result)).toContain('icon @ (0,0) 16×16 fits:true');
      // Row 3 from the left stem's outer column (2) to the right stem's outer column (11).
      const beam = Array.from({ length: 10 }, (_, i) => 2 + i);
      expect(beam.filter((x) => !isInk(frames[0]!, x, 3, BLACK))).toEqual([]);
    });

    describe('blend, stroke width, and anti-aliasing', () => {
      const under = { type: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#640000' } as const;

      it.each<['normal' | 'add' | 'screen' | 'multiply', number]>([
        ['normal', 200],
        ['add', 255],
        ['screen', 222],
        ['multiply', 78],
      ])('a #c80000 rect blended %s over #640000 pushes [%i, 0, 0]', async (blend, red) => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          elements: [under, { type: 'rect', x: 4, y: 4, w: 8, h: 8, color: '#c80000', blend }],
        });
        expect(result.isError).toBeFalsy();
        expect(frames[0]!.getPixelRgba(6, 6)).toEqual([red, 0, 0, 255]);
        expect(frames[0]!.getPixelRgba(1, 1)).toEqual([100, 0, 0, 255]);
      });

      it('a line at strokeWidth 3 lights three rows and reports its box on both surfaces', async () => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          elements: [{ type: 'line', x0: 2, y0: 10, x1: 20, y1: 10, strokeWidth: 3 }],
        });
        expect(inkRows(frames[0]!, BLACK)).toEqual([9, 10, 11]);
        expect(result.structuredContent).toMatchObject({
          layout: [{ type: 'line', box: { x: 2, y: 9, w: 19, h: 3 }, fits: true }],
        });
        expect(resultText(result)).toContain('line @ (2,9) 19×3 fits:true');
      });

      it('a wide line on the bottom row does not fit, on both surfaces', async () => {
        const { result } = await renderFrames({
          background: '#000000',
          elements: [{ type: 'line', x0: 2, y0: 63, x1: 20, y1: 63, strokeWidth: 3 }],
        });
        expect(result.structuredContent).toMatchObject({
          layout: [{ type: 'line', box: { x: 2, y: 62, w: 19, h: 3 }, fits: false }],
        });
        expect(resultText(result)).toContain('line @ (2,62) 19×3 fits:false');
      });

      it('an outline circle at strokeWidth 3 reports the box of its ring', async () => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          elements: [{ type: 'circle', cx: 32, cy: 32, radius: 10, fill: false, strokeWidth: 3 }],
        });
        expect(isInk(frames[0]!, 21, 32, BLACK)).toBe(true);
        expect(isInk(frames[0]!, 43, 32, BLACK)).toBe(true);
        expect(isInk(frames[0]!, 24, 32, BLACK)).toBe(false);
        expect(result.structuredContent).toMatchObject({
          layout: [{ type: 'circle', box: { x: 21, y: 21, w: 23, h: 23 }, fits: true }],
        });
        expect(resultText(result)).toContain('circle @ (21,21) 23×23 fits:true');
      });

      it('a rect border at strokeWidth 2 grows inward and keeps the rect box', async () => {
        const { result, frames } = await renderFrames({
          background: '#000000',
          elements: [
            { type: 'rect', x: 10, y: 10, w: 10, h: 6, borderColor: '#ffffff', strokeWidth: 2 },
          ],
        });
        expect(inkPixels(frames[0]!, BLACK)).toHaveLength(48);
        expect(isInk(frames[0]!, 12, 12, BLACK)).toBe(false);
        expect(resultText(result)).toContain('rect @ (10,10) 10×6 fits:true');
      });

      it('an anti-aliased line shades its edge pixels, at their coverage × opacity', async () => {
        const line = {
          type: 'line',
          x0: 0,
          y0: 0,
          x1: 20,
          y1: 20,
          color: '#ffffff',
          antialias: true,
        } as const;
        const full = await renderFrames({ background: '#000000', elements: [line] });
        const half = await renderFrames({
          background: '#000000',
          elements: [{ ...line, opacity: 50 }],
        });
        expect(full.frames[0]!.getPixelRgba(10, 9)).toEqual([53, 53, 53, 255]);
        expect(half.frames[0]!.getPixelRgba(10, 9)).toEqual([27, 27, 27, 255]);
      });

      it('strokeWidth, antialias, and blend at their defaults render as though omitted', async () => {
        const plain: SceneInput['elements'] = [
          { type: 'line', x0: 2, y0: 3, x1: 40, y1: 20 },
          { type: 'circle', cx: 30, cy: 40, radius: 8, fill: false },
          { type: 'rect', x: 44, y: 4, w: 12, h: 10, color: '#224488', borderColor: '#ffffff' },
          { type: 'text', text: 'OK', x: 2, y: 50 },
        ];
        const defaults: SceneInput['elements'] = [
          { ...plain[0]!, strokeWidth: 1, antialias: false, blend: 'normal' },
          { ...plain[1]!, strokeWidth: 1, antialias: false, blend: 'normal' },
          { ...plain[2]!, strokeWidth: 1, blend: 'normal' },
          { ...plain[3]!, blend: 'normal' },
        ] as SceneInput['elements'];
        const a = await renderFrames({ background: '#000000', elements: plain });
        const b = await renderFrames({ background: '#000000', elements: defaults });
        expect(b.result.isError).toBeFalsy();
        expect(hashOf(b.frames[0]!)).toBe(hashOf(a.frames[0]!));
        expect(b.result.structuredContent).toEqual(a.result.structuredContent);
      });
    });
  });

  describe('blend and stroke fields are validated where they draw', () => {
    /** Run one element through the tool; its input is deliberately untyped. */
    function composeOne(element: unknown) {
      const client = stubDeviceState();
      const result = runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [element as SceneInput['elements'][number]],
        push: true,
      });
      return { client, result };
    }

    it.each<[string, Record<string, unknown>, string]>([
      [
        'strokeWidth on a circle that fills by default',
        { type: 'circle', cx: 10, cy: 10, radius: 4, strokeWidth: 2 },
        'strokeWidth',
      ],
      [
        'strokeWidth on a filled circle',
        { type: 'circle', cx: 10, cy: 10, radius: 4, fill: true, strokeWidth: 1 },
        'strokeWidth',
      ],
      [
        'antialias on a filled circle',
        { type: 'circle', cx: 10, cy: 10, radius: 4, antialias: true },
        'antialias',
      ],
      [
        'antialias: false on a filled circle',
        { type: 'circle', cx: 10, cy: 10, radius: 4, fill: true, antialias: false },
        'antialias',
      ],
      [
        'strokeWidth on a rect without borderColor',
        { type: 'rect', x: 0, y: 0, w: 8, h: 8, color: '#ffffff', strokeWidth: 2 },
        'strokeWidth',
      ],
      [
        'strokeWidth 0 on a line',
        { type: 'line', x0: 0, y0: 0, x1: 8, y1: 8, strokeWidth: 0 },
        'strokeWidth',
      ],
      [
        'a fractional strokeWidth on a line',
        { type: 'line', x0: 0, y0: 0, x1: 8, y1: 8, strokeWidth: 1.5 },
        'strokeWidth',
      ],
      [
        'an unknown blend mode',
        { type: 'rect', x: 0, y: 0, w: 8, h: 8, color: '#ffffff', blend: 'overlay' },
        'blend',
      ],
    ])('%s fails -32602 naming the field, before any push', async (_label, element, field) => {
      const { client, result } = composeOne(element);
      const failed = await result;
      expect(failed.isError).toBe(true);
      expect(failed.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(failed)).toContain(`elements.0.${field}`);
      expect(JSON.stringify(failed.structuredContent)).toContain(field);
      expect(client.push).not.toHaveBeenCalled();
    });

    it.each(['normal', 'add', 'screen', 'multiply'] as const)(
      'blend %s is accepted on every element type',
      (blend) => {
        const elements = [
          { type: 'text', text: 'A' },
          { type: 'icon', name: 'heart' },
          { type: 'rect', x: 0, y: 0, w: 2, h: 2 },
          { type: 'circle', cx: 4, cy: 4, radius: 2 },
          { type: 'line', x0: 0, y0: 0, x1: 4, y1: 4 },
          { type: 'progress', x: 0, y: 0, w: 8, h: 2, value: 1, max: 2 },
          { type: 'sparkline', x: 0, y: 0, w: 8, h: 4, data: [1, 2] },
          { type: 'bitmap', x: 0, y: 0, rows: ['1'], palette: ['#000', '#fff'] },
          { type: 'pixels', data: [] },
          { type: 'image', source: '/tmp/a.png' },
          { type: 'sprite', path: '/tmp/a.png', cols: 1, rows: 1 },
        ].map((el) => ({ ...el, blend }));
        const parsed = pixooComposeScene.input.parse({ background: '#000000', elements });
        expect(parsed.elements.map((el) => el.blend)).toEqual(elements.map(() => blend));
      },
    );
  });

  describe('element refinements keep their messages', () => {
    it.each<[string, Record<string, unknown>, string]>([
      [
        'strokeWidth on a rect without borderColor',
        { type: 'rect', x: 0, y: 0, w: 8, h: 8, color: '#ffffff', strokeWidth: 2 },
        'elements.0.strokeWidth: strokeWidth sets the thickness of the borderColor border; set borderColor, or drop strokeWidth.',
      ],
      [
        'strokeWidth on a filled circle',
        { type: 'circle', cx: 10, cy: 10, radius: 4, strokeWidth: 2 },
        'elements.0.strokeWidth: strokeWidth applies to an outline circle only; set fill: false, or drop strokeWidth.',
      ],
      [
        'antialias on a filled circle',
        { type: 'circle', cx: 10, cy: 10, radius: 4, antialias: true },
        'elements.0.antialias: antialias applies to an outline circle only; set fill: false, or drop antialias.',
      ],
      [
        'a letter in the numerals font',
        { type: 'text', text: '72°F', font: 'numerals' },
        'elements.0.text: Characters not in the numerals font: "F". It draws 0–9, space, and : . - + / % ° ? only. Put units and labels in a separate text element in the standard or compact font.',
      ],
    ])('%s fails with its own message', async (_label, element, message) => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [element as SceneInput['elements'][number]],
        push: false,
      });
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(result)).toContain(message);
      expect(resultText(result)).not.toContain('Unknown key');
    });
  });

  describe('every input object is closed: an unknown key fails by its full path', () => {
    const rect = { type: 'rect', x: 0, y: 0, w: 8, h: 8, color: '#ffffff' } as const;
    const gradient = { type: 'v', from: '#ff0000', to: '#0000ff' } as const;

    /** Compose `input` with a push requested against a fake client; input is deliberately untyped. */
    async function compose(input: Record<string, unknown>) {
      const client = stubDeviceState();
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        push: true,
        ...input,
      } as SceneInput);
      return { client, result };
    }

    /** Assert a -32602 `invalid_arguments` failure carrying every `expected` string, with nothing rendered or pushed. */
    function expectRejected(
      { client, result }: Awaited<ReturnType<typeof compose>>,
      expected: string[],
    ) {
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
      });
      for (const text of expected) {
        expect(resultText(result)).toContain(text);
        expect(JSON.stringify(result.structuredContent)).toContain(text);
      }
      expect(result.content.some((block) => block.type === 'image')).toBe(false);
      expect(client.push).not.toHaveBeenCalled();
      expect(client.pushAnimation).not.toHaveBeenCalled();
    }

    it('a misspelled rect color names the key and lists what the element accepts', async () => {
      const outcome = await compose({
        elements: [{ type: 'rect', x: 0, y: 0, w: 8, h: 8, colour: '#ff0000' }],
      });
      expectRejected(outcome, [
        'Unknown key elements.0.colour. elements.0 accepts: type, x, y, w, h, color, gradient, borderColor, strokeWidth, visible, opacity, blend, dx, dy, effect, animate.',
      ]);
      const { hint } = (
        outcome.result.structuredContent as { error: { data: { recovery: { hint: string } } } }
      ).error.data.recovery;
      expect(hint.startsWith('Unknown key elements.0.colour. elements.0 accepts:')).toBe(true);
    });

    it('a misspelled line strokeWidth names elements.0.strokewidth', async () => {
      expectRejected(
        await compose({
          elements: [
            { type: 'line', x0: 0, y0: 10, x1: 63, y1: 10, color: 'white', strokewidth: 5 },
          ],
        }),
        ['Unknown key elements.0.strokewidth. elements.0 accepts: type, x0, y0, x1, y1, color,'],
      );
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      [
        'strokeWidth on text',
        { type: 'text', text: 'HI', strokeWidth: 2 },
        ['Unknown key elements.0.strokeWidth.', 'elements.0 accepts: type, text, x, y,'],
      ],
      ['antialias on a rect', { ...rect, antialias: true }, ['Unknown key elements.0.antialias.']],
      [
        'a misspelled style key',
        { type: 'text', text: 'HI', style: { colour: '#ff0000' } },
        [
          'Unknown key elements.0.style.colour. elements.0.style accepts: palette, shadow, outline, scale, color.',
        ],
      ],
      [
        'an extra key in a custom style palette',
        { type: 'text', text: 'HI', style: { palette: { from: 'red', to: 'blue', mid: 'white' } } },
        ['Unknown key elements.0.style.palette.mid.', 'accepts: from, to.'],
      ],
      [
        'a misspelled effect key',
        { ...rect, effect: { name: 'float', amplitud: 3 } },
        [
          'Unknown key elements.0.effect.amplitud. elements.0.effect accepts: name, amplitude, period, phase.',
        ],
      ],
      [
        'a misspelled animate track',
        { ...rect, animate: { opactiy: [[0, 50]] } },
        [
          'Unknown key elements.0.animate.opactiy. elements.0.animate accepts: dx, dy, opacity, visible, color.',
        ],
      ],
      [
        'an animate track for y, which animate does not drive',
        {
          ...rect,
          animate: {
            y: [
              [0, 30],
              [5, 24],
            ],
          },
        },
        ['Unknown key elements.0.animate.y.'],
      ],
      [
        'an extra key in a rect gradient',
        { ...rect, gradient: { ...gradient, mid: '#00ff00' } },
        ['Unknown key elements.0.gradient.mid. elements.0.gradient accepts: type, from, to.'],
      ],
      [
        'a misspelled color on a pixels point',
        {
          type: 'pixels',
          data: [
            { x: 0, y: 0, color: '#ffffff' },
            { x: 1, y: 1, colour: 'red' },
          ],
        },
        [
          'Provide elements.0.data.1.color.',
          'Unknown key elements.0.data.1.colour. elements.0.data.1 accepts: x, y, color.',
        ],
      ],
      [
        'radious without radius on a circle',
        { type: 'circle', cx: 10, cy: 10, radious: 4 },
        ['Provide elements.0.radius.', 'Unknown key elements.0.radious.'],
      ],
    ])(
      '%s fails -32602 naming the key; nothing renders or pushes',
      async (_label, element, expected) => {
        expectRejected(await compose({ elements: [element] }), expected);
      },
    );

    it('names a pixels point key past the first point, on a later element', async () => {
      expectRejected(
        await compose({
          elements: [
            rect,
            { type: 'pixels', data: [{ x: 0, y: 0, color: 'red', colour: 'blue' }] },
          ],
        }),
        ['Unknown key elements.1.data.0.colour.'],
      );
    });

    it.each<[string, Record<string, unknown>]>([
      ['bitmap', { type: 'bitmap', x: 0, y: 0, rows: ['1'], palette: ['#000', '#fff'] }],
      ['progress', { type: 'progress', x: 0, y: 0, w: 8, h: 2, value: 1, max: 2 }],
      ['image', { type: 'image', source: '/tmp/a.png' }],
      ['sprite', { type: 'sprite', path: '/tmp/a.png', cols: 1, rows: 1 }],
    ])(
      'an animate color track fails on a %s, which has no color to drive',
      async (_type, element) => {
        expectRejected(
          await compose({
            frames: 2,
            elements: [
              {
                ...element,
                animate: {
                  color: [
                    [0, 'red'],
                    [1, 'blue'],
                  ],
                },
              },
            ],
          }),
          [
            'Unknown key elements.0.animate.color. elements.0.animate accepts: dx, dy, opacity, visible.',
          ],
        );
      },
    );

    it('an animate color track still drives a rect', async () => {
      const { client, result } = await compose({
        frames: 2,
        elements: [
          {
            ...rect,
            animate: {
              color: [
                [0, '#ff0000'],
                [1, '#0000ff'],
              ],
            },
          },
        ],
      });
      expect(result.isError).toBeFalsy();
      const frames = client.pushAnimation.mock.calls[0]?.[0] as Canvas[];
      expect(frames.map((frame) => inkColors(frame, 0, [0, 0, 0]))).toEqual([
        [[255, 0, 0]],
        [[0, 0, 255]],
      ]);
    });

    it('a misspelled background key names background.gradeint and what background accepts', async () => {
      expectRejected(await compose({ background: { gradeint: gradient }, elements: [] }), [
        'Unknown key background.gradeint. background accepts: gradient, theme.',
      ]);
    });

    it('an extra key inside the background gradient names its full path', async () => {
      expectRejected(
        await compose({ background: { gradient: { ...gradient, mid: '#00ff00' } }, elements: [] }),
        ['Unknown key background.gradient.mid.'],
      );
    });

    it('a background holding both gradient and theme fails instead of rendering the gradient', async () => {
      expectRejected(await compose({ background: { gradient, theme: 'midnight' }, elements: [] }), [
        'background: Set exactly one of gradient or theme.',
      ]);
    });

    it('an empty background object fails with the same exactly-one rule', async () => {
      expectRejected(await compose({ background: {}, elements: [] }), [
        'background: Set exactly one of gradient or theme.',
      ]);
    });

    it.each<[string, SceneInput['background'], RGB]>([
      ['a theme alone', { theme: 'ice' }, resolveColor('#001030')],
      [
        'a gradient alone',
        { gradient: { type: 'h', from: '#ff0000', to: '#ff0000' } },
        [255, 0, 0],
      ],
    ])('%s still renders as the background', async (_label, background, corner) => {
      const { client, result } = await compose({ background, elements: [] });
      expect(result.isError).toBeFalsy();
      const frame = client.push.mock.calls[0]?.[0] as Canvas;
      expect(frame.getPixelRgba(0, 0).slice(0, 3)).toEqual(corner);
    });
  });

  describe('an element takes effect or animate, not both', () => {
    const TYPES = [
      'text',
      'icon',
      'rect',
      'circle',
      'line',
      'progress',
      'sparkline',
      'bitmap',
      'pixels',
      'image',
      'sprite',
    ] as const;
    const EFFECT = { name: 'float', amplitude: 3 } as const;
    const ANIMATE = {
      dx: [
        [0, 0],
        [3, 6],
      ],
      opacity: [
        [0, 100],
        [3, 40],
      ],
    };
    let dir: string;
    let png: string;

    beforeAll(async () => {
      dir = await mkdtemp(path.join(os.tmpdir(), 'pixoo-effect-animate-'));
      png = path.join(dir, 'sheet.png');
      const sheet = new Canvas(16);
      sheet.clear(resolveColor('#ff8800'));
      await savePng(sheet, png);
    });

    afterAll(() => rm(dir, { recursive: true, force: true }));

    /** One element of `type`, placed so every frame of a 4-frame animation stays on the canvas. */
    function elementOf(type: (typeof TYPES)[number]): Record<string, unknown> {
      switch (type) {
        case 'text':
          return { type, text: 'HI', x: 8, y: 8, color: '#ffffff' };
        case 'icon':
          return { type, name: 'heart', x: 8, y: 8 };
        case 'rect':
          return { type, x: 8, y: 8, w: 8, h: 8, color: '#ff0000' };
        case 'circle':
          return { type, cx: 20, cy: 20, radius: 6, color: '#00ff00' };
        case 'line':
          return { type, x0: 8, y0: 10, x1: 30, y1: 20, color: '#0000ff' };
        case 'progress':
          return { type, x: 8, y: 8, w: 30, h: 4, value: 5, max: 10 };
        case 'sparkline':
          return { type, x: 8, y: 8, w: 30, h: 10, data: [1, 5, 2, 8] };
        case 'bitmap':
          return { type, x: 8, y: 8, rows: ['0110', '1001'], palette: ['#ff0000', '#00ff00'] };
        case 'pixels':
          return {
            type,
            data: [
              { x: 8, y: 8, color: '#ffffff' },
              { x: 10, y: 12, color: 'red' },
            ],
          };
        case 'image':
          return { type, source: png, x: 8, y: 8, w: 16, h: 16 };
        case 'sprite':
          return { type, path: png, cols: 2, rows: 2, x: 8, y: 8 };
      }
    }

    it.each([0, 1])(
      'a rect holding both, at element %i, fails -32602 at its effect; nothing renders or pushes',
      async (index) => {
        const client = stubDeviceState();
        const both = {
          type: 'rect',
          x: 0,
          y: 0,
          w: 8,
          h: 8,
          color: '#ff0000',
          effect: { name: 'pulse' },
          animate: {
            dx: [
              [0, 0],
              [7, 10],
            ],
          },
        };
        const plain = { type: 'text', text: 'ok', y: 40 };
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          frames: 8,
          elements: (index === 0 ? [both, plain] : [plain, both]) as SceneInput['elements'],
          push: true,
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
        });
        expect(resultText(result)).toContain(`elements.${index}.effect`);
        expect(resultText(result)).toContain('either effect or animate');
        expect(JSON.stringify(result.structuredContent)).toContain(`elements.${index}.effect`);
        expect(JSON.stringify(result.structuredContent)).toContain('either effect or animate');
        expect(result.content.some((block) => block.type === 'image')).toBe(false);
        expect(client.push).not.toHaveBeenCalled();
        expect(client.pushAnimation).not.toHaveBeenCalled();
      },
    );

    it.each(TYPES)('a %s holding both fails at elements.0.effect', async (type) => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        frames: 4,
        elements: [
          { ...elementOf(type), effect: EFFECT, animate: ANIMATE },
        ] as SceneInput['elements'],
        push: false,
      });
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(result)).toContain('elements.0.effect');
      expect(resultText(result)).toContain('either effect or animate');
    });

    describe.each([
      ['effect', { effect: EFFECT }],
      ['animate', { animate: ANIMATE }],
    ] as const)('%s alone', (_label, motion) => {
      it.each(TYPES)('animates a %s exactly as the scene renderer draws it', async (type) => {
        const element = { ...elementOf(type), ...motion };
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          frames: 4,
          elements: [element] as SceneInput['elements'],
          push: false,
        });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({ pushed: false, frames: 4 });

        const { frames } = await renderScene(
          '#000000',
          [element] as Parameters<typeof renderScene>[1],
          4,
          createMockContext(),
          64,
        );
        // The motion is real: the first and last frames differ.
        expect(hashOf(frames[3]!)).not.toBe(hashOf(frames[0]!));
        const preview = result.content.find((block) => block.type === 'image');
        expect(preview).toMatchObject({ data: (await buildContactSheet(frames)).data });
      });
    });
  });

  describe('an empty animate track', () => {
    const rect = { type: 'rect', x: 0, y: 0, w: 4, h: 4, color: '#ffffff' } as const;

    it.each(['opacity', 'dx', 'dy', 'visible', 'color'])(
      'an empty %s track fails input validation as invalid_arguments, naming the field',
      async (prop) => {
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          elements: [{ ...rect, animate: { [prop]: [] } }],
          push: false,
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
        });
        expect(JSON.stringify(result.structuredContent)).toContain(`elements.0.animate.${prop}`);
        expect(resultText(result)).toContain(`elements.0.animate.${prop}`);
        expect(resultText(result)).toContain('(reason invalid_arguments)');
      },
    );

    it('names the empty track even beside valid tracks, on a later element', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        frames: 3,
        elements: [
          { ...rect, animate: { opacity: [[0, 50]] } },
          {
            ...rect,
            x: 10,
            animate: {
              dx: [
                [0, 0],
                [2, 4],
              ],
              color: [],
            },
          },
        ],
        push: false,
      });
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(result)).toContain('elements.1.animate.color');
      expect(resultText(result)).not.toContain('invalid_color');
      expect(resultText(result)).not.toContain('elements.0');
      expect(resultText(result)).not.toContain('animate.dx');
    });

    it('a one-keyframe track is still accepted and holds its value', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [{ ...rect, animate: { opacity: [[0, 50]] } }],
        push: false,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ frames: 1 });
    });
  });

  describe('animate track values by property', () => {
    const rect = { type: 'rect', x: 0, y: 0, w: 8, h: 8, color: '#ffffff' } as const;

    /** Run one element through the tool without a push; its input is deliberately untyped. */
    function composeOne(element: unknown, frames = 1) {
      return runToolContract(pixooComposeScene, {
        background: '#000000',
        frames,
        elements: [element as SceneInput['elements'][number]],
        push: false,
      });
    }

    it('a boolean color keyframe fails as invalid_color, as any other non-color value does', async () => {
      const result = await composeOne({ ...rect, animate: { color: [[0, true]] } });
      expectForwardedRecovery(result, pixooComposeScene.errors, 'invalid_color');
      expect(resultText(result)).toContain('"true"');
    });

    it('a track under a key no element animates fails naming it, with no preview', async () => {
      const extra = await composeOne({ ...rect, animate: { scale: [[0, 'anything']] } });
      expectInvalidArguments(extra, 'elements.0.animate.scale');
      expect(resultText(extra)).toContain('Unknown key elements.0.animate.scale.');
      expect(extra.content.some((block) => block.type === 'image')).toBe(false);
    });

    /** Assert `result` is a -32602 `invalid_arguments` failure naming `field` on both surfaces. */
    function expectInvalidArguments(result: Awaited<ReturnType<typeof composeOne>>, field: string) {
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
      });
      expect(JSON.stringify(result.structuredContent)).toContain(field);
      expect(resultText(result)).toContain(field);
      expect(resultText(result)).toContain('(reason invalid_arguments)');
    }

    // A string that isn't numeric fails the refinement; a boolean fails both union branches.
    const NOT_NUMERIC = 'Expected a number or a numeric string';
    const RECEIVED_BOOLEAN = 'expected number, received boolean';
    const NOT_BOOLEAN = 'expected boolean';

    it.each<[string, Record<string, unknown>, string, string]>([
      [
        'a word on opacity',
        { ...rect, w: 64, h: 64, opacity: 20, animate: { opacity: [[0, 'half']] } },
        'opacity',
        NOT_NUMERIC,
      ],
      ['a word on dx', { ...rect, animate: { dx: [[0, 'left']] } }, 'dx', NOT_NUMERIC],
      [
        'a word on dy, on text',
        { type: 'text', text: 'HI', animate: { dy: [[0, 'up']] } },
        'dy',
        NOT_NUMERIC,
      ],
      [
        'the string "off" on visible',
        { ...rect, animate: { visible: [[0, 'off']] } },
        'visible',
        NOT_BOOLEAN,
      ],
      [
        'numbers on visible',
        {
          ...rect,
          animate: {
            visible: [
              [0, 1],
              [2, 0],
            ],
          },
        },
        'visible',
        NOT_BOOLEAN,
      ],
      [
        'the string "1" on visible',
        { ...rect, animate: { visible: [[0, '1']] } },
        'visible',
        NOT_BOOLEAN,
      ],
      [
        'a boolean on opacity',
        { ...rect, animate: { opacity: [[0, true]] } },
        'opacity',
        RECEIVED_BOOLEAN,
      ],
      ['a boolean on dx', { ...rect, animate: { dx: [[0, false]] } }, 'dx', RECEIVED_BOOLEAN],
      ['an empty string on dy', { ...rect, animate: { dy: [[0, '']] } }, 'dy', NOT_NUMERIC],
      [
        'a blank string on opacity',
        { ...rect, animate: { opacity: [[0, '  ']] } },
        'opacity',
        NOT_NUMERIC,
      ],
      ['"Infinity" on dx', { ...rect, animate: { dx: [[0, 'Infinity']] } }, 'dx', NOT_NUMERIC],
      ['a color on dy', { ...rect, animate: { dy: [[0, '#ff0000']] } }, 'dy', NOT_NUMERIC],
    ])(
      '%s fails input validation as invalid_arguments, naming the field',
      async (_label, el, prop, message) => {
        const result = await composeOne(el, 3);
        expectInvalidArguments(result, `elements.0.animate.${prop}.0.1`);
        expect(resultText(result)).toContain(message);
      },
    );

    it('names the bad keyframe deep in a later element, beside valid tracks', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        frames: 5,
        push: false,
        elements: [
          { ...rect, animate: { opacity: [[0, '40']], visible: [[0, true]] } },
          {
            ...rect,
            x: 10,
            animate: {
              dx: [
                [0, 0],
                [2, '4'],
              ],
              dy: [
                [0, 0],
                [2, '-2'],
                [4, 'down'],
              ],
              color: [[0, 'red']],
            },
          },
        ],
      });
      expectInvalidArguments(result, 'elements.1.animate.dy.2.1');
      expect(resultText(result)).not.toContain('elements.0');
      expect(resultText(result)).not.toContain('animate.dx');
      expect(resultText(result)).not.toContain('animate.color');
    });

    it.each<['dx' | 'dy' | 'opacity', string, [string, string], [number, number]]>([
      ['opacity', 'plain', ['40', '80'], [40, 80]],
      ['opacity', 'zero-padded', ['040', '080'], [40, 80]],
      ['opacity', 'space-padded and exponent', [' 40 ', '8e1'], [40, 80]],
      ['opacity', 'decimal', ['40.5', '79.5'], [40.5, 79.5]],
      ['dx', 'signed', ['-8', '+8'], [-8, 8]],
      ['dy', 'space-padded and exponent', [' -4 ', '4e0'], [-4, 4]],
    ])(
      '%s keyframes as %s numeric strings are accepted and render as their numbers',
      async (prop, _label, [from, to], [n0, n1]) => {
        const scene = (a: string | number, b: string | number) =>
          composeOne(
            {
              ...rect,
              x: 20,
              y: 20,
              animate: {
                [prop]: [
                  [0, a],
                  [2, b],
                ],
              },
            },
            3,
          );
        const [strings, numbers] = await Promise.all([scene(from, to), scene(n0, n1)]);
        expect(strings.isError).toBeFalsy();
        expect(strings.structuredContent).toMatchObject({ frames: 3 });
        expect(resultText(strings)).toContain('**Frames:** 3');
        // Same layout, same text, same preview pixels.
        expect(strings.structuredContent).toEqual(numbers.structuredContent);
        expect(strings.content).toEqual(numbers.content);
      },
    );
  });

  describe('saved files: explicit output vs. PIXOO_OUTPUT_DIR', () => {
    let root: string;
    let outDir: string;
    let target: string;

    beforeEach(async () => {
      root = await mkdtemp(path.join(os.tmpdir(), 'pixoo-compose-output-'));
      outDir = path.join(root, 'auto');
      target = path.join(root, 'explicit.png');
    });

    afterEach(async () => {
      delete process.env['PIXOO_OUTPUT_DIR'];
      resetServerConfig();
      await rm(root, { recursive: true, force: true });
    });

    async function render(input: Partial<SceneInput>) {
      const ctx = createMockContext({ errors: pixooComposeScene.errors });
      return pixooComposeScene.handler(
        pixooComposeScene.input.parse({
          background: '#000000',
          elements: [{ type: 'text', text: 'HI' }],
          push: false,
          ...input,
        }),
        ctx,
      );
    }

    function useOutputDir() {
      process.env['PIXOO_OUTPUT_DIR'] = outDir;
      resetServerConfig();
    }

    it.each([
      ['static', 1],
      ['animated', 3],
    ])('an explicit output replaces the auto-save (%s scene)', async (_label, frames) => {
      useOutputDir();
      const result = await render({ output: target, frames });
      expect(result.outputFiles).toEqual([target]);
      expect(await listFiles(outDir)).toEqual([]);
      expect(await imageKind(target)).toBe('png');
    });

    it('with only PIXOO_OUTPUT_DIR, the auto-save runs', async () => {
      useOutputDir();
      const result = await render({});
      expect(result.outputFiles).toHaveLength(1);
      expect(result.outputFiles?.[0]?.startsWith(outDir)).toBe(true);
      expect(await listFiles(outDir)).toEqual(result.outputFiles);
    });

    it('with only an explicit output, just that file is written', async () => {
      const result = await render({ output: target });
      expect(result.outputFiles).toEqual([target]);
    });

    it('with neither, nothing is written', async () => {
      expect((await render({})).outputFiles).toBeUndefined();
    });

    it('a failed push names the explicit output rather than writing another copy', async () => {
      useOutputDir();
      failDevicePush({ ok: false, kind: 'network', message: 'connect EHOSTUNREACH' });
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [{ type: 'text', text: 'HI' }],
        push: true,
        output: target,
      });
      expectDeviceFailure(result, pixooComposeScene.errors, 'device_unreachable', true);
      expect(errorOutputFiles(result)).toEqual([target]);
      expect(await listFiles(outDir)).toEqual([]);
    });
  });

  describe('forwards the declared recovery on both surfaces', () => {
    it('invalid_output_path', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [],
        push: false,
        output: 'relative/scene.png',
      });
      expectForwardedRecovery(result, pixooComposeScene.errors, 'invalid_output_path');
    });

    it('invalid_color', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [{ type: 'text', text: 'Hi', color: 'notacolor' }],
        push: false,
      });
      expectForwardedRecovery(result, pixooComposeScene.errors, 'invalid_color');
    });

    it('unknown_icon', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [{ type: 'icon', name: 'nonexistent_icon_xyz' }],
        push: false,
      });
      expectForwardedRecovery(result, pixooComposeScene.errors, 'unknown_icon');
    });
  });

  describe('an Object.prototype name is not a color', () => {
    const square = { type: 'rect', x: 0, y: 0, w: 8, h: 8 } as const;
    const render = (scene: Partial<SceneInput>) =>
      runToolContract(pixooComposeScene, {
        background: '#ffffff',
        elements: [{ ...square, color: 'red' }],
        push: false,
        ...scene,
      });

    it.each(PROTOTYPE_COLOR_INPUTS)('element color %j fails as invalid_color', async (name) => {
      const result = await render({ elements: [{ ...square, color: name }] });
      expectInvalidColor(result, pixooComposeScene.errors, name);
    });

    it.each(PROTOTYPE_NAME_CASES)('background %j fails as invalid_color', async (name) => {
      expectInvalidColor(await render({ background: name }), pixooComposeScene.errors, name);
    });

    it.each(PROTOTYPE_NAME_CASES)('color keyframe %j fails as invalid_color', async (name) => {
      const result = await render({
        frames: 3,
        elements: [
          {
            ...square,
            animate: {
              color: [
                [0, 'red'],
                [2, name],
              ],
            },
          },
        ],
      });
      expectInvalidColor(result, pixooComposeScene.errors, name);
    });

    it('named and hex colors still resolve on those surfaces', async () => {
      const client = stubDeviceState();
      const result = await render({
        background: 'Navy',
        frames: 3,
        push: true,
        elements: [
          { ...square, color: 'ORANGE' },
          { ...square, x: 8, color: '#0f0' },
          {
            ...square,
            x: 16,
            animate: {
              color: [
                [0, 'Red'],
                [2, '#0000ff'],
              ],
            },
          },
        ],
      });
      expect(result.isError).toBeFalsy();
      const frames = client.pushAnimation.mock.calls[0]?.[0] as Canvas[];
      const rgbAt = (frame: number, x: number, y: number) =>
        frames[frame]?.getPixelRgba(x, y).slice(0, 3);
      expect(rgbAt(2, 40, 40)).toEqual([0, 0, 128]);
      expect(rgbAt(2, 0, 0)).toEqual([255, 165, 0]);
      expect(rgbAt(2, 8, 0)).toEqual([0, 255, 0]);
      expect(rgbAt(0, 16, 0)).toEqual([255, 0, 0]);
      expect(rgbAt(2, 16, 0)).toEqual([0, 0, 255]);
    });
  });

  type TextElementInput = Extract<SceneInput['elements'][number], { type: 'text' }>;
  type Entry = {
    action: string;
    box: { x: number; y: number; w: number; h: number };
    fits: boolean;
    font?: string;
    scale?: number;
  };
  const layoutOf = (result: Awaited<ReturnType<typeof runToolContract>>) =>
    (result.structuredContent as { layout: Entry[] }).layout;

  /** Compose `elements` over black and push to a fake device; return the result and the frame. */
  async function pushScene(elements: SceneInput['elements']) {
    const client = stubDeviceState();
    const result = await runToolContract(pixooComposeScene, {
      background: '#000000',
      elements,
      push: true,
    });
    expect(result.isError).toBeFalsy();
    expect(client.push).toHaveBeenCalledOnce();
    return { result, frame: client.push.mock.calls[0]?.[0] as Canvas };
  }

  /** The ink the toolkit draws for `text` in `face` at (`x`, `y`), white on an empty canvas. */
  function toolkitInk(text: string, face: BitmapFont, x = 0, y = 0): string[] {
    const canvas = new Canvas(64);
    drawText(canvas, text, x, y, [255, 255, 255], { font: face });
    return inkPixels(canvas);
  }

  describe('printable ASCII in text elements renders exactly as it did under toolkit 0.8.2', () => {
    // Printable ASCII (32–126), split into lines that fit 64 px in each font. The
    // expected hashes and boxes were recorded from this server on @cyanheads/pixoo-toolkit
    // 0.8.2, before the non-ASCII glyphs were added to both fonts.
    const STANDARD = [
      ' !"#$%&\'()*+,',
      '-./01234567',
      '89:;<=>?@ABC',
      'DEFGHIJKLMN',
      'OPQRSTUVWX',
      'YZ[\\]^_`abc',
      'defghijklmn',
      'opqrstuvwx',
      'yz{|}~',
    ];
    const COMPACT = [
      ' !"#$%&\'()*+,-./01',
      '23456789:;<=>?@AB',
      'CDEFGHIJKLMNOPQR',
      'STUVWXYZ[\\]^_`abc',
      'defghijklmnopqrst',
      'uvwxyz{|}~',
    ];

    /** Push a scene of `elements`; return each layout entry as a line and the pushed frame's hash. */
    async function pushedFrame(elements: TextElementInput[]) {
      const pushed: Canvas[] = [];
      const { getPixooService } = await import('@/services/pixoo/pixoo-service.js');
      vi.spyOn(getPixooService(), 'pushFrame').mockImplementation(async (canvas) => {
        pushed.push(canvas);
        return fakeDeviceState;
      });
      const result = await pixooComposeScene.handler(
        pixooComposeScene.input.parse({ background: '#102030', elements, push: true }),
        createMockContext({ errors: pixooComposeScene.errors }),
      );
      expect(pushed).toHaveLength(1);
      return {
        layout: result.layout.map(
          (e) =>
            `${e.action} ${e.font} @${e.box.x},${e.box.y} ${e.box.w}x${e.box.h} fits:${e.fits}`,
        ),
        pushed: createHash('sha256').update(Buffer.from(pushed[0]!.buffer)).digest('hex'),
      };
    }

    it('standard, flat color, one line every 7 rows', async () => {
      const elements = STANDARD.map((text, i) => ({
        type: 'text' as const,
        text,
        x: 0,
        y: i * 7,
        font: 'standard' as const,
        color: '#ffa500',
      }));
      expect(await pushedFrame(elements)).toEqual({
        layout: [
          'none standard @0,0 60x7 fits:true',
          'none standard @0,7 59x7 fits:true',
          'none standard @0,14 62x7 fits:true',
          'none standard @0,21 63x7 fits:true',
          'none standard @0,28 59x7 fits:true',
          'none standard @0,35 59x7 fits:true',
          'none standard @0,42 59x7 fits:true',
          'none standard @0,49 59x7 fits:true',
          'none standard @0,56 27x7 fits:true',
        ],
        pushed: '51e18ba245467cc0fa8db518c946d54cf7ea99b5bf1a6f474f28508e833cb7fa',
      });
    });

    it('compact, palette ramp, right-aligned', async () => {
      const elements = COMPACT.map((text, i) => ({
        type: 'text' as const,
        text,
        x: 'right' as const,
        y: i * 6 + 1,
        font: 'compact' as const,
        style: { palette: 'claude' as const },
      }));
      expect(await pushedFrame(elements)).toEqual({
        layout: [
          'none compact @2,1 62x5 fits:true',
          'none compact @0,7 64x5 fits:true',
          'none compact @1,13 63x5 fits:true',
          'none compact @0,19 64x5 fits:true',
          'none compact @0,25 64x5 fits:true',
          'none compact @27,31 37x5 fits:true',
        ],
        pushed: 'c897e82922c5ce5bf6077ceca31e1534e4c3db8ea116d805111bf8f3f59d7309',
      });
    });
  });

  describe('the non-ASCII glyphs in standard and compact text elements', () => {
    const FACES = { standard: FONT_5x7, compact: FONT_3x5 } as const;

    it.each([
      ['72°F', 'standard', '72?F'],
      ['72°F', 'compact', '72?F'],
      ['▲3 ▼2', 'standard', '?3 ?2'],
      ['▲3 ▼2', 'compact', '?3 ?2'],
    ] as const)('%s draws its own glyphs in %s, not %s', async (text, font, asQuestionMarks) => {
      const { result, frame } = await pushScene([
        { type: 'text', text, font, x: 0, y: 0, color: '#ffffff' },
      ]);
      const ink = inkPixels(frame, [0, 0, 0]);
      expect(ink).toEqual(toolkitInk(text, FACES[font]));
      expect(ink).not.toEqual(toolkitInk(asQuestionMarks, FACES[font]));
      expect(layoutOf(result)[0]).toMatchObject({ font, fits: true });
    });
  });

  describe('text elements in the numerals font', () => {
    it('render 12:45 as a 58×18 box in the 11×18 face, reported as numerals on both surfaces', async () => {
      const { result, frame } = await pushScene([
        { type: 'text', text: '12:45', font: 'numerals', x: 'center', y: 'center' },
      ]);
      expect(layoutOf(result)).toEqual([
        {
          element: 0,
          type: 'text',
          box: { x: 3, y: 23, w: 58, h: 18 },
          fits: true,
          action: 'none',
          font: 'numerals',
          scale: 1,
        },
      ]);
      expect(resultText(result)).toContain(
        '[0] text @ (3,23) 58×18 fits:true action:none font:numerals scale:1',
      );
      expect(inkPixels(frame, [0, 0, 0])).toEqual(toolkitInk('12:45', FONT_DIGITS_11x18, 3, 23));
    });

    it('with font omitted, 12:45 lays out in standard', async () => {
      const { result } = await pushScene([{ type: 'text', text: '12:45' }]);
      expect(layoutOf(result)[0]).toMatchObject({
        font: 'standard',
        box: { x: 0, y: 0, w: measureText('12:45', { font: FONT_5x7 }), h: 7 },
      });
      expect(resultText(result)).toContain('font:standard');
    });

    it('at scale 2, 12:45 (116 px) stays in numerals and reports that it does not fit', async () => {
      const { result } = await pushScene([
        { type: 'text', text: '12:45', font: 'numerals', style: { scale: 2 } },
      ]);
      expect(layoutOf(result)[0]).toMatchObject({
        font: 'numerals',
        fits: false,
        scale: 2,
        box: { x: 0, y: 0, w: 116, h: 36 },
      });
    });

    it('pairs with a standard label: the unit renders beside the numerals, each in its own face', async () => {
      const { result } = await pushScene([
        { type: 'text', text: '72°', font: 'numerals', x: 2, y: 2 },
        { type: 'text', text: 'F', x: 38, y: 2 },
      ]);
      expect(layoutOf(result).map((e) => [e.font, e.box.w, e.box.h])).toEqual([
        ['numerals', 34, 18],
        ['standard', 5, 7],
      ]);
    });

    it.each([
      [0, '72°F', '"F"'],
      [1, 'am', '"a", "m"'],
    ] as const)(
      'element %i text %j in numerals fails -32602 naming %s; nothing is rendered or pushed',
      async (index, text, named) => {
        const client = stubDeviceState();
        const numerals: TextElementInput = { type: 'text', text, font: 'numerals' };
        const label: TextElementInput = { type: 'text', text: 'ok', y: 40 };
        const result = await runToolContract(pixooComposeScene, {
          background: '#000000',
          elements: index === 0 ? [numerals, label] : [label, numerals],
          push: true,
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
        });
        expect(JsonRpcErrorCode.InvalidParams).toBe(-32602);
        expect(resultText(result)).toContain(`elements.${index}.text`);
        expect(resultText(result)).toContain(`Characters not in the numerals font: ${named}.`);
        expect(result.content.some((block) => block.type === 'image')).toBe(false);
        expect(client.push).not.toHaveBeenCalled();
        expect(client.pushAnimation).not.toHaveBeenCalled();
      },
    );

    it('the same text is accepted in standard and compact', async () => {
      const { result } = await pushScene([
        { type: 'text', text: '72°F am', font: 'standard' },
        { type: 'text', text: '72°F am', font: 'compact', y: 10 },
      ]);
      expect(layoutOf(result).map((e) => e.font)).toEqual(['standard', 'compact']);
    });

    it('animates in the numerals face under an effect', async () => {
      const client = stubDeviceState();
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        frames: 4,
        elements: [
          { type: 'text', text: '12', font: 'numerals', x: 2, y: 2, effect: { name: 'float' } },
        ],
        push: true,
      });
      expect(result.isError).toBeFalsy();
      const frames = client.pushAnimation.mock.calls[0]?.[0] as Canvas[];
      expect(frames).toHaveLength(4);
      for (const frame of frames) {
        const rows = inkRows(frame, [0, 0, 0]);
        expect(rows.at(-1)! - rows[0]! + 1).toBe(18);
      }
    });

    it('€ in a numerals element still fails -32602 with its message, and no fallback notice', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [{ type: 'text', text: '20 €', font: 'numerals' }],
        push: false,
      });
      expect(result.structuredContent).toMatchObject({
        error: { code: -32602, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(result)).toContain(
        'elements.0.text: Characters not in the numerals font: "€". It draws 0–9, space, and : . - + / % ° ? only. Put units and labels in a separate text element in the standard or compact font.',
      );
      expect(resultText(result)).not.toContain('drawn as "?"');
    });
  });

  describe('characters the standard and compact fonts draw as ?', () => {
    type ToolResult = Awaited<ReturnType<typeof runToolContract>>;
    type Elements = SceneInput['elements'];
    const fallbackNotice = (named: string) =>
      `Not in the standard and compact fonts, so drawn as "?": ${named}. Those fonts draw printable ASCII plus ° ← ↑ → ↓ ▲ ▼ ♥ · … only.`;
    const render = (elements: Elements, frames?: number) =>
      runToolContract(pixooComposeScene, { background: '#000000', elements, frames, push: false });
    const noticeOf = (result: ToolResult) =>
      (result.structuredContent as { notice?: string }).notice;
    const previewOf = (result: ToolResult) =>
      result.content.flatMap((block) => (block.type === 'image' ? [block.data] : []));
    const progress = (label?: string) =>
      ({ type: 'progress', x: 0, y: 40, w: 40, h: 7, value: 1, max: 2, label }) as const;

    it('names × at element 1 and € at element 2 on both surfaces', async () => {
      const result = await render([
        { type: 'text', text: 'OK' },
        { type: 'text', text: '9 ♥ 7×', y: 10 },
        progress('5€'),
      ]);
      expect(result.isError).toBeFalsy();
      const notice = fallbackNotice('element 1 "×" (U+00D7); element 2 "€" (U+20AC)');
      expect(result.structuredContent).toMatchObject({ pushed: false, notice });
      expect(resultText(result)).toContain(notice);
    });

    it('the preview is byte-identical to the ? spelling of the same scene', async () => {
      const [drawn, fallback] = await Promise.all([
        render([{ type: 'text', text: '9 ♥ 7×' }, progress('5€')]),
        render([{ type: 'text', text: '9 ♥ 7?' }, progress('5?')]),
      ]);
      expect(previewOf(drawn)).toHaveLength(1);
      expect(previewOf(drawn)).toEqual(previewOf(fallback));
    });

    it('names a text element whatever its visibility, effect, or keyframes, once across frames', async () => {
      const result = await render(
        [
          { type: 'text', text: 'a€€', visible: false },
          { type: 'text', text: 'b×', y: 10, effect: { name: 'float' } },
          {
            type: 'text',
            text: 'c©',
            y: 20,
            animate: {
              visible: [
                [0, false],
                [3, true],
              ],
            },
          },
        ],
        4,
      );
      expect(result.isError).toBeFalsy();
      expect(noticeOf(result)).toBe(
        `${fallbackNotice('element 0 "€" (U+20AC); element 1 "×" (U+00D7); element 2 "©" (U+00A9)')} Never drawn in this scene: element 0 (text). Check visibility and opacity.`,
      );
    });

    it.each<[string, Elements]>([
      ['a text element holding 72°F ▲3', [{ type: 'text', text: '72°F ▲3' }]],
      [
        'a text element holding printable ASCII',
        [
          {
            type: 'text',
            text: String.fromCharCode(...Array.from({ length: 95 }, (_, i) => 32 + i)),
          },
        ],
      ],
      ['a text element holding the ten added symbols', [{ type: 'text', text: '°←↑→↓▲▼♥·…' }]],
      ['a progress label holding 72°F ▲3', [progress('72°F ▲3')]],
      ['a progress bar with no label', [progress()]],
    ])('%s produces no notice key on either surface', async (_label, elements) => {
      const result = await render(elements);
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).not.toHaveProperty('notice');
      expect(resultText(result)).not.toContain('drawn as "?"');
    });
  });

  describe('layout action: scene elements are placed as given, never refit', () => {
    const LONG = 'SCROLLING TICKER TEXT THAT OVERFLOWS';

    it('text wider than the panel at x center reports none, fits false, placed where drawn', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        elements: [{ type: 'text', text: LONG, x: 'center', y: 'center' }],
        push: false,
      });
      const w = measureText(LONG, { font: FONT_5x7 });
      const x = Math.floor((64 - w) / 2);
      expect(layoutOf(result)).toEqual([
        {
          element: 0,
          type: 'text',
          box: { x, y: 28, w, h: 7 },
          fits: false,
          action: 'none',
          font: 'standard',
          scale: 1,
        },
      ]);
      expect(resultText(result)).toContain(`[0] text @ (${x},28) ${w}×7 fits:false action:none`);
    });

    it('every element type, static and animated, reports action none on both surfaces', async () => {
      const result = await runToolContract(pixooComposeScene, {
        background: '#000000',
        frames: 4,
        elements: [
          { type: 'text', text: LONG, x: 0, y: 0, effect: { name: 'float' } },
          { type: 'icon', name: ICON_NAMES[0]!, x: 60, y: 60 },
          { type: 'rect', x: -4, y: 10, w: 10, h: 5, color: '#ff0000' },
          { type: 'circle', cx: 8, cy: 8, radius: 4 },
          { type: 'line', x0: 0, y0: 5, x1: 80, y1: 5 },
          { type: 'progress', x: 0, y: 20, w: 8, h: 2, value: 1, max: 2 },
          { type: 'sparkline', x: 2, y: 30, w: 20, h: 8, data: [1, 3, 2, 5] },
          { type: 'bitmap', x: 0, y: 40, rows: ['1'], palette: ['#000', '#fff'] },
          { type: 'pixels', data: [{ x: 5, y: 50, color: 'white' }] },
        ],
        push: false,
      });
      expect(result.isError).toBeFalsy();
      const layout = layoutOf(result) as Array<Entry & { element: unknown }>;
      expect(layout.map((e) => e.element)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
      expect(new Set(layout.map((e) => e.action))).toEqual(new Set(['none']));
      expect(layout.some((e) => !e.fits)).toBe(true);
      expect(resultText(result).match(/action:none/g)).toHaveLength(9);
    });

    it('tools/list advertises action as none alone, pointing at fits, and element as a number', () => {
      const item = z.toJSONSchema(pixooComposeScene.output) as unknown as {
        properties: { layout: { items: { properties: Record<string, Record<string, unknown>> } } };
      };
      const { action, element } = item.properties.layout.items.properties;
      expect(action?.['enum']).toEqual(['none']);
      expect(action?.['description']).toMatch(/never refit/);
      expect(action?.['description']).toMatch(/\bfits\b/);
      expect(element?.['type']).toBe('number');
      expect(JSON.stringify(element)).not.toContain('background');
    });

    it('the scene renderer types its layout entries as action none, element a number', () => {
      type SceneEntry = Awaited<ReturnType<typeof renderScene>>['layoutEntries'][number];
      expectTypeOf<SceneEntry['action']>().toEqualTypeOf<'none'>();
      expectTypeOf<SceneEntry['element']>().toEqualTypeOf<number>();
    });
  });

  describe('text and icon elements are pinned byte for byte', () => {
    /** Each element alone over black; a case's pin is the SHA-256 of the pushed frame's RGBA. */
    const CASES: Record<string, SceneInput['elements'][number]> = {
      'text, palette, scale 2, shadow': {
        type: 'text',
        text: 'HELLO',
        x: 'center',
        y: 4,
        style: { palette: 'ember', scale: 2, shadow: true },
      },
      'text, color, outline, compact': {
        type: 'text',
        text: 'Pixoo 64',
        font: 'compact',
        x: 2,
        y: 'bottom',
        color: '#44ccff',
        style: { outline: true },
      },
      'text, numerals, color': {
        type: 'text',
        text: '12:45',
        font: 'numerals',
        x: 'center',
        y: 'center',
        color: '#ff8800',
      },
      'icon, color': { type: 'icon', name: 'check-circle', x: 50, y: 2, color: 'green' },
      'icon, palette': { type: 'icon', name: 'check-circle', x: 50, y: 2, palette: 'ember' },
      'icon, palette, 16px': {
        type: 'icon',
        name: 'heart',
        x: 4,
        y: 40,
        w: 16,
        h: 16,
        palette: 'ice',
      },
      'icon, custom path, color': {
        type: 'icon',
        d: 'M2 2h20v20H2z',
        viewBox: '0 0 24 24',
        x: 20,
        y: 20,
        color: '#ff00ff',
      },
    };

    it('each case pushes the frame it has always pushed', async () => {
      const hashes: Record<string, string> = {};
      for (const [name, element] of Object.entries(CASES)) {
        hashes[name] = hashOf((await pushScene([element])).frame);
      }
      expect(hashes).toMatchInlineSnapshot(`
        {
          "icon, color": "db83ea70cfdb0793d4299aeb3a080ca6de905c5a8affa1b472f2a9e0d12279ab",
          "icon, custom path, color": "701279cfaa4efaa907454252e95de6c07be45d4c167752463ca18741909e2df4",
          "icon, palette": "cf495c17502545f86080426f1140d97f8436f9731f7d67099136f44413c32f1e",
          "icon, palette, 16px": "5d877781a0d71b8600bc9156909c6e78ba3aa1fed0fc831eb8ec306a14536625",
          "text, color, outline, compact": "c5966bf34119c7928c6d6a926fea5d56fccbd0cd10d2d485cd3a4b2bdc20fca6",
          "text, numerals, color": "b3732f0f41c595cd46356cb7c1bb93d11e3339f577f20b95666ff1283c7ad817",
          "text, palette, scale 2, shadow": "f39c0ed4d78985ee082520d774849dd5458ded8c03bdb729b9729b4b90398f87",
        }
      `);
    });
  });
});

describe('pixooComposeScene — up to 800 frames', () => {
  let outDir: string;

  beforeEach(async () => {
    resetServerConfig();
    process.env['PIXOO_SIZE'] = '64';
    outDir = await mkdtemp(path.join(os.tmpdir(), 'pixoo-compose-long-'));
  });

  afterEach(async () => {
    delete process.env['PIXOO_SIZE'];
    delete process.env['PIXOO_OUTPUT_DIR'];
    resetServerConfig();
    await rm(outDir, { recursive: true, force: true });
  });

  /** Render a floating "HI" over `frames` frames without pushing. */
  function renderFrames(frames: number, extra: Partial<SceneInput> = {}) {
    return runToolContract(pixooComposeScene, {
      background: '#000000',
      elements: [{ type: 'text', text: 'HI', effect: { name: 'float' } }],
      frames,
      push: false,
      ...extra,
    });
  }

  /** The one image block's pixel size. */
  async function previewSize(result: Awaited<ReturnType<typeof renderFrames>>) {
    const images = result.content.filter((block) => block.type === 'image');
    expect(images).toHaveLength(1);
    const { width, height } = await sharp(
      Buffer.from((images[0] as { data: string }).data, 'base64'),
    ).metadata();
    return [width, height];
  }

  it('frames: 800 renders all 800 frames', async () => {
    const result = await renderFrames(800);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ pushed: false, frames: 800 });
    expect(resultText(result)).toContain('**Frames:** 800');
  }, 30_000);

  it.each([801, 0, 2.5])(
    'frames: %s fails input validation (-32602) naming frames',
    async (frames) => {
      const result = await renderFrames(frames);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(result)).toContain('frames');
    },
  );

  // 49 1× tiles of 64 px fill the 512 px sheet; 50 tile an even sample of 49 of them.
  it.each([
    [49, [460, 460]],
    [50, [460, 460]],
    [800, [460, 460]],
  ])(
    '%i frames at 64 px preview as a %j sheet',
    async (frames, size) => {
      const result = await renderFrames(frames);
      expect(await previewSize(result)).toEqual(size);
    },
    30_000,
  );

  it.each([
    ['40 frames save the 8× preview GIF', 40, [512, 512]],
    ['41 frames save the panel-size GIF the device downloads', 41, [64, 64]],
  ])('with PIXOO_OUTPUT_DIR, %s', async (_label, frames, size) => {
    process.env['PIXOO_OUTPUT_DIR'] = outDir;
    resetServerConfig();
    const result = await renderFrames(frames, { speed: 15 });
    const { outputFiles } = result.structuredContent as { outputFiles: string[] };
    expect(outputFiles).toHaveLength(1);
    expect(await listFiles(outDir)).toEqual(outputFiles);
    const { width, pageHeight, pages, delay } = await sharp(outputFiles[0]!, {
      animated: true,
    }).metadata();
    expect([width, pageHeight]).toEqual(size);
    expect(pages).toBe(frames);
    // A GIF holds each frame in 10 ms units: speed 15 plays at 20 ms per frame.
    expect(new Set(delay)).toEqual(new Set([20]));
  });

  it('tools/list advertises frames as 1–800 and names the GIF path in its description', () => {
    const schema = z.toJSONSchema(pixooComposeScene.input) as unknown as {
      properties: { frames: { minimum: number; maximum: number; description: string } };
    };
    expect(schema.properties.frames).toMatchObject({ minimum: 1, maximum: 800 });
    expect(schema.properties.frames.description).toMatch(/1–800/);
    expect(schema.properties.frames.description).toMatch(/GIF/);
    expect(schema.properties.frames.description).toMatch(/PIXOO_SERVE_HOST/);
  });
});

describe('pixooComposeScene — effect and animate on a one-frame scene', () => {
  type Elements = SceneInput['elements'];

  beforeEach(() => {
    resetServerConfig();
    process.env['PIXOO_SIZE'] = '64';
    process.env['PIXOO_PUSH_MIN_INTERVAL_MS'] = '0';
    // The device client is swapped for a loopback fake: nothing leaves the process.
    process.env['PIXOO_IP'] = '127.0.0.1';
    initPixooService(fakeConfig, fakeStorage);
  });

  afterEach(() => {
    delete process.env['PIXOO_IP'];
    delete process.env['PIXOO_SIZE'];
    delete process.env['PIXOO_PUSH_MIN_INTERVAL_MS'];
    resetServerConfig();
    vi.restoreAllMocks();
  });

  /** Push `elements` to a fake device reporting `state`; return the result and the frame it received. */
  async function render(
    elements: Elements,
    extra: Partial<SceneInput> = {},
    state: Parameters<typeof stubDeviceState>[0] = {},
  ) {
    const client = stubDeviceState(state);
    const result = await runToolContract(pixooComposeScene, {
      background: '#000000',
      elements,
      push: true,
      ...extra,
    });
    expect(result.isError).toBeFalsy();
    return { result, frame: client.push.mock.calls[0]?.[0] as Canvas | undefined };
  }

  // Shapes only: icon and text drawing can move in other work without touching this pin.
  const PINNED_SCENE: Elements = [
    { type: 'rect', x: 4, y: 4, w: 20, h: 12, color: '#ff8800', effect: { name: 'pulse' } },
    {
      type: 'circle',
      cx: 44,
      cy: 12,
      radius: 8,
      color: '#00ccff',
      fill: true,
      effect: { name: 'float', amplitude: 3 },
    },
    {
      type: 'line',
      x0: 0,
      y0: 40,
      x1: 63,
      y1: 40,
      color: '#ffffff',
      animate: {
        dx: [
          [0, 0],
          [10, 20],
        ],
      },
    },
    { type: 'rect', x: 30, y: 30, w: 10, h: 10, color: '#00ff00', effect: { name: 'fade-in' } },
    {
      type: 'pixels',
      data: [
        { x: 2, y: 60, color: '#ff00ff' },
        { x: 3, y: 60, color: '#ff00ff' },
      ],
      effect: { name: 'blink', period: 4 },
    },
  ];

  it('the frame pushed for a one-frame scene with effects and keyframes is pinned byte for byte', async () => {
    const { frame } = await render(PINNED_SCENE);
    expect(hashOf(frame!)).toBe('d6635e825e9055fa01178049022f62d24fcec44be3f055681f8f569ee1c9df2a');
  });

  type ToolResult = Awaited<ReturnType<typeof runToolContract>>;
  const BLACK: RGB = [0, 0, 0];
  const motionNotice = (named: string) =>
    `Rendered 1 frame (frames defaults to 1), so nothing animates: ${named}. Set frames, for example to 20, to animate.`;
  const FALLBACK_NOTICE =
    'Not in the standard and compact fonts, so drawn as "?": element 0 "€" (U+20AC). Those fonts draw printable ASCII plus ° ← ↑ → ↓ ▲ ▼ ♥ · … only.';
  const SCREEN_OFF_NOTICE =
    'Pushed, but the render may not be visible: the screen is off (pixoo_control_device with screen: "on").';
  const square = (extra: Partial<Extract<Elements[number], { type: 'rect' }>> = {}) =>
    ({ type: 'rect', x: 20, y: 20, w: 10, h: 10, color: '#ffffff', ...extra }) as const;
  const pulsingSun = {
    type: 'icon',
    name: 'sun',
    x: 'center',
    y: 'center',
    effect: { name: 'pulse' },
  } as const;

  /** `notice` is the whole notice on both surfaces: raw in structuredContent, quoted in content[]. */
  function expectNotice(result: ToolResult, notice: string) {
    expect((result.structuredContent as { notice?: string }).notice).toBe(notice);
    expect(resultText(result)).toContain(`> ${notice}`);
    expect(resultReadBack(result)).toContain(notice);
  }

  it('the pinned scene carries the notice, naming all five of its elements', async () => {
    const { result } = await render(PINNED_SCENE);
    expectNotice(
      result,
      motionNotice(
        'element 0 (rect, effect pulse); element 1 (circle, effect float); element 2 (line, animate); element 3 (rect, effect fade-in, not drawn on that frame); element 4 (pixels, effect blink)',
      ),
    );
  });

  it.each([
    ['frames omitted', undefined],
    ['frames: 1', 1],
  ])('%s: an effect is named by index, type, and preset', async (_label, frames) => {
    const { result } = await render([pulsingSun], { frames });
    expect(result.structuredContent).toMatchObject({ pushed: true, frames: 1 });
    expect(resultText(result)).toContain('**Frames:** 1');
    expectNotice(result, motionNotice('element 0 (icon, effect pulse)'));
  });

  it('an animate track of 2 keyframes is named as animate', async () => {
    const { result } = await render([
      square({
        animate: {
          dx: [
            [0, 0],
            [10, 20],
          ],
        },
      }),
    ]);
    expectNotice(result, motionNotice('element 0 (rect, animate)'));
  });

  /*
   * [label, element, motion, whether the one frame draws it, and its index: 0 unless given,
   * placed after that many hidden still elements, which the notice skips and which draw no ink].
   */
  it.each<[string, Elements[number], string, boolean, number?]>([
    ['fade-in', square({ effect: { name: 'fade-in' } }), 'effect fade-in', false],
    ['blink at its default period', square({ effect: { name: 'blink' } }), 'effect blink', false],
    [
      'blink shifted by a half-cycle',
      square({ effect: { name: 'blink', period: 2, phase: 0.5 } }),
      'effect blink',
      false,
    ],
    ['blink with period 4', square({ effect: { name: 'blink', period: 4 } }), 'effect blink', true],
    [
      'a visible track starting false',
      square({
        animate: {
          visible: [
            [0, false],
            [5, true],
          ],
        },
      }),
      'animate',
      false,
    ],
    [
      'a visible track that reaches its midpoint at frame 0',
      square({
        animate: {
          visible: [
            [-4, false],
            [4, true],
          ],
        },
      }),
      'animate',
      true,
    ],
    [
      'an opacity track starting at 0',
      square({
        animate: {
          opacity: [
            [0, 0],
            [10, 100],
          ],
        },
      }),
      'animate',
      false,
    ],
    [
      'an opacity track at 50 between keyframes at frame 0',
      square({
        animate: {
          opacity: [
            [-4, 0],
            [4, 100],
          ],
        },
      }),
      'animate',
      true,
    ],
    [
      'pulse over a static opacity of 0',
      square({ effect: { name: 'pulse' }, opacity: 0 }),
      'effect pulse',
      true,
    ],
    [
      'float over a static opacity of 0',
      square({ effect: { name: 'float' }, opacity: 0 }),
      'effect float',
      false,
    ],
    [
      'twinkle at element 2, which its flicker draws where element 0 would sit at opacity 0',
      square({ effect: { name: 'twinkle', amplitude: 1, phase: 0.75, period: 1 } }),
      'effect twinkle',
      true,
      2,
    ],
  ])(
    '%s: the notice says whether the one frame draws it, as the pixels do',
    async (_l, el, motion, drawn, at = 0) => {
      const stills = Array.from({ length: at }, () => square({ visible: false }));
      const { result, frame } = await render([...stills, el]);
      const hidden = drawn ? '' : ', not drawn on that frame';
      expectNotice(result, motionNotice(`element ${at} (rect, ${motion}${hidden})`));
      expect(inkPixels(frame!, BLACK).length > 0).toBe(drawn);
    },
  );

  it.each<[string, Elements, number | undefined]>([
    ['a scene with no elements', [], undefined],
    ['a one-frame scene with no effect or keyframes', [square()], 1],
    [
      'a still element hidden by visible: false or opacity: 0',
      [square({ visible: false }), square({ opacity: 0 })],
      undefined,
    ],
    ['an effect over 2 frames', [pulsingSun], 2],
    ['an effect over 20 frames', [pulsingSun], 20],
    [
      'animate holding one keyframe on every track',
      [
        square({
          animate: {
            dx: [[0, 4]],
            dy: [[0, 2]],
            opacity: [[0, 50]],
            visible: [[0, false]],
            color: [[0, '#ff0000']],
          },
        }),
      ],
      undefined,
    ],
  ])('%s: no notice on either surface', async (_label, elements, frames) => {
    const { result } = await render(elements, { frames });
    expect(result.structuredContent).not.toHaveProperty('notice');
    expect(resultText(result)).not.toContain('Rendered 1 frame');
  });

  it('names every element asking for motion in index order, and none that holds still', async () => {
    const { result } = await render([
      square(),
      { type: 'icon', name: 'sun', x: 0, y: 0, effect: { name: 'pulse' } },
      { type: 'text', text: 'HI', y: 50 },
      {
        type: 'circle',
        cx: 50,
        cy: 10,
        radius: 5,
        color: '#00ff00',
        animate: {
          dy: [
            [0, 0],
            [4, 3],
          ],
        },
      },
      square({ x: 0, y: 30, effect: { name: 'fade-in' } }),
      {
        type: 'line',
        x0: 0,
        y0: 63,
        x1: 63,
        y1: 63,
        color: '#ffffff',
        animate: { opacity: [[0, 40]] },
      },
      { type: 'text', text: 'B', y: 40, effect: { name: 'blink', period: 4 } },
    ]);
    expectNotice(
      result,
      motionNotice(
        'element 1 (icon, effect pulse); element 3 (circle, animate); element 4 (rect, effect fade-in, not drawn on that frame); element 6 (text, effect blink)',
      ),
    );
  });

  it('joins after the fallback-character notice', async () => {
    const { result } = await render([{ type: 'text', text: '20 €' }, pulsingSun]);
    expectNotice(result, `${FALLBACK_NOTICE} ${motionNotice('element 1 (icon, effect pulse)')}`);
  });

  it('joins before the push-visibility notice', async () => {
    const { result } = await render([pulsingSun], {}, { screenOn: false });
    expectNotice(result, `${motionNotice('element 0 (icon, effect pulse)')} ${SCREEN_OFF_NOTICE}`);
  });

  it('sits between the fallback-character and push-visibility notices when all three fire', async () => {
    const { result } = await render(
      [{ type: 'text', text: '20 €', effect: { name: 'float' } }],
      {},
      { screenOn: false },
    );
    expectNotice(
      result,
      `${FALLBACK_NOTICE} ${motionNotice('element 0 (text, effect float)')} ${SCREEN_OFF_NOTICE}`,
    );
  });

  it('tools/list says on frames and on every element’s effect that motion needs 2 or more frames', () => {
    const schema = z.toJSONSchema(pixooComposeScene.input) as unknown as {
      properties: {
        frames: { description: string };
        elements: { items: { oneOf?: Variant[]; anyOf?: Variant[] } };
      };
    };
    type Variant = { properties: { effect: { description: string } } };
    expect(schema.properties.frames.description).toContain(
      'Motion from effect or animate needs 2 or more.',
    );
    const variants =
      schema.properties.elements.items.oneOf ?? schema.properties.elements.items.anyOf;
    expect(variants).toHaveLength(11);
    for (const variant of variants!) {
      expect(variant.properties.effect.description).toContain('its motion needs 2 or more frames');
    }
  });
});
