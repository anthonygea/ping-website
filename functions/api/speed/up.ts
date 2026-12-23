import type { Env } from '../../_lib/types';

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

export const onRequestPost: PagesFunction<Env> = async ({ request }) => {
  const startedAt = Date.now();
  let bytesReceived = 0;

  if (request.body) {
    const reader = request.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        bytesReceived += value.byteLength;
        if (bytesReceived > MAX_UPLOAD_BYTES) {
          await reader.cancel();
          return new Response(JSON.stringify({ error: 'Upload payload exceeds 8 MB safety cap.' }), {
            status: 413,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-store',
            },
          });
        }
      }
    }
  }

  const durationMs = Math.max(1, Date.now() - startedAt);

  return new Response(
    JSON.stringify({
      bytesReceived,
      serverDurationMs: durationMs,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Access-Control-Allow-Origin': '*',
        'Timing-Allow-Origin': '*',
      },
    }
  );
};
