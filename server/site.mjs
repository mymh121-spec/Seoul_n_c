export async function serveSite(request, {db, userId, places, assets, meetups, availability}) {
  const path = new URL(request.url).pathname;
  if (path === '/api/meetups' || path.startsWith('/api/meetups/')) {
    return meetups(request, db, userId, {places, availability});
  }
  if (path.startsWith('/api/')) return Response.json({error: '지원하지 않는 요청입니다.'}, {status: 404});
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD'}});
  }
  const asset = assets.get(path === '/' ? '/index.html' : path);
  if (!asset) return new Response('페이지를 찾을 수 없습니다.', {status: 404});
  const headers = {
    'Content-Type': asset.type,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    ETag: asset.etag,
  };
  if (request.headers.get('If-None-Match') === asset.etag) return new Response(null, {status: 304, headers});
  return new Response(request.method === 'HEAD' ? null : asset.body, {headers});
}
