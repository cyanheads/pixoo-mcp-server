/**
 * @fileoverview Read the public Divoom Pixoo clock catalog, caching only complete categories.
 * @module services/pixoo/clock-catalog
 */
import { z } from '@cyanheads/mcp-ts-core';
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { BoundedCache } from '@cyanheads/mcp-ts-core/utils';

const categoryList = z.object({
  ReturnCode: z.literal(0),
  DialTypeList: z.array(z.string().min(1)).min(1),
});
const pageSchema = z.object({
  ReturnCode: z.literal(0),
  TotalNum: z.number().int().nonnegative(),
  DialList: z.array(z.object({ ClockId: z.number().int().nonnegative(), Name: z.string().min(1) })),
});
const ttlMs = 24 * 60 * 60 * 1000;
const categories = new BoundedCache<string[]>({
  name: 'pixoo_dial_types',
  maxBytes: 128 * 1024,
  ttlMs,
});
const faces = new BoundedCache<ClockFace[]>({
  name: 'pixoo_dials',
  maxBytes: 4 * 1024 * 1024,
  ttlMs,
});

/** A catalog record. The same name can refer to several IDs. */
export interface ClockFace {
  category: string;
  clockFaceId: number;
  name: string;
}

function unavailable() {
  return serviceUnavailable('Divoom could not provide the requested clock face catalog.', {
    reason: 'catalog_unavailable',
    retryable: true,
  });
}

async function read(
  path: 'GetDialList' | 'GetDialType',
  signal: AbortSignal,
  body?: { DialType: string; Page: number },
): Promise<unknown> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5500)]);
  try {
    const response = await fetch(`https://app.divoom-gz.com/Channel/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      signal: deadline,
    });
    if (response.ok) return await response.json();
    await response.body?.cancel();
  } catch (error) {
    signal.throwIfAborted();
    if (
      !deadline.aborted &&
      !(
        error instanceof SyntaxError ||
        error instanceof TypeError ||
        (error instanceof Error && 'code' in error)
      )
    )
      throw error;
  }
  throw unavailable();
}

async function readCategory(category: string, signal: AbortSignal): Promise<ClockFace[]> {
  const result: ClockFace[] = [];
  const seen = new Set<number>();
  let total: number | undefined;
  for (let page = 1; ; page++) {
    const response = pageSchema.safeParse(
      await read('GetDialList', signal, { DialType: category, Page: page }),
    );
    if (!response.success) throw unavailable();
    const { TotalNum, DialList } = response.data;
    total ??= TotalNum;
    if (TotalNum !== total || result.length + DialList.length > total) throw unavailable();
    for (const { ClockId, Name } of DialList) {
      if (seen.has(ClockId)) throw unavailable();
      seen.add(ClockId);
      result.push({ category, clockFaceId: ClockId, name: Name });
    }
    if (result.length === total) return result;
    if (!DialList.length) throw unavailable();
  }
}

/**
 * Keep Divoom's ordering across parallel reads. A partial category would shift
 * every subsequent offset, so only return it once all its pages agree.
 */
export async function clockCatalog(signal: AbortSignal, category?: string) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(40_000)]);
  const names = await categories.getOrLoad(
    'all',
    async (shared) => {
      const list = categoryList.safeParse(await read('GetDialType', shared));
      if (!list.success) throw unavailable();
      return [...new Set(list.data.DialTypeList)];
    },
    { signal: deadline },
  );
  const results = new Map<string, ClockFace[]>();
  const queue = names.values();
  async function worker() {
    for (const name of queue) {
      signal.throwIfAborted();
      if (deadline.aborted) break;
      try {
        results.set(
          name,
          await faces.getOrLoad(name, (shared) => readCategory(name, shared), { signal: deadline }),
        );
      } catch (error) {
        signal.throwIfAborted();
        if (
          !deadline.aborted &&
          !(error instanceof McpError && error.data?.reason === 'catalog_unavailable')
        )
          throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, names.length) }, worker));
  signal.throwIfAborted();
  const selected =
    category === undefined
      ? names
      : names.filter((name) => name.toLowerCase() === category.toLowerCase());
  const missing = selected.filter((name) => !results.has(name));
  if (!results.size || (missing.length > 0 && missing.length === selected.length))
    throw unavailable();
  // Service callers may annotate results. Never expose objects owned by the shared cache.
  const records = selected.flatMap((name) => results.get(name) ?? []).map((face) => ({ ...face }));
  return { records, missing };
}
