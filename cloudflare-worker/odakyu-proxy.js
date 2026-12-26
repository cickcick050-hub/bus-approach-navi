/**
 * 小田急ハイウェイバス（webbus.jp）中継用 Cloudflare Worker
 * GitHub Pages 等の静的サイト（HTTPS）から小田急高速バスのリアルタイム位置情報を
 * 取得したい場合に、Cloudflare Workers（無料枠）へそのまま貼り付けてデプロイできます。
 *
 * 特徴：
 * - 先方サーバーへの負荷を抑えるため、エッジキャッシュ（30秒）を付与
 * - CORSヘッダー（Access-Control-Allow-Origin: *）付きでJSON返却
 */

async function fetchWebbusDirection(routeId) {
  const body = new URLSearchParams({
    route_id: String(routeId),
    sql_condisionnal: ' AND Location.UpdateDate >= (NOW() - INTERVAL 240 MINUTE) ',
    map_flg: 'false'
  });

  const resp = await fetch('http://www.webbus.jp/getlocadata.php', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
    },
    body: body.toString()
  });

  if (!resp.ok) {
    throw new Error(`webbus HTTP ${resp.status}`);
  }

  const text = (await resp.text()).trim();
  if (!text) return [];
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
}

export default {
  async fetch(request, env, ctx) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const cache = caches.default;
    const cacheKey = new Request(new URL('/cache/odakyu-highway-v1', request.url).toString());
    const cached = await cache.match(cacheKey);
    if (cached) {
      return cached;
    }

    try {
      const [up, down] = await Promise.all([
        fetchWebbusDirection(4),
        fetchWebbusDirection(3)
      ]);

      const payload = {
        ok: true,
        source: 'webbus.jp',
        fetchedAt: new Date().toISOString(),
        up,
        down
      };

      const response = new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=30'
        }
      });

      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    } catch (err) {
      return new Response(
        JSON.stringify({ ok: false, message: err instanceof Error ? err.message : String(err) }),
        {
          status: 502,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store'
          }
        }
      );
    }
  }
};
