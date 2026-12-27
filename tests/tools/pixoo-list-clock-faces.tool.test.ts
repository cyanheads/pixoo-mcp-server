/**
 * @fileoverview Clock face discovery, catalog integrity, filtering and cache semantics.
 * @module tests/tools/pixoo-list-clock-faces.tool.test
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resultReadBack } from '../helpers/commonmark.js';

let pixooListClockFaces: typeof import('@/mcp-server/tools/definitions/pixoo-list-clock-faces.tool.js').pixooListClockFaces;
beforeEach(async () => {
  ({ pixooListClockFaces } = await import(
    '@/mcp-server/tools/definitions/pixoo-list-clock-faces.tool.js'
  ));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('cancels the last pending catalog load and lets a new caller try again', async () => {
  const { clockCatalog } = await import('@/services/pixoo/clock-catalog.js');
  const controller = new AbortController();
  const started = Promise.withResolvers<AbortSignal>();
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const signal = init.signal!;
    started.resolve(signal);
    return new Promise<Response>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  const pending = clockCatalog(controller.signal);
  const upstream = await started.promise;
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(upstream.aborted).toBe(true);
  catalog(['A'], () => ({ ReturnCode: 0, TotalNum: 0, DialList: [] }));
  expect(await clockCatalog(new AbortController().signal)).toEqual({ records: [], missing: [] });
});

it('does not expose mutable cached records to another caller', async () => {
  const { clockCatalog } = await import('@/services/pixoo/clock-catalog.js');
  const calls = catalog(['A'], () => ({ ReturnCode: 0, TotalNum: 1, DialList: [face(5)] }));
  const signal = new AbortController().signal;
  const first = await clockCatalog(signal);
  Object.assign(first.records[0]!, { name: 'Changed' });
  expect((await clockCatalog(signal)).records).toEqual([
    { clockFaceId: 5, name: 'Classic Digital Clock', category: 'A' },
  ]);
  expect(calls).toHaveLength(2);
});

const face = (ClockId: number, Name = 'Classic Digital Clock') => ({ ClockId, Name });
function catalog(categories: string[], read: (category: string, page: number) => unknown) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/GetDialType')) {
      calls.push('categories');
      return Response.json({ ReturnCode: 0, DialTypeList: categories });
    }
    const body = JSON.parse(String(init.body));
    expect(Object.keys(body).sort()).toEqual(['DialType', 'Page']);
    calls.push(`${body.DialType} ${body.Page}`);
    return Response.json(read(body.DialType, body.Page));
  });
  return calls;
}

it('intersects filters, retains duplicate names and shares a full catalog until the day expires', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const calls = catalog(['Normal', 'Nature&Weather'], (category) =>
    category === 'Normal'
      ? { ReturnCode: 0, TotalNum: 2, DialList: [face(10), face(860)] }
      : { ReturnCode: 0, TotalNum: 1, DialList: [face(182, 'Weather ONE')] },
  );
  const [a, b] = await Promise.all([
    runToolContract(pixooListClockFaces, { query: 'CLOCK   classic', limit: 1 }),
    runToolContract(pixooListClockFaces, {
      category: 'nature&weather',
      ids: [10, 182],
      query: 'one wea',
    }),
  ]);
  expect(a.structuredContent).toMatchObject({
    total: 2,
    nextOffset: 1,
    faces: [{ clockFaceId: 10 }],
  });
  expect(b.structuredContent).toMatchObject({
    total: 1,
    faces: [{ clockFaceId: 182, name: 'Weather ONE', category: 'Nature&Weather' }],
  });
  expect(resultReadBack(b)).toContain('Nature&Weather');
  expect(resultReadBack(b)).toContain('Weather ONE');
  expect(resultReadBack(b)).toContain('182');
  const second = await runToolContract(pixooListClockFaces, { ids: [10, 860], offset: 1 });
  expect(second.structuredContent).toMatchObject({ total: 2, faces: [{ clockFaceId: 860 }] });
  expect(second.structuredContent).not.toHaveProperty('nextOffset');
  expect(calls).toEqual(['categories', 'Normal 1', 'Nature&Weather 1']);
  vi.setSystemTime(Date.now() + 86400000);
  await runToolContract(pixooListClockFaces, {});
  expect(calls).toHaveLength(6);
});

it('reads beyond 500 results, pages only after filtering and reports the cap', async () => {
  const calls = catalog(['Normal'], (_, page) => ({
    ReturnCode: 0,
    TotalNum: 523,
    DialList: Array.from({ length: Math.min(30, 523 - (page - 1) * 30) }, (_, i) =>
      face(1 + (page - 1) * 30 + i),
    ),
  }));
  const first = await runToolContract(pixooListClockFaces, {});
  expect(first.structuredContent).toMatchObject({ total: 523, nextOffset: 50 });
  const capped = await runToolContract(pixooListClockFaces, { limit: 999 });
  expect(capped.structuredContent).toMatchObject({
    nextOffset: 500,
    notice: expect.stringContaining('500'),
  });
  expect(capped.structuredContent).toHaveProperty('faces.length', 500);
  expect(resultReadBack(capped)).toContain('500');
  expect(calls.at(-1)).toBe('Normal 18');
  expect(
    (await runToolContract(pixooListClockFaces, { offset: 530 })).structuredContent,
  ).toMatchObject({ faces: [], total: 523 });
  expect(
    (await runToolContract(pixooListClockFaces, { query: 'missing' })).structuredContent,
  ).toMatchObject({ faces: [], total: 0 });
});

it('discards an incomplete category, retries only that category, and never certifies an incomplete miss', async () => {
  let failed = true;
  const calls = catalog(['A', 'B'], (category, page) => {
    if (category === 'A') return { ReturnCode: 0, TotalNum: 1, DialList: [face(5)] };
    if (page === 1)
      return {
        ReturnCode: 0,
        TotalNum: 31,
        DialList: Array.from({ length: 30 }, (_, i) => face(i + 100)),
      };
    return failed ? { ReturnCode: 3 } : { ReturnCode: 0, TotalNum: 31, DialList: [face(130)] };
  });
  const partial = await runToolContract(pixooListClockFaces, {});
  expect(partial.structuredContent).toMatchObject({
    total: 1,
    notice: expect.stringContaining('B'),
  });
  expect(resultReadBack(partial)).toContain('B');
  const missing = await runToolContract(pixooListClockFaces, { category: 'B' });
  expect(missing.structuredContent).toMatchObject({
    error: { data: { reason: 'catalog_unavailable', recovery: { hint: expect.any(String) } } },
  });
  expect(resultReadBack(missing)).toContain('catalog_unavailable');
  failed = false;
  const recovered = await runToolContract(pixooListClockFaces, {});
  expect(recovered.structuredContent).toMatchObject({ total: 32 });
  expect(recovered.structuredContent).not.toHaveProperty('notice');
  expect(calls.filter((call) => call === 'A 1')).toHaveLength(1);
  expect(calls.filter((call) => call === 'B 2')).toHaveLength(3);
});

it.each([
  { ReturnCode: 3 },
  { ReturnCode: 0, TotalNum: 4, DialList: [] },
  { ReturnCode: 0, TotalNum: 1, DialList: [{ Name: 'x' }] },
])('reports unavailable instead of empty for %j', async (reply) => {
  catalog(['Normal'], () => reply);
  const result = await runToolContract(pixooListClockFaces, {});
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'catalog_unavailable' } },
  });
});

it.each([{ limit: 0 }, { offset: -1 }, { ids: [] }, { ids: [1.1] }])(
  'rejects invalid input %j before requesting the catalog',
  async (input) => {
    const calls = catalog([], () => null);
    expect((await runToolContract(pixooListClockFaces, input)).isError).toBe(true);
    expect(calls).toHaveLength(0);
  },
);
