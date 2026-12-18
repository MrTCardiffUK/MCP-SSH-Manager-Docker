import http from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, scryptSync, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const COOKIE = '__Host-ssh_manager_session';
const CSP = "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const blocked = /^\/api\/(?:desktop|app-update|agents)(?:\/|$)/;
const digest = value => createHash('sha256').update(value).digest();
const cookie = (value, seconds) => COOKIE + '=' + value + '; Path=/; Max-Age=' + seconds + '; Secure; HttpOnly; SameSite=Strict';

function loginPage(message = '') {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SSH Manager — Sign in</title><style>' +
    'body{margin:0;background:#111827;color:#e5e7eb;font:16px system-ui,sans-serif;min-height:100vh;display:grid;place-items:center}main{width:min(340px,85vw);background:#1f2937;padding:32px;border-radius:12px;box-shadow:0 12px 50px #0005}h1{font-size:24px;margin:0 0 24px}label{display:block;margin:14px 0 6px}input,button{box-sizing:border-box;width:100%;padding:12px;border-radius:6px;border:1px solid #475569;font:inherit}input{background:#111827;color:#fff}button{margin-top:24px;background:#2563eb;color:white;border:0;cursor:pointer}p{color:#fecaca;font-size:14px}</style></head><body><main><h1>SSH Manager</h1>' +
    (message ? '<p role="alert">' + message + '</p>' : '') +
    '<form method="post" action="/login"><label for="username">Username</label><input id="username" name="username" autocomplete="username" required maxlength="128"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="1024"><button type="submit">Sign in</button></form></main></body></html>';
}

async function formBody(req) {
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) throw new Error('Content type');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new Error('Body too large');
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

// Start once, with the control plane's own per-process token in memory only.
// The browser gets an independent session; untrusted requests never reach upstream.
export function createWebProxy({ allowedHosts, username, password, upstreamPort, upstreamToken, appDir, sessionMs = 8 * 60 * 60 * 1000 }) {
  const allowed = new Set(allowedHosts.split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
  if (!allowed.size || [...allowed].some(h => !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/.test(h))) throw new Error('Configure WEB_ALLOWED_HOSTS');
  if (!username || username.length > 128 || password.length < 12 || password.length > 1024) throw new Error('Configure WEB_USERNAME and a password file (12–1024 characters)');
  if (!/^[a-f0-9]{48}$/.test(upstreamToken)) throw new Error('Unexpected upstream control token format');
  const salt = randomBytes(32);
  const passwordHash = scryptSync(password, salt, 32);
  const userHash = digest(username);
  password = '';
  const rawHtml = readFileSync(join(appDir, 'index.html'), 'utf8');
  if (!rawHtml.includes('<div id="root"></div>') || !rawHtml.includes('</body>')) throw new Error('Unexpected upstream UI layout');
  // Read the original build output: unlike the upstream HTTP HTML/CSS handlers,
  // these files do not contain the upstream token in asset URLs.
  const html = rawHtml.replace('<div id="root"></div>', '<div id="root"><p role="status" style="text-align:center;padding:2rem">Loading SSH Manager…</p></div>')
    .replace('</body>', '<form method="post" action="/logout" style="position:fixed;right:12px;bottom:12px;z-index:9999"><button type="submit" style="padding:8px 14px;border:1px solid #64748b;border-radius:6px;background:#1f2937;color:#fff;cursor:pointer">Sign out</button></form></body>');
  const css = readFileSync(join(appDir, 'app.css'));
  const sessions = new Map();
  let attempts = [];
  let pending = 0;

  function revoke(id) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    for (const response of session.responses) response.destroy();
  }
  function sweep() {
    for (const [id, session] of sessions) if (session.expires <= Date.now()) revoke(id);
  }
  const timer = setInterval(sweep, 1000);
  timer.unref();

  const server = http.createServer(async (req, res) => {
    const base = {'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','x-frame-options':'DENY'};
    const send = (status, body = '', headers = {}) => {
      if (res.destroyed || res.headersSent) return;
      res.writeHead(status, {...base, ...headers}); res.end(body);
    };
    const page = (status, message = '') => send(status, loginPage(message), {'content-type':'text/html; charset=utf-8','content-security-policy':CSP});
    const host = (req.headers.host || '').toLowerCase();
    if (!allowed.has(host)) return send(403, 'Forbidden host');
    // The backend must be reachable only by the trusted TLS terminator; it
    // overwrites this header. Do not offer a login form on a raw HTTP port.
    if (req.headers['x-forwarded-proto'] !== 'https') return send(426, 'Open the configured HTTPS reverse proxy address.');
    const origin = 'https://' + host;
    if (req.headers.origin && req.headers.origin !== origin) return send(403, 'Forbidden origin');
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, 'Forbidden site');
    if (!['GET','HEAD'].includes(req.method) && req.headers.origin !== origin) return send(403, 'HTTPS same-origin request required');
    const rawPath = (req.url || '').split('?')[0];
    if (!rawPath.startsWith('/') || rawPath.includes('//') || /[%\\]/.test(rawPath) || rawPath.split('/').some(p => p === '.' || p === '..')) return send(400, 'Malformed path');
    let url;
    try { url = new URL(req.url, 'http://127.0.0.1'); } catch { return send(400); }
    const path = url.pathname;
    if (blocked.test(path) || path === '/legacy') return send(403, 'Unavailable in headless mode');
    const values = (req.headers.cookie || '').split(';').map(x => x.trim()).filter(x => x.startsWith(COOKIE + '='));
    const id = values.length === 1 ? values[0].slice(COOKIE.length + 1) : '';
    sweep();
    const session = /^[a-f0-9]{64}$/.test(id) ? sessions.get(id) : undefined;

    if (req.method === 'GET' && path === '/login') return session ? send(303, '', {location:'/'}) : page(200);
    if (req.method === 'POST' && path === '/login') {
      attempts = attempts.filter(t => Date.now() - t < 60000);
      if (attempts.length >= 8 || pending >= 2) return send(429, 'Too many sign-in attempts; retry in a minute.', {'retry-after':'60'});
      attempts.push(Date.now());
      pending++;
      try {
        const form = await formBody(req);
        const suppliedUser = form.get('username') || '';
        const suppliedPassword = form.get('password') || '';
        const candidate = await derive(suppliedPassword.slice(0, 1024), salt, 32);
        const match = timingSafeEqual(candidate, passwordHash) & timingSafeEqual(digest(suppliedUser), userHash);
        if (!match || suppliedPassword.length > 1024 || suppliedUser.length > 128 || form.getAll('username').length !== 1 || form.getAll('password').length !== 1) return page(401, 'Invalid username or password.');
        if (session) revoke(id);
        while (sessions.size >= 64) revoke(sessions.keys().next().value);
        const fresh = randomBytes(32).toString('hex');
        sessions.set(fresh, {expires: Date.now() + sessionMs, responses: new Set()});
        return send(303, '', {location:'/', 'set-cookie':cookie(fresh, Math.ceil(sessionMs / 1000))});
      } catch { return send(400, 'Invalid login request'); }
      finally { pending--; }
    }
    if (req.method === 'POST' && path === '/logout') {
      if (session) revoke(id);
      return send(303, '', {location:'/login','set-cookie':cookie('', 0)});
    }
    if (!session) return req.method === 'GET' && path === '/' ? send(303, '', {location:'/login'}) : send(401, 'Sign in required');

    if (req.method === 'GET' && path === '/') return send(200, html, {'content-type':'text/html; charset=utf-8','content-security-policy':CSP});
    if (req.method === 'GET' && path === '/app.css') return send(200, css, {'content-type':'text/css; charset=utf-8'});
    if (!path.startsWith('/api/') && !(req.method === 'GET' && (path === '/app.js' || path.startsWith('/assets/')))) return send(404);
    // The adapter emits an empty token parameter. Remove every client-supplied
    // token and supply only the loopback control plane's own credential.
    url.searchParams.delete('token');
    const headers = {...req.headers, host:'127.0.0.1:' + upstreamPort};
    const hop = new Set((req.headers.connection || '').toLowerCase().split(',').map(x => x.trim()));
    for (const key of Object.keys(headers)) {
      if (hop.has(key) || key.startsWith('x-forwarded-') || ['forwarded','connection','upgrade','proxy-authorization','proxy-connection','cookie','authorization','x-control-token','te','trailer','transfer-encoding','keep-alive'].includes(key)) delete headers[key];
    }
    // Set only after the session and exact origin checks above.
    headers.host = '127.0.0.1:' + upstreamPort;
    headers['x-control-token'] = upstreamToken;
    session.responses.add(res);
    const upstream = http.request({hostname:'127.0.0.1',port:upstreamPort,path:url.pathname + url.search,method:req.method,headers}, response => {
      const out = {...response.headers, ...base};
      delete out['set-cookie']; delete out['connection']; delete out['keep-alive']; delete out['transfer-encoding'];
      res.writeHead(response.statusCode || 502, out);
      response.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) send(502, 'Control plane unavailable'); else res.destroy(); });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => { session.responses.delete(res); upstream.destroy(); });
    req.pipe(upstream);
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  server.on('close', () => { clearInterval(timer); for (const id of sessions.keys()) revoke(id); });
  return server;
}
