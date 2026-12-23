import type { Env } from '../../_lib/types';

/**
 * Ultra-lightweight, uncached ping endpoint used during working-conditions
 * responsiveness-under-load (RPM) measurements.
 */
export const onRequestGet: PagesFunction<Env> = async () => {
  return new Response(null, {
    status: 204,
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'Access-Control-Allow-Origin': '*',
      'Timing-Allow-Origin': '*',
    },
  });
};
