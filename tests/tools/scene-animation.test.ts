/**
 * @fileoverview Scene timing, widget pixels and layout through the compose contract.
 * @module tests/tools/scene-animation.test
 */
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { Canvas } from '@cyanheads/pixoo-toolkit';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { pixooComposeScene } from '@/mcp-server/tools/definitions/pixoo-compose-scene.tool.js';
import { sceneImage } from '@/renderer/scene-image.js';
import { renderScene, type SceneElement } from '@/renderer/scene-renderer.js';
import { resultText } from '../helpers/device-failure.js';
import { animatedImage } from '../helpers/image-sources.js';

type Elements = z.input<typeof pixooComposeScene.input>['elements'];
const rect = { type: 'rect', x: 5, y: 5, w: 4, h: 4, color: 'white' } as const;
const spark = { type: 'sparkline', x: 0, y: 0, w: 64, h: 20, kind: 'bar' } as const;

function compose(elements: Elements, frames = 1, speed = 150) {
  return runToolContract(pixooComposeScene, {
    background: 'black',
    push: false,
    elements,
    frames,
    speed,
  });
}

function render(elements: SceneElement[], count = 1) {
  return renderScene('black', elements, count, createMockContext(), 64);
}

async function preview(elements: Elements) {
  const result = await compose(elements);
  expect(result.structuredContent).toMatchObject({ frames: 1, pushed: false });
  const image = result.content.find((b) => b.type === 'image');
  const data = await sharp(Buffer.from(image!.data, 'base64'))
    .resize(64, 64, { kernel: 'nearest' })
    .removeAlpha()
    .raw()
    .toBuffer();
  return (x: number, y: number) => [...data.subarray((64 * y + x) * 3, (64 * y + x + 1) * 3)];
}

it('preserves evenly spaced bars, ragged hex art and jumps at equal indices', async () => {
  const pixel = await preview([
    { ...spark, w: 4, h: 2, data: [0, 1] },
    { type: 'bitmap', x: 4, y: 0, palette: Array(16).fill('blue'), rows: ['a.F', ' 0'] },
  ]);
  expect([0, 1, 2, 3, 4, 5, 6].map((x) => pixel(x, 0))).toEqual([
    [0, 0, 0],
    [0, 0, 0],
    [100, 200, 255],
    [0, 0, 0],
    [0, 0, 255],
    [0, 0, 0],
    [0, 0, 255],
  ]);
  expect(pixel(0, 1)).toEqual([100, 200, 255]);
  expect(pixel(4, 1)).toEqual([0, 0, 0]);
  const { frames } = await render(
    [
      {
        ...rect,
        animate: {
          dx: [
            [2, 10],
            [2, 30],
          ],
        },
      },
    ],
    5,
  );
  expect(frames.map((f) => f.getPixel(15, 5)[0])).toEqual([255, 255, 255, 0, 0]);
  expect(frames.map((f) => f.getPixel(35, 5)[0])).toEqual([0, 0, 0, 255, 255]);
});

it('keeps the first source image, even with zero first delay, on a still scene', async () => {
  const source = join(tmpdir(), 'still.png');
  await writeFile(source, await animatedImage('gif', [0, 50, 100]));
  const pixel = await preview([{ type: 'image', source }]);
  expect(pixel(0, 0)).toEqual([0, 0, 0]);
  expect(pixel(63, 63)).toEqual([224, 224, 0]);
});

it.each([24, 33, 48, 64, 70, 401])('spreads %i bars over the box without spilling', async (n) => {
  const pixel = await preview([
    { ...spark, data: Array.from({ length: n }, (_, i) => (i === 0 ? 20 : 0)) },
  ]);
  expect(pixel(0, 0)).toEqual([100, 200, 255]);
  expect(pixel(n === 24 ? 62 : 63, 19)).toEqual([100, 200, 255]);
  if (n > 32) expect(Array.from({ length: 64 }, (_, x) => pixel(x, 19)[0])).not.toContain(0);
});

it.each(['2', '#', 'G', 'x', '💜'])(
  'rejects bitmap cell %s with coordinates and palette size',
  async (ch) => {
    const result = await compose([
      rect,
      { type: 'bitmap', x: 0, y: 0, palette: ['red', 'green'], rows: ['0', '1.' + ch] },
    ]);
    for (const detail of ['elements.1.rows.1', 'column 2', ch, '2-color']) {
      expect(result.structuredContent).toMatchObject({
        error: {
          code: -32602,
          data: {
            reason: 'invalid_arguments',
            recovery: { hint: expect.stringContaining(detail) },
          },
        },
      });
      expect(resultText(result)).toContain(detail);
    }
  },
);

it('allows empty transparent art but rejects indexed cells with no palette', async () => {
  const empty = { type: 'bitmap', x: 0, y: 0, palette: [] } as const;
  expect(
    (await compose([{ ...empty, palette: [], rows: ['. ', ''] }])).structuredContent,
  ).toMatchObject({ frames: 1 });
  expect(resultText(await compose([{ ...empty, palette: [], rows: ['0'] }]))).toContain(
    'empty palette',
  );
});

it.each(['blink', 'float', 'drift', 'pulse', 'twinkle'] as const)(
  'rejects invalid periods for %s',
  async (name) => {
    const result = await compose([{ ...rect, effect: { name, period: name === 'blink' ? 1 : 0 } }]);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: -32602,
        data: {
          reason: 'invalid_arguments',
          recovery: { hint: expect.stringContaining('elements.0.effect.period') },
        },
      },
    });
    expect(resultText(result)).toContain('elements.0.effect.period');
  },
);

it('supports offsets for blink and leaves the four nonperiodic effects alone', async () => {
  const { frames } = await render(
    [{ ...rect, effect: { name: 'blink', period: 4, phase: 0.5 } }],
    8,
  );
  expect(frames.map((f) => f.getPixel(5, 5)[0])).toEqual([0, 0, 255, 255, 0, 0, 255, 255]);
  for (const name of ['scroll-left', 'scroll-right', 'fade-in', 'fade-out'] as const)
    expect(
      pixooComposeScene.input.safeParse({
        background: 'black',
        elements: [{ ...rect, effect: { name, period: 0 } }],
      }).success,
    ).toBe(true);
});

it('orders all tracks stably before both drawing and checking visibility', async () => {
  const reversed: Elements = [
    {
      ...rect,
      animate: {
        dx: [
          [4, 20],
          [0, '0'],
        ],
        dy: [
          [4, 4],
          [0, 0],
        ],
        opacity: [
          [4, 100],
          [0, 0],
        ],
        visible: [
          [4, true],
          [0, false],
        ],
        color: [
          [4, 'blue'],
          [0, 'red'],
        ],
      },
    },
  ];
  const result = await compose(reversed, 5);
  expect(result.structuredContent).toMatchObject({
    layout: [{ element: 0, box: { x: 15, y: 7 } }],
  });
  expect(resultText(result)).toContain('rect @ (15,7)');
  expect(resultText(await compose(reversed))).toContain('not drawn');
  const { frames } = await render(
    [
      {
        ...rect,
        animate: {
          dx: [
            [4, 20],
            [0, 0],
          ],
          dy: [
            [4, 4],
            [0, 0],
          ],
          opacity: [
            [4, 100],
            [0, 0],
          ],
          visible: [
            [4, true],
            [0, false],
          ],
          color: [
            [4, 'blue'],
            [0, 'red'],
          ],
        },
      },
    ],
    5,
  );
  expect(frames[2]!.getPixel(15, 7)).toEqual([64, 0, 64]);
  expect(frames[4]!.getPixel(25, 9)).toEqual([0, 0, 255]);
});

it('reports first drawn boxes in input order and joins notices once', async () => {
  const result = await compose(
    [
      {
        type: 'text',
        text: 'TEMPERATURE 72F',
        x: 4,
        y: 60,
        animate: {
          visible: [
            [0, false],
            [4, true],
          ],
        },
      },
      rect,
      { ...rect, visible: false },
      { ...rect, opacity: 0 },
      {
        ...rect,
        animate: {
          opacity: [
            [0, 0],
            [2, 100],
          ],
          dx: [
            [0, 0],
            [2, 10],
          ],
        },
      },
    ],
    8,
  );
  expect(result.structuredContent).toMatchObject({
    layout: [
      { element: 0, fits: false },
      { element: 1, fits: true },
      { element: 4, box: { x: 10 } },
    ],
    notice: expect.stringMatching(/element 2.*element 3/),
  });
  expect(resultText(result)).toContain('text @ (4,60) 89×7 fits:false');
  expect(resultText(result)).toMatch(/element 2.*element 3/);
});

it('includes overflowing progress labels horizontally and vertically', async () => {
  const bar = { type: 'progress', x: 0, y: 20, w: 20, h: 7, value: 5, max: 10 } as const;
  const result = await compose([
    { ...bar, label: 'DOWNLOADING NOW' },
    { ...bar, h: 1, dx: 2, dy: 3, label: 'OK' },
    bar,
  ]);
  expect(result.structuredContent).toMatchObject({
    layout: [
      { box: { x: -19, y: 20, w: 59, h: 7 }, fits: false },
      { box: { x: 2, y: 21, w: 20, h: 5 }, fits: true },
      { box: { x: 0, y: 20, w: 20, h: 7 }, fits: true },
    ],
  });
  expect(resultText(result)).toContain('progress @ (-19,20) 59×7 fits:false');
});

it('describes sprite output cells and local paths without implying a frame sheet', async () => {
  const result = await compose([
    { type: 'sprite', path: 'https://images.test/grid.png', cols: 4, rows: 1 },
  ]);
  expect(result.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'asset_not_found',
        recovery: { hint: expect.stringContaining('Sprites take an absolute local path') },
      },
    },
  });
  expect(resultText(result)).not.toMatch(/sprite sheet/i);
});

it.each(['line', 'bar'] as const)('clips %s to fixed bounds once per element', async (kind) => {
  const chart = { ...spark, kind, min: 0, max: 100, data: [-10, 20, 50, 110] };
  const result = await compose([chart, { ...chart, y: 20, data: [0, 100] }], 4);
  expect(result.structuredContent).toMatchObject({
    notice: expect.stringMatching(/element 0.*2 values/i),
  });
  expect(resultText(result)).toMatch(/element 0.*2 values/i);
  expect(resultText(result)).not.toMatch(/element 1/i);
  const pixel = await preview([chart]);
  expect(pixel(0, 19)).toEqual([100, 200, 255]);
  expect(pixel(kind === 'line' ? 63 : 62, 0)).toEqual([100, 200, 255]);
  expect(pixel(kind === 'line' ? 42 : 32, 9)).toEqual(
    kind === 'line' ? [100, 200, 255] : [0, 0, 0],
  );
  for (const bounds of [{ min: 120 }, { max: -20 }]) {
    const edge = await preview([{ ...spark, kind, ...bounds, data: chart.data }]);
    expect(edge(0, 'min' in bounds ? 19 : 0)).toEqual([100, 200, 255]);
  }
  for (const max of [0, -1]) {
    const bad = await compose([{ ...chart, max }]);
    expect(resultText(bad)).toContain('elements.0.max');
    expect(bad.structuredContent).toMatchObject({
      error: { code: -32602, data: { reason: 'invalid_arguments' } },
    });
  }
});

it.each(['gif', 'webp'] as const)(
  'plays %s at scene time, preserving source delays, looping and placement',
  async (format) => {
    const source = join(tmpdir(), format + '.png');
    await writeFile(source, await animatedImage(format, [100, 50, 200, 50]));
    const el = { type: 'image', source, x: 3, y: 2, w: 8, h: 8 } as const;
    const partial = await compose([el], 2, 100);
    expect(partial.structuredContent).toMatchObject({
      notice: expect.stringMatching(/element 0.*4 frames/i),
    });
    expect(resultText(partial)).toMatch(/element 0.*4 frames/i);
    expect(resultText(await compose([el]))).toContain('element 0');
    const result = await compose([el], 4, 100);
    expect(result.structuredContent).not.toHaveProperty('notice');
    const image = result.content.find((b) => b.type === 'image');
    const data = await sharp(Buffer.from(image!.data, 'base64')).removeAlpha().raw().toBuffer();
    // Four 192 px tiles, separated by 2 px gutters, scale 3.
    expect(
      [0, 1, 2, 3].map(
        (i) => data[((6 + Math.floor(i / 2) * 194) * 386 + 9 + (i % 2) * 194) * 3 + 2],
      ),
    ).toEqual([0, 53, 106, 106]);
    const { frames } = await render([{ ...el, blend: 'add', dx: 1, opacity: 50 }], 9);
    expect(frames.map((f) => f.getPixel(4, 2)[2])).toEqual([0, 53, 53, 0, 53, 80, 27, 53, 0]);
  },
);

it.each<[number[], number[]]>([
  [
    [0, 0, 0],
    [0, 53, 106, 0],
  ],
  [
    [0, 150, 150],
    [53, 106, 53, 106],
  ],
])('plays GIF delays %j with zero entries', async (delays, expected) => {
  const source = join(tmpdir(), 'zero.gif');
  await writeFile(source, await animatedImage('gif', delays));
  const { frames } = await render([{ type: 'image', source }], 4);
  expect(frames.map((f) => f.getPixel(0, 0)[2])).toEqual(expected);
});

it('reports sampling and the loop length beyond the scene limit, including aggregated delays', () => {
  const first = new Canvas(16);
  const last = new Canvas(16);
  const frames = [...Array<Canvas>(799).fill(first), last];
  const delays = [...Array<number>(799).fill(20), 90];
  const playback = sceneImage({ frames, delays, sourceFrames: 801 }, 800, 20);
  expect(playback.frames[798]).toBe(first);
  expect(playback.frames[799]).toBe(last);
  expect(playback.notice).toContain('800 frames sampled from 801');
  expect(playback.notice).toContain('804 frames at 20 ms');
  expect(playback.notice).toContain('800-frame limit');
  expect(sceneImage({ frames, delays, sourceFrames: 800 }, 800, 21).notice).toBeUndefined();
});

it('advertises output cell sizes, timing exceptions, palette syntax and the first drawn box', () => {
  const input = JSON.stringify(z.toJSONSchema(pixooComposeScene.input));
  expect(input).toContain('Output cells across');
  expect(input).toContain('Output cells down');
  expect(input).not.toMatch(/sprite sheet/i);
  expect(input).toContain('Ignored by scroll-left, scroll-right, fade-in and fade-out');
  expect(input).toContain('first 16 entries');
  expect(input).toContain('Animated GIF and WebP');
  expect(JSON.stringify(z.toJSONSchema(pixooComposeScene.output))).toContain('first visible frame');
});
