import http from 'node:http';

const allowed = new Set((process.env.WEB_ALLOWED_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
if (!allowed.size) throw new Error('WEB_ALLOWED_HOSTS must be configured');
const blocked = /^\/api\/(?:desktop|app-update|agents)(?:\/|$)/;
const upstreamPort = 8082;

http.createServer((req, res) => {
  const host = (req.headers.host || '').toLowerCase();
  const deny = (status) => { res.writeHead(status, {'cache-control':'no-store'}); res.end(); };
  if (!allowed.has(host)) return deny(403);
  if (req.headers.origin && req.headers.origin !== 'https://' + host) return deny(403);
  if (req.headers['sec-fetch-site'] === 'cross-site') return deny(403);
  if (!req.url?.startsWith('/') || req.url.startsWith('//')) return deny(400);
  let path;
  try { path = new URL(req.url, 'http://127.0.0.1').pathname; } catch { return deny(400); }
  if (blocked.test(path) || path.includes('%') || path.includes('\\')) return deny(403);
  const headers = {...req.headers, host: '127.0.0.1:' + upstreamPort};
  for (const key of Object.keys(headers)) {
    if (key.startsWith('x-forwarded-') || ['forwarded','connection','upgrade','proxy-authorization','proxy-connection'].includes(key)) delete headers[key];
  }
  const upstream = http.request({hostname:'127.0.0.1',port:upstreamPort,path:req.url,method:req.method,headers}, response => {
    res.writeHead(response.statusCode || 502, {...response.headers,'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','x-frame-options':'DENY'});
    response.pipe(res);
  });
  upstream.on('error', () => { if (!res.headersSent) deny(502); else res.destroy(); });
  req.on('aborted', () => upstream.destroy());
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}).listen(8080, '0.0.0.0');
