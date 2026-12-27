// Serves the PayLink pages with strict headers. The contract address comes from the CONTRACT variable.
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src https://rpc.testnet.qms.finance https://testnet.qmsscan.io; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    headers.set('Content-Security-Policy', CSP);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Cache-Control', 'no-cache');
    const html = (headers.get('content-type') || '').includes('text/html');
    if (!html || !res.body || !/^0x[0-9a-fA-F]{40}$/.test(env.CONTRACT || '')) return new Response(res.body, { status: res.status, headers });
    headers.delete('content-length'); headers.delete('etag');
    const text = (await res.text()).replace('"contract":null', '"contract":"' + env.CONTRACT + '"');
    return new Response(text, { status: res.status, headers });
  },
};
