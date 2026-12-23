import type { Env } from '../../_lib/types';

// Serves an unthrottled, non-cacheable binary stream for download throughput measurements.
// Capped at 10 MB per request to stay fast and courteous on Cloudflare Pages Functions.
const MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_BYTES = 2 * 1024 * 1024;
const CHUNK_SIZE = 64 * 1024;

// Pre-built pseudo-random incompressible chunk (prevents transparent HTTP/TLS compression skew)
const BASE_CHUNK = new Uint8Array(CHUNK_SIZE);
let seed = 0x9e3779b9;
for (let i = 0; i < CHUNK_SIZE; i++) {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  BASE_CHUNK[i] = (seed >>> 24) & 0xff;
}

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  const url = new URL(request.url);
  const requested = Number(url.searchParams.get('bytes') ?? DEFAULT_BYTES);
  const totalBytes = Math.min(
    MAX_BYTES,
    Math.max(16 * 1024, Number.isFinite(requested) ? Math.trunc(requested) : DEFAULT_BYTES)
  );

  let remaining = totalBytes;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining <= 0) {
        controller.close();
        return;
      }
      if (remaining >= CHUNK_SIZE) {
        controller.enqueue(BASE_CHUNK);
        remaining -= CHUNK_SIZE;
      } else {
        controller.enqueue(BASE_CHUNK.subarray(0, remaining));
        remaining = 0;
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(totalBytes),
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'Access-Control-Allow-Origin': '*',
      'Timing-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};
