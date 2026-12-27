/**
 * @fileoverview Search Divoom's public clock faces by name, category or ID.
 * @module mcp-server/tools/definitions/pixoo-list-clock-faces.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { clockCatalog } from '@/services/pixoo/clock-catalog.js';

/** List faces without connecting to a device or changing the selected clock. */
export const pixooListClockFaces = tool('pixoo_list_clock_faces', {
  title: 'pixoo_list_clock_faces',
  description:
    'Search Divoom’s public Pixoo clock faces or look up a clockId. No panel is needed. Filters combine before paging. Names can have several IDs. Results are cached for 24 hours and do not guarantee support on a particular panel. Pass clockFaceId and channel "faces" to pixoo_control_device to select a face.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: z.object({
    query: z
      .string()
      .trim()
      .optional()
      .describe(
        'Space-separated words that must all occur in the name, in any order, ignoring case.',
      ),
    category: z
      .string()
      .trim()
      .optional()
      .describe('Full category name from a returned face, ignoring case.'),
    ids: z
      .array(
        z
          .number()
          .int()
          .nonnegative()
          .describe('One clockId from the device or clockFaceId from a prior search.'),
      )
      .min(1)
      .optional()
      .describe('Match any of these numeric clock face IDs.'),
    limit: z
      .number()
      .int()
      .positive()
      .default(50)
      .describe('Faces to return, default 50. Above 500 returns 500 at most with a notice.'),
    offset: z
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe('Zero-based start among matching faces. Use nextOffset to continue.'),
  }),
  output: z.object({
    faces: z
      .array(
        z
          .object({
            clockFaceId: z
              .number()
              .int()
              .describe('ID accepted by pixoo_control_device as clockFaceId.'),
            name: z.string().describe('Divoom clock face name.'),
            category: z.string().describe('Category to pass back to category.'),
          })
          .describe('One clock face in catalog order.'),
      )
      .describe('Matching faces on this page.'),
    total: z
      .number()
      .int()
      .describe('Number of matches across all pages of the available categories.'),
    nextOffset: z
      .number()
      .int()
      .optional()
      .describe('Offset for the next page, omitted at the end.'),
  }),
  enrichment: {
    notice: z.string().optional().describe('Missing categories or a page size reduced to 500.'),
  },
  errors: [
    {
      reason: 'catalog_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      thrownBy: 'service',
      when: 'Divoom did not return a valid category list or none of the requested categories could be read.',
      recovery:
        'Check internet access and retry the clock face lookup. If the clockFaceId is known, use it directly with pixoo_control_device.',
      retryable: true,
    },
  ],
  async handler(input, ctx) {
    const { records, missing } = await clockCatalog(ctx.signal, input.category || undefined);
    const words = input.query?.toLowerCase().split(/\s+/u) ?? [];
    const ids = input.ids && new Set(input.ids);
    const matches = records.filter(
      (face) =>
        (!ids || ids.has(face.clockFaceId)) &&
        words.every((word) => face.name.toLowerCase().includes(word)),
    );
    const limit = Math.min(input.limit, 500);
    const notices: string[] = [];
    if (missing.length)
      notices.push(
        `Partial catalog. Results and total exclude ${missing.join(', ')}. Retry from offset 0 to include missing categories.`,
      );
    if (limit < input.limit) notices.push('The requested page size was reduced to 500.');
    if (notices.length) ctx.enrich.notice(notices.join(' '));
    const end = input.offset + limit;
    return {
      faces: matches.slice(input.offset, end),
      total: matches.length,
      ...(end < matches.length ? { nextOffset: end } : {}),
    };
  },
  format: ({ faces, total, nextOffset }) => {
    const lines = [`Matching faces: ${total}`];
    for (const face of faces)
      lines.push(
        `- ${face.clockFaceId} · ${escapeMarkdownInline(face.name)} · ${escapeMarkdownInline(face.category)}`,
      );
    if (nextOffset !== undefined) lines.push(`Next offset: ${nextOffset}`);
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
