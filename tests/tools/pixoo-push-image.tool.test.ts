/**
 * @fileoverview Tests for the pixoo_push_image tool handler.
 * @module tests/tools/pixoo-push-image.tool.test
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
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
import { Canvas, canvasToPng, loadAnimation, loadImage, savePng } from '@cyanheads/pixoo-toolkit';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { pixooPushImage } from '@/mcp-server/tools/definitions/pixoo-push-image.tool.js';
import { buildContactSheet, encodePreviewBlock } from '@/renderer/preview.js';
import { initPixooService } from '@/services/pixoo/pixoo-service.js';
import { hashOf, inkColors } from '../helpers/canvas-ink.js';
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
  animatedImage,
  expectInvalidImage,
  type ImageSources,
  NOT_IMAGE_REASON,
  TRUNCATED_JPEG_REASON,
  tiffPyramid,
  UNREACHABLE_URL,
  withServedSources,
  writeImageSources,
} from '../helpers/image-sources.js';
import { expectInvalidColor, PROTOTYPE_NAME_CASES } from '../helpers/prototype-color-names.js';
import { trickleRoute } from '../helpers/trickle-body.js';

const fakeConfig = {} as Parameters<typeof initPixooService>[0];
const fakeStorage = {} as Parameters<typeof initPixooService>[1];

const fakeDeviceState = {
  reachable: true,
  channel: 'custom',
  brightness: 80,
  screenOn: true,
};

/** Absolute path to a real 64×64 PNG fixture written once before the suite. */
let fixturePath: string;

describe('pixooPushImage', () => {
  beforeEach(async () => {
    resetServerConfig();
    process.env['PIXOO_SIZE'] = '64';
    process.env['PIXOO_PUSH_MIN_INTERVAL_MS'] = '0';
    process.env['PIXOO_IP'] = '10.0.0.1';
    initPixooService(fakeConfig, fakeStorage);

    // Build a tiny 64×64 fixture PNG so the handler can loadImage without a real file.
    if (!fixturePath) {
      const canvas = new Canvas(64);
      canvas.clear([0, 128, 255]);
      fixturePath = path.join(os.tmpdir(), `pixoo-test-fixture-${Date.now()}.png`);
      await savePng(canvas, fixturePath);
    }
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

  it('happy path with local fixture — push:false returns pushed:false', async () => {
    const ctx = createMockContext({ errors: pixooPushImage.errors });
    const input = pixooPushImage.input.parse({
      source: fixturePath,
      push: false,
    });
    const result = await pixooPushImage.handler(input, ctx);

    expect(result.pushed).toBe(false);
    expect(result.deviceState).toBeUndefined();
    // The downsampled result rides content[], never structuredContent.
    expect(getContentBlocks(ctx)).toEqual([
      { type: 'image', data: expect.any(String), mimeType: 'image/png' },
    ]);
    expect(result).not.toHaveProperty('previewData');
  });

  it('push:true calls pushFrame and returns deviceState', async () => {
    await stubPush();
    const ctx = createMockContext({ errors: pixooPushImage.errors });
    const input = pixooPushImage.input.parse({
      source: fixturePath,
      push: true,
    });
    const result = await pixooPushImage.handler(input, ctx);

    expect(result.pushed).toBe(true);
    expect(result.deviceState).toEqual(fakeDeviceState);
  });

  it('asset_not_found error when file does not exist', async () => {
    const ctx = createMockContext({ errors: pixooPushImage.errors });
    const input = pixooPushImage.input.parse({
      source: '/tmp/pixoo-nonexistent-file-xyz-12345.png',
      push: false,
    });
    await expect(pixooPushImage.handler(input, ctx)).rejects.toMatchObject({
      data: { reason: 'asset_not_found' },
    });
  });

  it('asset_not_found forwards the declared recovery on both surfaces', async () => {
    const result = await runToolContract(pixooPushImage, {
      source: '/tmp/pixoo-nonexistent-file-xyz-12345.png',
      push: false,
    });
    expectForwardedRecovery(result, pixooPushImage.errors, 'asset_not_found');
    expect(result.structuredContent).toMatchObject({
      error: { data: { path: '/tmp/pixoo-nonexistent-file-xyz-12345.png' } },
    });
  });

  it('a file that exists but cannot be read fails as asset_not_found, not invalid_image', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixoo-unreadable-'));
    const source = path.join(dir, 'locked.png');
    await fs.copyFile(fixturePath, source);
    await fs.chmod(source, 0o000);
    try {
      const result = await runToolContract(pixooPushImage, { source, push: false });
      expectForwardedRecovery(result, pixooPushImage.errors, 'asset_not_found');
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.NotFound, data: { path: source } },
      });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  describe('a source that is neither an absolute path nor a URL fails input validation', () => {
    const SOURCE_ERROR =
      'source: Must be an absolute local path or an https URL, not a relative path, a ~ path, or a file:// URL.';

    /** A working directory holding art.png at each spelling a relative source could reach. */
    let cwd: string;
    let previousCwd: string;

    beforeAll(async () => {
      cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'pixoo-push-relative-'));
      const art = new Canvas(64).clear([0, 128, 255]);
      for (const rel of ['art.png', '~/art.png', 'file:/tmp/art.png', 'x/art.png']) {
        await fs.mkdir(path.dirname(path.join(cwd, rel)), { recursive: true });
        await savePng(art, path.join(cwd, rel));
      }
    });

    afterAll(async () => {
      await fs.rm(cwd, { recursive: true, force: true });
    });

    beforeEach(() => {
      previousCwd = process.cwd();
      process.chdir(cwd);
    });

    afterEach(() => {
      process.chdir(previousCwd);
    });

    it.each(['art.png', './art.png', '~/art.png', 'file:///tmp/art.png', ''])(
      'source %j fails -32602 invalid_arguments naming source, with the file in the working directory',
      async (source) => {
        const client = stubDeviceState();
        const handler = vi.spyOn(pixooPushImage, 'handler');
        const result = await runToolContract(pixooPushImage, { source, push: true });

        expect(result.isError).toBe(true);
        expect(JsonRpcErrorCode.InvalidParams).toBe(-32602);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: -32602,
            data: { reason: 'invalid_arguments', recovery: { hint: SOURCE_ERROR } },
          },
        });
        expect(resultReadBack(result)).toContain(SOURCE_ERROR);
        expect(result.content.some((block) => block.type === 'image')).toBe(false);
        expect(handler).not.toHaveBeenCalled();
        expect(client.push).not.toHaveBeenCalled();
      },
    );

    it('an absolute path renders, a non-normalized one included', async () => {
      const normalized = path.join(cwd, 'x', 'art.png');
      for (const source of [normalized, `${cwd}/x/../x/art.png`]) {
        const result = await runToolContract(pixooPushImage, { source, push: false });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({ pushed: false, frames: 1 });
        expect(result.content.filter((block) => block.type === 'image')).toHaveLength(1);
      }
    });

    it('an http source passes validation and still fails as asset_not_found', async () => {
      const source = 'http://images.test/art.png';
      const message = `Only https URLs are supported. Received: "${source}".`;
      const result = await runToolContract(pixooPushImage, { source, push: false });
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.NotFound,
          message,
          data: { reason: 'asset_not_found', url: source },
        },
      });
      expect(resultText(result)).toContain(message);
      expectForwardedRecovery(result, pixooPushImage.errors, 'asset_not_found');
    });

    it('an https source with an uppercase scheme renders like its lowercase spelling', async () => {
      const png = new Uint8Array(await fs.readFile(fixturePath));
      const http = createFetchMock([
        {
          match: (request) => request.url === 'https://images.test/art.png',
          respond: () => new Response(png),
        },
      ]);
      http.install();
      try {
        const upper = await runToolContract(pixooPushImage, {
          source: 'HTTPS://images.test/art.png',
          push: false,
        });
        const lower = await runToolContract(pixooPushImage, {
          source: 'https://images.test/art.png',
          push: false,
        });
        expect(upper.isError).toBeFalsy();
        expect(upper.content).toEqual(lower.content);
        expect(http.calls).toHaveLength(2);
      } finally {
        http.restore();
      }
    });
  });

  describe('device failures on push reach both surfaces through the contract', () => {
    it('device_unreachable carries retryable: true', async () => {
      failDevicePush({ ok: false, kind: 'network', message: 'connect EHOSTUNREACH' });
      const result = await runToolContract(pixooPushImage, { source: fixturePath, push: true });
      expectDeviceFailure(result, pixooPushImage.errors, 'device_unreachable', true);
    });

    it.each([
      [503, true],
      [404, false],
    ])('device_http_error (HTTP %i) is declared, retryable: %s', async (status, retryable) => {
      failDevicePush({ ok: false, kind: 'http', status, message: `HTTP ${status}` });
      const result = await runToolContract(pixooPushImage, { source: fixturePath, push: true });
      expectDeviceFailure(result, pixooPushImage.errors, 'device_http_error', retryable);
    });

    it('device_rejected carries no retryable key', async () => {
      failDevicePush({ ok: false, kind: 'device', deviceCode: 1, message: 'error_code 1' });
      const result = await runToolContract(pixooPushImage, { source: fixturePath, push: true });
      expectDeviceFailure(result, pixooPushImage.errors, 'device_rejected', undefined);
    });

    it('device_invalid_response carries retryable: false', async () => {
      failDevicePush({ ok: false, kind: 'response', message: 'Reply is not JSON — a Pixoo?' });
      const result = await runToolContract(pixooPushImage, { source: fixturePath, push: true });
      expectDeviceFailure(result, pixooPushImage.errors, 'device_invalid_response', false);
    });
  });

  it('a cancelled call tears down its URL download and pushes nothing', async () => {
    const url = 'https://images.test/slow-push.png';
    const controller = new AbortController();
    const { route, state } = trickleRoute(url, new Uint8Array(200 * 1024), {
      onChunk: (n) => n === 3 && controller.abort(),
    });
    const http = createFetchMock([route]);
    const client = stubDeviceState();
    http.install();
    try {
      const ctx = createMockContext({ errors: pixooPushImage.errors, signal: controller.signal });
      await expect(
        pixooPushImage.handler(pixooPushImage.input.parse({ source: url, push: true }), ctx),
      ).rejects.toMatchObject({ code: JsonRpcErrorCode.RequestCancelled });
      expect(state.cancelled).toBe(true);
      expect(state.pulled).toBeLessThan(10);
      expect(client.push).not.toHaveBeenCalled();
    } finally {
      http.restore();
    }
  });

  describe('https sources load from memory, never the temp dir', () => {
    let sources: ImageSources;
    let tmp: Awaited<ReturnType<typeof isolateTmpdir>> | undefined;

    beforeAll(async () => {
      sources = await writeImageSources();
    });

    afterEach(() => {
      tmp?.restore();
      tmp = undefined;
    });

    /** SHA-256 of the preview PNG a push: false call returns for `source`. */
    async function preview(source: string): Promise<string> {
      const ctx = createMockContext({ errors: pixooPushImage.errors });
      await pixooPushImage.handler(pixooPushImage.input.parse({ source, push: false }), ctx);
      const [block] = getContentBlocks(ctx);
      const png = Buffer.from((block as { data: string }).data, 'base64');
      return createHash('sha256').update(png).digest('hex');
    }

    it('renders an https source while TMPDIR points at a missing directory', async () => {
      tmp = await isolateTmpdir();
      process.env['TMPDIR'] = path.join(tmp.dir, 'missing');
      const result = await withServedSources(sources, () =>
        runToolContract(pixooPushImage, { source: sources.png.url, push: false }),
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
            await runToolContract(pixooPushImage, { source: sources.png.url, push: false }),
            await runToolContract(pixooPushImage, { source: url, push: false }),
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

  describe('animated GIF and WebP sources push as animations', () => {
    const PLACEMENT = { size: 64, fit: 'contain', kernel: 'nearest' } as const;
    const GIF7_DELAYS = [100, 50, 200, 0, 10, 20, 30];

    let dir: string;
    /** Fixture files by name, written once for the block. */
    const files: Record<string, string> = {};
    /** Fixture bytes by name, for serving over https. */
    const bytes: Record<string, Uint8Array> = {};

    beforeAll(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixoo-push-animated-'));
      const still = new Uint8Array(canvasToPng(new Canvas(64).clear([0, 128, 255])));
      const gif3 = await animatedImage('gif', [100, 100, 100]);
      const fixtures: Record<string, [string, Uint8Array]> = {
        png: ['still.png', still],
        gif3: ['three.gif', gif3],
        gif7: ['seven.gif', await animatedImage('gif', GIF7_DELAYS)],
        gif100: ['hundred.gif', await animatedImage('gif', Array(100).fill(30))],
        gifZero: ['zero.gif', await animatedImage('gif', [0, 0, 0])],
        gifFast: ['fast.gif', await animatedImage('gif', [10, 0, 0])],
        gifSlow: ['slow.gif', await animatedImage('gif', [5000, 5000])],
        webp: ['anim.webp', await animatedImage('webp', [100, 50, 200, 20])],
        gifOne: ['one.gif', await animatedImage('gif', [70])],
        pngAsGif: ['still.gif', still],
        gifAsPng: ['animated.png', gif3],
        tiff: ['pyramid.tiff', await tiffPyramid()],
      };
      await Promise.all(
        Object.entries(fixtures).map(async ([name, [file, data]]) => {
          files[name] = path.join(dir, file);
          bytes[name] = data;
          await fs.writeFile(files[name]!, data);
        }),
      );
    });

    afterAll(async () => {
      await fs.rm(dir, { recursive: true, force: true });
    });

    beforeEach(() => {
      // TEST-NET-1 address: never routable. The device client is a fake regardless.
      process.env['PIXOO_IP'] = '192.0.2.1';
      resetServerConfig();
      initPixooService(fakeConfig, fakeStorage);
    });

    interface PushOutput {
      frames: number;
      pushed: boolean;
      sourceFrames: number;
      speed?: number;
    }

    /** Push `input` to a fake device; return the result, its output, preview, and the fake. */
    async function pushThrough(input: Record<string, unknown>) {
      const client = stubDeviceState();
      const result = await runToolContract(pixooPushImage, {
        push: true,
        ...input,
      } as z.input<typeof pixooPushImage.input>);
      expect(result.isError).toBeFalsy();
      const images = result.content.filter((block) => block.type === 'image');
      expect(images).toHaveLength(1);
      return {
        result,
        client,
        sc: result.structuredContent as unknown as PushOutput,
        preview: (images[0] as { data: string }).data,
      };
    }

    /** The frames `pushAnimation` received in its one call, and the speed it received. */
    function animationPush(client: ReturnType<typeof stubDeviceState>) {
      expect(client.pushAnimation).toHaveBeenCalledTimes(1);
      expect(client.push).not.toHaveBeenCalled();
      const [frames, speed] = client.pushAnimation.mock.calls[0] as [Canvas[], number];
      return { frames, speed };
    }

    it.each(['file', 'url'] as const)(
      'a 3-frame GIF from a %s pushes through pushAnimation with 3 frames, and the preview tiles all three',
      async (via) => {
        const url = 'https://images.test/animated/three.gif';
        const http = createFetchMock([
          { match: url, respond: () => new Response(new Uint8Array(bytes['gif3']!)) },
        ]);
        http.install();
        try {
          const { client, sc, preview } = await pushThrough({
            source: via === 'file' ? files['gif3'] : url,
          });
          const { frames, speed } = animationPush(client);
          expect(frames).toHaveLength(3);
          expect(speed).toBe(100);
          expect(sc).toMatchObject({ pushed: true, frames: 3, sourceFrames: 3, speed: 100 });

          const expected = await loadAnimation(files['gif3']!, { ...PLACEMENT, maxFrames: 40 });
          expect(frames.map(hashOf)).toEqual(expected.frames.map(hashOf));
          expect(new Set(frames.map(hashOf)).size).toBe(3);
          expect(preview).toBe((await buildContactSheet(expected.frames)).data);
        } finally {
          http.restore();
        }
      },
    );

    it('a 7-frame GIF with delays [100, 50, 200, 0, 10, 20, 30] pushes at 59 ms', async () => {
      const { client, sc } = await pushThrough({ source: files['gif7'] });
      const { frames, speed } = animationPush(client);
      expect(frames).toHaveLength(7);
      expect(speed).toBe(59);
      expect(sc).toMatchObject({ frames: 7, sourceFrames: 7, speed: 59 });
    });

    it('speed: 200 overrides the loop-length speed of the 7-frame GIF', async () => {
      const { client, sc } = await pushThrough({ source: files['gif7'], speed: 200 });
      expect(animationPush(client).speed).toBe(200);
      expect(sc.speed).toBe(200);
    });

    it('a 100-frame GIF at 30 ms per frame pushes 40 frames at 75 ms with sourceFrames: 100', async () => {
      const { client, sc } = await pushThrough({ source: files['gif100'] });
      const { frames, speed } = animationPush(client);
      expect(frames).toHaveLength(40);
      expect(speed).toBe(75);
      expect(sc).toMatchObject({ frames: 40, sourceFrames: 100, speed: 75 });
      // Sampled evenly from frame 0: source frames 0, 2, 5, … — never the first 40.
      const expected = await loadAnimation(files['gif100']!, { ...PLACEMENT, maxFrames: 40 });
      expect(frames.map(hashOf)).toEqual(expected.frames.map(hashOf));
    });

    it('an animated WebP pushes as an animation', async () => {
      const { client, sc } = await pushThrough({ source: files['webp'] });
      const { frames, speed } = animationPush(client);
      expect(frames).toHaveLength(4);
      // 370 ms over 4 frames.
      expect(speed).toBe(93);
      expect(sc).toMatchObject({ frames: 4, sourceFrames: 4, speed: 93 });
    });

    it('a GIF whose delays are all 0 pushes at 150 ms', async () => {
      const { client, sc } = await pushThrough({ source: files['gifZero'] });
      expect(animationPush(client).speed).toBe(150);
      expect(sc.speed).toBe(150);
    });

    it.each([
      ['a 10 ms loop over 3 frames clamps up to 10 ms', 'gifFast', 10],
      ['a 10 s loop over 2 frames clamps down to 2000 ms', 'gifSlow', 2000],
    ])('%s', async (_label, name, expected) => {
      const { client, sc } = await pushThrough({ source: files[name] });
      expect(animationPush(client).speed).toBe(expected);
      expect(sc.speed).toBe(expected);
    });

    it('an animated GIF saved under a .png name pushes as an animation', async () => {
      const { client, sc } = await pushThrough({ source: files['gifAsPng'] });
      expect(animationPush(client).frames).toHaveLength(3);
      expect(sc).toMatchObject({ frames: 3, sourceFrames: 3, speed: 100 });
    });

    it.each([
      ['a still PNG', () => files['png']!],
      ['a single-frame GIF', () => files['gifOne']!],
      ['a PNG saved under a .gif name', () => files['pngAsGif']!],
      ['a multi-page TIFF whose pages differ in size', () => files['tiff']!],
    ])(
      '%s pushes through pushFrame with the preview loadImage gives it, frames: 1, sourceFrames: 1, no speed',
      async (_label, source) => {
        const { client, sc, preview } = await pushThrough({ source: source() });
        expect(client.push).toHaveBeenCalledTimes(1);
        expect(client.pushAnimation).not.toHaveBeenCalled();
        const expected = await loadImage(source(), PLACEMENT);
        expect(hashOf(client.push.mock.calls[0]![0] as Canvas)).toBe(hashOf(expected));
        expect(preview).toBe(encodePreviewBlock(expected).data);
        expect(sc).toMatchObject({ frames: 1, sourceFrames: 1 });
        expect(sc).not.toHaveProperty('speed');
      },
    );

    it('a still ignores speed', async () => {
      const { client, sc } = await pushThrough({ source: files['png'], speed: 200 });
      expect(client.push).toHaveBeenCalledTimes(1);
      expect(client.pushAnimation).not.toHaveBeenCalled();
      expect(sc).not.toHaveProperty('speed');
    });

    describe('saved files', () => {
      afterEach(() => {
        delete process.env['PIXOO_OUTPUT_DIR'];
        resetServerConfig();
      });

      it.each([
        ['an animated source', 'gif3', 'gif'],
        ['a still', 'pngAsGif', 'png'],
      ] as const)('outputFiles holds a %s as a %s', async (_label, name, kind) => {
        const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixoo-push-animated-out-'));
        process.env['PIXOO_OUTPUT_DIR'] = outDir;
        resetServerConfig();
        try {
          const result = await runToolContract(pixooPushImage, {
            source: files[name]!,
            push: false,
          });
          const { outputFiles } = result.structuredContent as { outputFiles: string[] };
          expect(outputFiles).toHaveLength(1);
          expect(outputFiles[0]!.endsWith(`.${kind}`)).toBe(true);
          expect(await imageKind(outputFiles[0]!)).toBe(kind);
          expect(await listFiles(outDir)).toEqual(outputFiles);
        } finally {
          await fs.rm(outDir, { recursive: true, force: true });
        }
      });

      it('a failed pushAnimation keeps the GIF', async () => {
        const tmp = await isolateTmpdir();
        try {
          failDevicePush({ ok: false, kind: 'network', message: 'EHOSTUNREACH' });
          const result = await runToolContract(pixooPushImage, {
            source: files['gif3']!,
            push: true,
          });
          expectDeviceFailure(result, pixooPushImage.errors, 'device_unreachable', true);
          const kept = errorOutputFiles(result) as string[];
          expect(kept).toHaveLength(1);
          expect(await imageKind(kept[0]!)).toBe('gif');
          expect(kept[0]!.startsWith(tmp.dir)).toBe(true);
        } finally {
          tmp.restore();
          await fs.rm(tmp.dir, { recursive: true, force: true });
        }
      });
    });

    it.each([9, 2001, 12.5])('speed %s fails input validation as InvalidParams', async (speed) => {
      const client = stubDeviceState();
      const result = await runToolContract(pixooPushImage, {
        source: files['gif3']!,
        speed,
      } as z.input<typeof pixooPushImage.input>);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(result)).toContain('speed');
      expect(client.pushAnimation).not.toHaveBeenCalled();
    });

    it.each([10, 2000])('speed %i is accepted', async (speed) => {
      const { client, sc } = await pushThrough({ source: files['gif3'], speed });
      expect(animationPush(client).speed).toBe(speed);
      expect(sc.speed).toBe(speed);
    });

    it('format() renders frames, sourceFrames, and speed', () => {
      const animated = pixooPushImage.format!({
        pushed: true,
        frames: 40,
        sourceFrames: 100,
        speed: 75,
      });
      const text = (animated[0] as { text: string }).text;
      expect(text).toContain('**Frames:** 40 of 100 source frames');
      expect(text).toContain('**Speed:** 75 ms per frame');

      const still = (
        pixooPushImage.format!({ pushed: false, frames: 1, sourceFrames: 1 })[0] as {
          text: string;
        }
      ).text;
      expect(still).toContain('**Frames:** 1 of 1 source frame');
      expect(still).not.toContain('Speed');
    });
  });

  describe('a source that exists but does not decode fails as invalid_image', () => {
    let sources: ImageSources;

    beforeAll(async () => {
      sources = await writeImageSources();
    });

    it.each([
      ['a local non-image', 'notImage', 'file', NOT_IMAGE_REASON],
      ['a local truncated JPEG', 'truncatedJpeg', 'file', TRUNCATED_JPEG_REASON],
      ['an https non-image body', 'notImage', 'url', NOT_IMAGE_REASON],
      ['an https truncated JPEG', 'truncatedJpeg', 'url', TRUNCATED_JPEG_REASON],
    ] as const)('%s, naming only the source', async (_label, name, via, decoderReason) => {
      const source = sources[name][via];
      const result = await withServedSources(sources, () =>
        runToolContract(pixooPushImage, { source, push: false }),
      );
      expectInvalidImage(result, pixooPushImage.errors, source, decoderReason);
      expect(result.structuredContent).toMatchObject({ error: { data: { source } } });
    });

    it('fails before anything is pushed', async () => {
      const client = stubDeviceState();
      const result = await runToolContract(pixooPushImage, {
        source: sources.notImage.file,
        push: true,
      });
      expect(result.isError).toBe(true);
      expect(client.push).not.toHaveBeenCalled();
    });

    it.each([
      ['an unreachable https URL', UNREACHABLE_URL],
      ['a non-https URL', 'http://images.test/sources/art.png'],
    ])('%s still fails as asset_not_found, with the declared recovery', async (_label, source) => {
      const result = await withServedSources(sources, () =>
        runToolContract(pixooPushImage, { source, push: false }),
      );
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.NotFound,
          data: { reason: 'asset_not_found', url: source },
        },
      });
      expectForwardedRecovery(result, pixooPushImage.errors, 'asset_not_found');
    });

    it('a URL over the 10 MiB download cap fails as asset_not_found, with the declared recovery', async () => {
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
        const result = await runToolContract(pixooPushImage, { source: url, push: false });
        expectForwardedRecovery(result, pixooPushImage.errors, 'asset_not_found');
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
  });

  describe('finish reduces the image to a palette', () => {
    const PLACEMENT = { size: 64, fit: 'contain', kernel: 'nearest' } as const;
    const PALETTE = ['#000000', '#ffffff', '#ff8800'];
    const PALETTE_RGB = ['0,0,0', '255,255,255', '255,136,0'];

    let dir: string;
    /** A 96×96 noise PNG: thousands of colors. */
    let photo: string;
    /** A 64×32 gradient PNG, letterboxed under contain: its top and bottom 16 rows stay transparent. */
    let banner: string;
    /** A 4-frame animated WebP, 64 colors per frame, each frame its own blue level. */
    let animated: string;

    beforeAll(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixoo-push-finish-'));
      photo = (await writeImageSources()).png.file;
      const gradient = Buffer.alloc(64 * 32 * 3);
      for (let p = 0; p < 64 * 32; p++) {
        gradient[p * 3] = (p % 64) * 4;
        gradient[p * 3 + 1] = Math.floor(p / 64) * 8;
        gradient[p * 3 + 2] = 128;
      }
      banner = path.join(dir, 'banner.png');
      await sharp(gradient, { raw: { width: 64, height: 32, channels: 3 } })
        .png()
        .toFile(banner);
      animated = path.join(dir, 'animated.webp');
      await fs.writeFile(animated, await animatedImage('webp', [100, 100, 100, 100]));
    });

    afterAll(async () => {
      await fs.rm(dir, { recursive: true, force: true });
    });

    beforeEach(() => {
      // TEST-NET-1 address: never routable. The device client is a fake regardless.
      process.env['PIXOO_IP'] = '192.0.2.1';
      resetServerConfig();
      initPixooService(fakeConfig, fakeStorage);
    });

    /** Push `input`; return the result, the fake device, and the preview's base64. */
    async function pushWith(input: Record<string, unknown>) {
      const client = stubDeviceState();
      const result = await runToolContract(pixooPushImage, {
        push: true,
        ...input,
      } as z.input<typeof pixooPushImage.input>);
      const image = result.content.find((block) => block.type === 'image') as
        | { data: string }
        | undefined;
      return { result, client, preview: image?.data };
    }

    /** Distinct RGB of every visible pixel across `frames`, as `r,g,b`. */
    const colorsOf = (...frames: Canvas[]) =>
      new Set(frames.flatMap((frame) => inkColors(frame).map((rgb) => rgb.join(','))));

    /** Indices of every alpha-0 pixel. */
    const transparentPixels = (canvas: Canvas) =>
      Array.from({ length: canvas.width * canvas.height }, (_, p) => p).filter(
        (p) => canvas.buffer[p * 4 + 3] === 0,
      );

    it('finish: { colors: 8 } pushes a frame with at most 8 distinct opaque colors, and the preview is that frame', async () => {
      expect(colorsOf(await loadImage(photo, PLACEMENT)).size).toBeGreaterThan(8);

      const { result, client, preview } = await pushWith({ source: photo, finish: { colors: 8 } });
      expect(result.isError).toBeFalsy();
      expect(client.push).toHaveBeenCalledTimes(1);
      const frame = client.push.mock.calls[0]![0] as Canvas;
      expect(colorsOf(frame).size).toBeLessThanOrEqual(8);
      expect(colorsOf(frame).size).toBeGreaterThan(1);
      expect(preview).toBe(encodePreviewBlock(frame).data);
    });

    it.each(['none', 'bayer4', 'floyd-steinberg'] as const)(
      'finish: { palette: [#000000, #ffffff, #ff8800] } under dither %s: every opaque pixel is a palette color, every transparent pixel stays transparent',
      async (dither) => {
        const { result, client, preview } = await pushWith({
          source: banner,
          finish: { palette: PALETTE, dither },
        });
        expect(result.isError).toBeFalsy();
        const frame = client.push.mock.calls[0]![0] as Canvas;
        expect([...colorsOf(frame)].every((rgb) => PALETTE_RGB.includes(rgb))).toBe(true);
        const unfinished = await loadImage(banner, PLACEMENT);
        expect(transparentPixels(unfinished)).toHaveLength(64 * 32);
        expect(transparentPixels(frame)).toEqual(transparentPixels(unfinished));
        expect(preview).toBe(encodePreviewBlock(frame).data);
      },
    );

    it('an animated source with finish: { colors: 4 } pushes frames whose opaque pixels together hold at most 4 colors', async () => {
      const unfinished = await loadAnimation(animated, { ...PLACEMENT, maxFrames: 40 });
      expect(colorsOf(...unfinished.frames).size).toBeGreaterThan(4);

      const { result, client, preview } = await pushWith({
        source: animated,
        finish: { colors: 4 },
      });
      expect(result.isError).toBeFalsy();
      const [frames] = client.pushAnimation.mock.calls[0] as [Canvas[], number];
      expect(frames).toHaveLength(4);
      expect(colorsOf(...frames).size).toBeLessThanOrEqual(4);
      expect(preview).toBe((await buildContactSheet(frames)).data);
    });

    it.each<[string, Record<string, unknown>, string]>([
      ['both colors and palette', { colors: 8, palette: PALETTE }, 'finish: Unrecognized key'],
      ['neither colors nor palette', {}, 'finish: colors: '],
      ['only a dither', { dither: 'bayer4' }, 'finish: colors: '],
      ['colors 1', { colors: 1 }, 'finish.colors: Too small'],
      ['colors 257', { colors: 257 }, 'finish.colors: Too big'],
      ['colors 8.5', { colors: 8.5 }, 'finish: colors: Invalid input: expected int'],
      ['an empty palette', { palette: [] }, 'finish.palette: Too small'],
      [
        'a 257-entry palette',
        { palette: Array(257).fill('#000000') },
        'finish: colors: Invalid input: expected number, received undefined; Unrecognized key: "palette" or palette: Too big',
      ],
      ['an unknown dither', { colors: 8, dither: 'sierra' }, 'finish: dither: Invalid option'],
    ])('%s fails input validation (-32602) naming finish', async (_label, finish, named) => {
      const { result, client } = await pushWith({ source: photo, finish });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: -32602, data: { reason: 'invalid_arguments' } },
      });
      expect(resultText(result)).toContain(named);
      expect(client.push).not.toHaveBeenCalled();
    });

    it.each<[string, Record<string, unknown>]>([
      ['colors 2', { colors: 2 }],
      ['colors 256', { colors: 256 }],
      ['a 1-entry palette', { palette: ['orange'] }],
      ['a 256-entry palette', { palette: Array(256).fill('#123456') }],
    ])('%s is accepted', async (_label, finish) => {
      const { result, client } = await pushWith({ source: photo, finish });
      expect(result.isError).toBeFalsy();
      expect(client.push).toHaveBeenCalledTimes(1);
    });

    it('invalid_color is declared as InvalidParams', () => {
      const declared = pixooPushImage.errors?.find((entry) => entry.reason === 'invalid_color');
      expect(declared?.code).toBe(JsonRpcErrorCode.InvalidParams);
    });

    it.each(['#zzzzzz', 'not-a-color', ...PROTOTYPE_NAME_CASES])(
      'a palette entry %j fails as invalid_color before anything is pushed',
      async (entry) => {
        const { result, client } = await pushWith({
          source: photo,
          finish: { palette: ['#000000', entry] },
        });
        expectInvalidColor(result, pixooPushImage.errors, entry);
        expect(resultText(result)).toContain('finish.palette');
        expect(client.push).not.toHaveBeenCalled();
      },
    );
  });

  describe('a JPEG carrying an EXIF orientation pushes upright', () => {
    let dir: string;
    /**
     * A 64×32 JPEG stored with its left half red and its right half blue, tagged EXIF
     * orientation 6 (rotate 90° clockwise to display): upright, it is 32×64, red over blue.
     */
    let rotated: string;

    beforeAll(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixoo-push-exif-'));
      const stored = Buffer.alloc(64 * 32 * 3);
      for (let p = 0; p < 64 * 32; p++) {
        const red = p % 64 < 32;
        stored[p * 3] = red ? 255 : 0;
        stored[p * 3 + 2] = red ? 0 : 255;
      }
      rotated = path.join(dir, 'rotated.jpg');
      await sharp(stored, { raw: { width: 64, height: 32, channels: 3 } })
        .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
        .withMetadata({ orientation: 6 })
        .toFile(rotated);
    });

    afterAll(async () => {
      await fs.rm(dir, { recursive: true, force: true });
    });

    beforeEach(() => {
      // TEST-NET-1 address: never routable. The device client is a fake regardless.
      process.env['PIXOO_IP'] = '192.0.2.1';
      resetServerConfig();
      initPixooService(fakeConfig, fakeStorage);
    });

    /**
     * A 64×64 image as one string per row, read through `rgbaAt`: r red, b blue, . empty
     * (transparent in the frame, black in the RGB preview), ? anything else.
     */
    function colorMap(rgbaAt: (x: number, y: number) => ArrayLike<number>): string[] {
      return Array.from({ length: 64 }, (_, y) =>
        Array.from({ length: 64 }, (_, x) => {
          const px = rgbaAt(x, y);
          const [r, g, b, a] = [px[0] ?? 0, px[1] ?? 0, px[2] ?? 0, px[3] ?? 0];
          if (a === 0 || (r < 60 && g < 60 && b < 60)) return '.';
          if (r > 200 && g < 60 && b < 60) return 'r';
          if (b > 200 && r < 60 && g < 60) return 'b';
          return '?';
        }).join(''),
      );
    }

    it('orientation 6: the pushed frame and its preview hold the upright 32×64 image, red over blue, centered', async () => {
      expect((await sharp(rotated).metadata()).orientation).toBe(6);
      // contain places the upright 32×64 image at 1:1 in columns 16–47.
      const upright = Array.from(
        { length: 64 },
        (_, y) => `${'.'.repeat(16)}${(y < 32 ? 'r' : 'b').repeat(32)}${'.'.repeat(16)}`,
      );

      const client = stubDeviceState();
      const result = await runToolContract(pixooPushImage, { source: rotated, push: true });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ pushed: true, frames: 1, sourceFrames: 1 });
      expect(client.push).toHaveBeenCalledTimes(1);
      const frame = client.push.mock.calls[0]![0] as Canvas;
      expect(colorMap((x, y) => frame.getPixelRgba(x, y))).toEqual(upright);

      // The preview is the frame at 8×: read each 8×8 cell at its center.
      const images = result.content.filter((block) => block.type === 'image');
      expect(images).toHaveLength(1);
      const { data, info } = await sharp(
        Buffer.from((images[0] as { data: string }).data, 'base64'),
      )
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect([info.width, info.height]).toEqual([512, 512]);
      const cellCenter = (x: number, y: number) => {
        const i = ((y * 8 + 4) * 512 + x * 8 + 4) * 4;
        return data.subarray(i, i + 4);
      };
      expect(colorMap(cellCenter)).toEqual(upright);
    });
  });

  describe('a WebP carrying an EXIF orientation pushes upright', () => {
    /** Every color the fixtures draw, by the letter a frame is read back in. */
    const COLORS: Record<string, readonly [number, number, number]> = {
      r: [255, 0, 0],
      b: [0, 0, 255],
      g: [0, 255, 0],
      y: [255, 255, 0],
      m: [255, 0, 255],
      c: [0, 255, 255],
      w: [255, 255, 255],
      o: [255, 128, 0],
    };
    const LETTER_OF = new Map(
      Object.entries(COLORS).map(([letter, rgb]) => [rgb.join(','), letter]),
    );
    // Four distinct quadrants per frame expose reflections as well as quarter turns.
    const ANIMATION = ['rbgy', 'mcwo', 'yrbg', 'omcw'];
    const DELAYS = [30, 60, 90, 120];

    let dir: string;
    const files: Record<string, string> = {};

    const opaque = (letter: string) => [...COLORS[letter]!, 255];

    /** A 64×32 frame in reading order. By default the bottom half repeats the top. */
    function split(
      left: number[],
      right: number[],
      lowerLeft = left,
      lowerRight = right,
    ): Promise<Buffer> {
      const px = Buffer.alloc(64 * 32 * 4);
      for (let y = 0; y < 32; y++) {
        const start = y * 64 * 4;
        px.fill(Buffer.from(y < 16 ? left : lowerLeft), start, start + 32 * 4);
        px.fill(Buffer.from(y < 16 ? right : lowerRight), start + 32 * 4, start + 64 * 4);
      }
      return sharp(px, { raw: { width: 64, height: 32, channels: 4 } })
        .png()
        .toBuffer();
    }

    /** A 64×64 frame as one string per row: a color's letter, `.` transparent, `?` else. */
    function rows(frame: Canvas): string[] {
      return Array.from({ length: 64 }, (_, y) =>
        Array.from({ length: 64 }, (_, x) => {
          const [r, g, b, a] = frame.getPixelRgba(x, y);
          return a === 0 ? '.' : (LETTER_OF.get(`${r},${g},${b}`) ?? '?');
        }).join(''),
      );
    }

    // Each digit gives a source quadrant for the upright image, in reading order.
    function upright(frame: string, order: string, portrait: boolean) {
      const halfWidth = portrait ? 16 : 32;
      const margin = '.'.repeat(32 - halfWidth);
      const corners = [...order].map((index) => frame[Number(index)]!);
      return Array.from({ length: 64 }, (_, y) => {
        if (!portrait && (y < 16 || y >= 48)) return '.'.repeat(64);
        const i = y < 32 ? 0 : 2;
        return `${margin}${corners[i]!.repeat(halfWidth)}${corners[i + 1]!.repeat(halfWidth)}${margin}`;
      });
    }

    beforeAll(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixoo-push-webp-exif-'));
      const frames = await Promise.all(
        ANIMATION.map(([a, b, c, d]) => split(opaque(a!), opaque(b!), opaque(c!), opaque(d!))),
      );
      const animation = () =>
        sharp(frames, { join: { animated: true } }).webp({ lossless: true, delay: DELAYS });
      // Frames 0 and 1 differ only in the color under full transparency, which the encoder
      // drops, so they decode identical: a re-encode of the file merges them into one.
      const repeat = await Promise.all([
        split(opaque('r'), [0, 0, 0, 0]),
        split(opaque('r'), [0, 255, 0, 0]),
        split(opaque('b'), [0, 0, 0, 0]),
      ]);
      const repeated = () =>
        sharp(repeat, { join: { animated: true } }).webp({ lossless: true, delay: [30, 60, 90] });
      const still = await split(opaque('r'), opaque('b'));
      const fixtures: Record<string, Promise<Buffer>> = {
        repeat6: repeated().withMetadata({ orientation: 6 }).toBuffer(),
        still6: sharp(still).webp({ lossless: true }).withMetadata({ orientation: 6 }).toBuffer(),
        repeatUntagged: repeated().toBuffer(),
        repeat1: repeated().withMetadata({ orientation: 1 }).toBuffer(),
      };
      for (let orientation = 1; orientation <= 8; orientation++) {
        fixtures[`o${orientation}`] = animation().withMetadata({ orientation }).toBuffer();
      }
      await Promise.all(
        Object.entries(fixtures).map(async ([name, data]) => {
          files[name] = path.join(dir, `${name}.webp`);
          await fs.writeFile(files[name]!, await data);
        }),
      );
    });

    afterAll(async () => {
      await fs.rm(dir, { recursive: true, force: true });
    });

    beforeEach(() => {
      // TEST-NET-1 address: never routable. The device client is a fake regardless.
      process.env['PIXOO_IP'] = '192.0.2.1';
      resetServerConfig();
      initPixooService(fakeConfig, fakeStorage);
    });

    it.each([
      [1, '0123'],
      [2, '1032'],
      [3, '3210'],
      [4, '2301'],
      [5, '0213'],
      [6, '2031'],
      [7, '3120'],
      [8, '1302'],
    ] as const)(
      'orientation %i turns each frame upright in source order at one speed for the loop',
      async (orientation, order) => {
        const source = files[`o${orientation}`]!;
        expect(await sharp(source).metadata()).toMatchObject({
          pages: 4,
          orientation,
          delay: DELAYS,
        });
        const client = stubDeviceState();

        const result = await runToolContract(pixooPushImage, { source, push: true });

        expect(result.isError).toBeFalsy();
        // 300 ms over 4 frames.
        expect(result.structuredContent).toMatchObject({
          pushed: true,
          frames: 4,
          sourceFrames: 4,
          speed: 75,
        });
        expect(client.pushAnimation).toHaveBeenCalledTimes(1);
        const [frames] = client.pushAnimation.mock.calls[0] as [Canvas[]];
        expect(frames.map(rows)).toEqual(
          ANIMATION.map((frame) => upright(frame, order, orientation >= 5)),
        );
        expect(client.pushAnimation.mock.calls[0]![1]).toBe(75);
        expect(resultText(result)).toContain('**Speed:** 75 ms per frame');
        expect(result.content).toContainEqual(await buildContactSheet(frames));
      },
    );

    it('samples an oriented https animation by content and applies the requested speed', async () => {
      const client = stubDeviceState();
      const source = 'https://images.test/rotated.png';
      const bytes = await fs.readFile(files['o6']!);
      const http = createFetchMock([{ match: source, respond: () => new Response(bytes) }]);
      http.install();
      try {
        const result = await runToolContract(pixooPushImage, { source, maxFrames: 2, speed: 200 });
        expect(result.structuredContent).toMatchObject({
          pushed: true,
          frames: 2,
          sourceFrames: 4,
          speed: 200,
        });
        expect(resultText(result)).toContain('**Frames:** 2 of 4 source frames');
        const [frames, speed] = client.pushAnimation.mock.calls[0] as [Canvas[], number];
        expect(speed).toBe(200);
        expect(frames.map(rows)).toEqual([
          upright('rbgy', '2031', true),
          upright('yrbg', '2031', true),
        ]);
      } finally {
        http.restore();
      }
    });

    it('a still tagged orientation 6 pushes upright: 32×64, red over blue, centered', async () => {
      expect(await sharp(files['still6']!).metadata()).toMatchObject({ orientation: 6 });
      const client = stubDeviceState();

      const result = await runToolContract(pixooPushImage, {
        source: files['still6']!,
        push: true,
      });

      expect(result.structuredContent).toMatchObject({ pushed: true, frames: 1, sourceFrames: 1 });
      expect(client.push).toHaveBeenCalledTimes(1);
      expect(rows(client.push.mock.calls[0]![0] as Canvas)).toEqual(
        Array.from(
          { length: 64 },
          (_, y) => `${'.'.repeat(16)}${(y < 32 ? 'r' : 'b').repeat(32)}${'.'.repeat(16)}`,
        ),
      );
    });

    it.each([
      ['no orientation tag', 'repeatUntagged'],
      ['orientation 1', 'repeat1'],
      ['orientation 6', 'repeat6'],
    ])(
      'an animation with %s pushes the frames the decoder reads, a repeated frame included',
      async (_label, name) => {
        const source = files[name]!;
        const decoded = await loadAnimation(source, {
          size: 64,
          fit: 'contain',
          kernel: 'nearest',
          maxFrames: 40,
        });
        expect(decoded.sourceFrames).toBe(3);
        expect(hashOf(decoded.frames[0]!)).toBe(hashOf(decoded.frames[1]!));
        const client = stubDeviceState();

        const result = await runToolContract(pixooPushImage, { source, push: true });

        // 180 ms over 3 frames.
        expect(result.structuredContent).toMatchObject({
          pushed: true,
          frames: 3,
          sourceFrames: 3,
          speed: 60,
        });
        const [frames] = client.pushAnimation.mock.calls[0] as [Canvas[]];
        expect(frames.map(hashOf)).toEqual(decoded.frames.map(hashOf));
      },
    );
  });

  it('format() returns text block containing Pushed status', () => {
    const output = { pushed: false, frames: 1, sourceFrames: 1 };
    const blocks = pixooPushImage.format!(output);
    expect(blocks.length).toBeGreaterThan(0);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('Pushed');
  });

  it('format() mentions Saved when outputFiles present', () => {
    const output = { pushed: false, frames: 1, sourceFrames: 1, outputFiles: ['/tmp/out.png'] };
    const blocks = pixooPushImage.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('Saved');
    expect(text).toContain('/tmp/out.png');
  });
});

/**
 * An `n`-frame 64-px GIF at 100 ms per frame. Every frame holds a 4,096-color gradient
 * whose blue channel shifts from frame to frame, so the frames share few colors.
 */
async function gradientGif(n: number): Promise<Uint8Array> {
  const side = 64;
  const raw = Buffer.alloc(side * side * 4 * n);
  for (let k = 0; k < n; k++) {
    for (let p = 0; p < side * side; p++) {
      const i = (k * side * side + p) * 4;
      raw[i] = (p % side) * 4;
      raw[i + 1] = Math.floor(p / side) * 4;
      raw[i + 2] = (k * 53) & 255;
      raw[i + 3] = 255;
    }
  }
  const gif = sharp(raw, {
    raw: { width: side, height: side * n, channels: 4, pageHeight: side },
  }).gif({ delay: Array(n).fill(100), loop: 0, effort: 1 });
  return new Uint8Array(await gif.toBuffer());
}

/** Frame count, frame size, and distinct opaque colors across every frame of a GIF. */
async function gifContents(gif: string | Uint8Array) {
  const image = sharp(gif, { animated: true });
  const { pages, width, pageHeight } = await image.metadata();
  const raw = await image.ensureAlpha().raw().toBuffer();
  const colors = new Set<number>();
  for (let i = 0; i < raw.length; i += 4) {
    if (raw[i + 3]! > 0) colors.add((raw[i]! << 16) | (raw[i + 1]! << 8) | raw[i + 2]!);
  }
  return { frames: pages, width, height: pageHeight, colors: colors.size };
}

describe('pixooPushImage — maxFrames', () => {
  let dir: string;
  let gif50: string;
  let gif800: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixoo-push-maxframes-'));
    gif50 = path.join(dir, 'fifty.gif');
    gif800 = path.join(dir, 'eight-hundred.gif');
    await fs.writeFile(gif50, await gradientGif(50));
    await fs.writeFile(gif800, await gradientGif(800));
  }, 60_000);

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    resetServerConfig();
    process.env['PIXOO_SIZE'] = '64';
    process.env['PIXOO_PUSH_MIN_INTERVAL_MS'] = '0';
    // The fake device downloads a GIF play from the listener routed to it: loopback.
    process.env['PIXOO_IP'] = '127.0.0.1';
    initPixooService(fakeConfig, fakeStorage);
  });

  afterEach(() => {
    delete process.env['PIXOO_IP'];
    delete process.env['PIXOO_SIZE'];
    delete process.env['PIXOO_PUSH_MIN_INTERVAL_MS'];
    delete process.env['PIXOO_OUTPUT_DIR'];
    resetServerConfig();
  });

  function run(input: Record<string, unknown>) {
    return runToolContract(pixooPushImage, input as z.input<typeof pixooPushImage.input>);
  }

  it('without maxFrames, a 50-frame GIF samples to 40 frames pushed frame by frame', async () => {
    const client = stubDeviceState();
    const result = await run({ source: gif50, push: true });

    expect(result.structuredContent).toMatchObject({
      pushed: true,
      frames: 40,
      sourceFrames: 50,
      speed: 125,
    });
    expect(client.pushAnimation).toHaveBeenCalledOnce();
    expect(client.pushAnimation.mock.calls[0]?.[0]).toHaveLength(40);
    expect(client.playGifUrl).not.toHaveBeenCalled();
  });

  it('maxFrames: 50 plays all 50 frames as one GIF the device downloads', async () => {
    const client = stubDeviceState();
    const result = await run({ source: gif50, maxFrames: 50, push: true });

    expect(result.structuredContent).toMatchObject({
      pushed: true,
      frames: 50,
      sourceFrames: 50,
      speed: 100,
    });
    expect(resultText(result)).toContain('**Frames:** 50 of 50 source frames');
    expect(client.playGifUrl).toHaveBeenCalledOnce();
    expect(client.pushAnimation).not.toHaveBeenCalled();
    const [downloaded] = await Promise.all(client.downloads);
    expect(await gifContents(downloaded!)).toMatchObject({ frames: 50, width: 64, height: 64 });
  });

  it('maxFrames: 1 on an animated source pushes its first frame as a still', async () => {
    const client = stubDeviceState();
    const result = await run({ source: gif50, maxFrames: 1, push: true });

    expect(result.structuredContent).toMatchObject({ pushed: true, frames: 1, sourceFrames: 50 });
    expect(result.structuredContent).not.toHaveProperty('speed');
    expect(client.push).toHaveBeenCalledOnce();
    expect(client.pushAnimation).not.toHaveBeenCalled();
  });

  it.each([801, 0, 12.5])('maxFrames: %s fails input validation (-32602)', async (maxFrames) => {
    const client = stubDeviceState();
    const result = await run({ source: gif50, maxFrames });

    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
    });
    expect(resultText(result)).toContain('maxFrames');
    expect(client.pushAnimation).not.toHaveBeenCalled();
    expect(client.playGifUrl).not.toHaveBeenCalled();
  });

  it('50 frames preview as a 460×460 sheet of 49 tiles', async () => {
    const result = await run({ source: gif50, maxFrames: 50, push: false });
    const images = result.content.filter((block) => block.type === 'image');
    expect(images).toHaveLength(1);
    const { width, height } = await sharp(
      Buffer.from((images[0] as { data: string }).data, 'base64'),
    ).metadata();
    expect([width, height]).toEqual([460, 460]);
  });

  it('maxFrames: 800 with finish colors 4 returns 800 frames holding at most 4 colors in all', async () => {
    const outDir = path.join(dir, 'out');
    process.env['PIXOO_OUTPUT_DIR'] = outDir;
    resetServerConfig();

    const result = await run({
      source: gif800,
      maxFrames: 800,
      finish: { colors: 4 },
      push: false,
    });

    expect(result.structuredContent).toMatchObject({ frames: 800, sourceFrames: 800 });
    const source = await gifContents(gif800);
    expect(source.frames).toBe(800);
    expect(source.colors).toBeGreaterThan(4);
    const { outputFiles } = result.structuredContent as { outputFiles: string[] };
    expect(outputFiles).toHaveLength(1);
    const saved = await gifContents(outputFiles[0]!);
    expect(saved).toMatchObject({ frames: 800, width: 64, height: 64 });
    expect(saved.colors).toBeLessThanOrEqual(4);
  }, 60_000);

  it('tools/list advertises maxFrames as 1–800, default 40', () => {
    const schema = z.toJSONSchema(pixooPushImage.input) as unknown as {
      properties: { maxFrames: { minimum: number; maximum: number; default: number } };
    };
    expect(schema.properties.maxFrames).toMatchObject({ minimum: 1, maximum: 800, default: 40 });
  });
});
