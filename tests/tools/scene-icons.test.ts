/**
 * @fileoverview Scene icon masks and custom path validation on the wire.
 * @module tests/tools/scene-icons.test
 */
import type { z } from '@cyanheads/mcp-ts-core';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { pixooComposeScene } from '@/mcp-server/tools/definitions/pixoo-compose-scene.tool.js';
import { resultText } from '../helpers/device-failure.js';
import { expectForwardedRecovery } from '../helpers/expect-forwarded-recovery.js';

type Icon = Omit<
  Extract<z.input<typeof pixooComposeScene.input>['elements'][number], { type: 'icon' }>,
  'type'
>;
const scene = (icon: Icon) =>
  runToolContract(pixooComposeScene, {
    background: '#000000',
    push: false,
    elements: [{ type: 'icon', w: 24, h: 24, ...icon }],
  });

async function mask(icon: Icon) {
  const result = await scene(icon);
  expect(result.isError).toBeFalsy();
  const image = result.content.find((block) => block.type === 'image');
  if (image?.type !== 'image') throw new Error('Missing scene preview');
  const data = await sharp(Buffer.from(image.data, 'base64'))
    .resize(64, 64, { kernel: 'nearest' })
    .removeAlpha()
    .raw()
    .toBuffer();
  const pixels = Array.from({ length: 4096 }, (_, i) => data.readUIntBE(i * 3, 3));
  return { result, pixels, rows: pixels.flatMap((c, i) => (c ? [i >> 6] : [])) };
}

const square = 'M0 0H12V12H0Z';

it('keeps small arcs that flatten at unit scale, and filled paths with empty subpaths', async () => {
  const small = await mask({ d: 'M0 .1a.1 .1 0 1 1 .2 0a.1 .1 0 1 1-.2 0Z', viewBox: '0 0 .2 .2' });
  expect(small.rows.length).toBeGreaterThan(300);
  const partial = await mask({ d: 'M1 1ZM0 0H12V12H0ZM2 2L4 4', viewBox: '0 0 24 24' });
  expect(partial.rows).toHaveLength(144);
});

it('preserves default and explicit origin-zero scaling, compound paths and unknown names', async () => {
  expect((await mask({ d: square })).rows).toHaveLength(324);
  expect((await mask({ d: square, viewBox: '0 0 24 24' })).rows).toHaveLength(144);
  expect(
    (await mask({ d: 'M0 0H20V20H0Z M4 4H16V16H4Z', viewBox: '0 0 24 24' })).rows,
  ).toHaveLength(256);
  expectForwardedRecovery(
    await scene({ name: 'missing' }),
    pixooComposeScene.errors,
    'unknown_icon',
  );
});

it.each([6, 7, 8, 9, 10])(
  'fills the small sun disk at %i px, including its four corners',
  async (size) => {
    const sun = { name: 'sun', w: size, h: size, x: 8, y: 4 };
    const { pixels } = await mask(sun);
    const ramp = await mask({ ...sun, palette: 'ice' });
    expect(ramp.pixels.map(Boolean)).toEqual(pixels.map(Boolean));
    const center = Math.floor(size / 2);
    for (let y = center - 1; y <= center + 1; y++) {
      for (let x = center - 1; x <= center + 1; x++)
        expect(pixels[(4 + y) * 64 + 8 + x]).toBe(0xffffff);
    }
  },
);

it.each([0, 20])('places the Material Symbols home outline at y=%i', async (y) => {
  const { rows, result } = await mask({
    d: 'M240-200h120v-240h240v240h120v-360L480-740 240-560v360Zm-80 80v-480l320-240 320 240v480H520v-240h-80v240H160Zm320-350Z',
    viewBox: '0 -960 960 960',
    y,
  });
  expect(rows).toHaveLength(130);
  expect([rows[0], rows.at(-1)]).toEqual([y + 3, y + 20]);
  expect(result.structuredContent).toMatchObject({
    layout: [{ box: { x: 0, y, w: 24, h: 24 }, fits: true }],
  });
  expect(resultText(result)).toContain(`icon @ (0,${y}) 24×24 fits:true`);
});

it('handles a signed origin and mixed separators with non-square scale in both colors', async () => {
  for (const look of [{ color: 'orange' }, { palette: 'ice' as const }]) {
    const opts = { ...look, x: 4, y: 8, w: 16, h: 32 };
    const reference = await mask({ ...opts, d: square, viewBox: '0 0 24 24' });
    expect(reference.rows).toHaveLength(128);
    const shifted = await mask({ ...opts, d: 'M12-6h12v12H12Z', viewBox: ' 1.2e1, -6 24,24 ' });
    expect(shifted.pixels).toEqual(reference.pixels);
  }
});

it.each<Icon>([
  {},
  { name: 'sun', d: square },
  { d: '' },
  { d: 'oops' },
  { d: 'M0 0Z' },
  { d: 'M1 1H8' },
  { d: 'M0 0H8A8' },
  { d: 'M0 0H8A0 0 0 0 0 12 0Z' },
  { d: 'M0 0H8 M2 2A1 1 0 1 1 2 2Z' },
  { d: 'M0 0H8a1 1 0 000 0Z' },
  { d: 'M0 0L1 1L2 2Z' },
  { d: 'M0 0H1e999V4Z' },
  ...[
    '0 0 0 12',
    '0 0 -2 12',
    '0 0 12',
    '0 0 12 12 1',
    '0,,0,12,12',
    '0 0 12px 12',
    '0 0 12 1e999',
  ].map((viewBox) => ({ d: square, viewBox })),
])('rejects invalid icon %o before rendering', async (icon) => {
  const result = await scene(icon);
  expectForwardedRecovery(result, pixooComposeScene.errors, 'invalid_icon');
  expect(result.structuredContent).toMatchObject({ error: { code: -32602 } });
  expect(result.content.some((block) => block.type === 'image')).toBe(false);
});

it('uses the same fill test at very small and ordinary coordinate scales', async () => {
  const tiny = await mask({ d: 'M0 0H1e-200V1e-200H0Z', viewBox: '0 0 1e-200 1e-200' });
  expect(tiny.rows).toHaveLength(24 * 24);
  const small = await mask({ d: 'M0 .1a.1 .1 0 11.2 0 .1 .1 0 11-.2 0Z', viewBox: '0 0 .2 .2' });
  expect(small.rows.length).toBeGreaterThan(300);
});

it.each([
  'M.5.5 12 .5 12 12Z',
  'M0 0h1.2e1v12H0Z',
  'M2 2Q8 0 14 2T20 10V18H2Z',
  'M2 2C4 0 8 0 10 2S14 4 18 2V18H2Z',
  'M4 12a8 8 0 0116 0a8 8 0 01-16 0z',
])('accepts %s even when clipped', async (d) => {
  expect((await mask({ d, viewBox: '0 0 24 24' })).rows.length).toBeGreaterThan(0);
  expect((await mask({ d, x: -25, viewBox: '0 0 24 24' })).rows).toHaveLength(0);
});
