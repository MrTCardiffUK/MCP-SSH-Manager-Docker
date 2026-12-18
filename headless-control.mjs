import { readFileSync } from 'node:fs';
import { ControlPlane } from '/usr/local/lib/node_modules/mcp-ssh-manager/src/control-plane.js';
import { ConfigLoader } from '/usr/local/lib/node_modules/mcp-ssh-manager/src/config-loader.js';
import { createWebProxy } from './web-proxy.mjs';

process.umask(0o077);
const passwordPath = process.env.WEB_PASSWORD_FILE || '/run/secrets/web_password';
const password = readFileSync(passwordPath, 'utf8').replace(/\r?\n$/, '');
let auditPaths = [];
try {
  const servers = await new ConfigLoader().load();
  auditPaths = [...new Set([...servers.values()].map(s => s.auditLog).filter(Boolean))];
} catch { /* same behaviour as upstream CLI */ }
const plane = new ControlPlane({
  socketPath: process.env.SSH_MANAGER_APPROVAL_SOCKET,
  port: 8082,
  auditPaths,
  offerDesktop: false,
});
// The private token stays in this process, not in command arguments or logs.
const web = createWebProxy({
  allowedHosts: process.env.WEB_ALLOWED_HOSTS || '',
  username: process.env.WEB_USERNAME || '',
  password,
  upstreamPort: 8082,
  upstreamToken: plane.token,
  appDir: '/usr/local/lib/node_modules/mcp-ssh-manager/dist/ui',
});
try {
  await plane.start();
  await new Promise((resolve, reject) => {
    web.once('error', reject);
    web.listen(8080, '0.0.0.0', resolve);
  });
  console.log('SSH Manager web login ready on port 8080');
} catch {
  await plane.stop().catch(() => {});
  process.exit(1);
}
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  web.close();
  web.closeAllConnections();
  await plane.stop();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
