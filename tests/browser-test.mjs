import https from 'node:https';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.CI_BROWSER_MODULE);
const dir = mkdtempSync(join(tmpdir(), 'ssh-manager-browser-'));
const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',key,'-out',cert], {stdio:'ignore'});
const reverse = https.createServer({key:readFileSync(key),cert:readFileSync(cert)}, (req,res) => {
  const remote = http.request({hostname:'127.0.0.1',port:18765,path:req.url,method:req.method,headers:{...req.headers, "x-forwarded-proto":"https"}}, upstream => {
    res.writeHead(upstream.statusCode,upstream.headers); upstream.pipe(res);
  });
  remote.on('error', () => res.destroy()); res.on('close', () => remote.destroy()); req.pipe(remote);
});
await new Promise(resolve => reverse.listen(18767,'127.0.0.1',resolve));
let browser;
try {
  browser = await chromium.launch({headless:true});
  const context = await browser.newContext({ignoreHTTPSErrors:true}); // disposable local TLS fixture only
  const page = await context.newPage();
  const errors = [];
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === 'https://127.0.0.1:18767') console.log('Browser:', response.request().method(), url.pathname, response.status());
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('https://127.0.0.1:18767/');
  await page.getByLabel('Username').fill('ci-admin');
  await page.getByLabel('Password').fill(process.env.CI_WEB_PASSWORD);
  await Promise.all([page.waitForURL('https://127.0.0.1:18767/', {waitUntil:'domcontentloaded'}),page.getByRole('button',{name:'Sign in'}).click()]);
  await page.waitForFunction(() => document.querySelector('#root')?.children.length > 0 &&
    !document.querySelector('#root > [role="status"]') && document.querySelector('#root').innerText.trim().length > 20, undefined, {timeout:20000});
  assert.equal(new URL(page.url()).search,'');
  assert.equal(await page.locator('html').evaluate(el=>/token=[a-f0-9]{48}/.test(el.outerHTML)),false);
  assert.equal(await page.evaluate(async()=> (await fetch('/api/state')).status),200);
  const cookies = await context.cookies();
  const session = cookies.find(c => c.name === '__Host-ssh_manager_session');
  assert(session?.httpOnly && session?.secure && session?.sameSite === 'Strict');
  assert.deepEqual(errors, []);
  // The disposable empty vault opens the upstream welcome dialog, which
  // intentionally hides background controls from the accessibility tree.
  await page.getByRole('button',{name:'I’ll explore first', exact:true}).click();
  await page.getByRole('button',{name:'Sign out', exact:true}).click();
  await page.waitForURL('**/login', {waitUntil:'domcontentloaded'});
  assert.equal(await page.evaluate(async()=> (await fetch('/api/state')).status),401);
  console.log('HTTPS browser login, rendered upstream UI, authenticated API and logout passed');
} finally {
  await browser?.close();
  reverse.closeAllConnections(); reverse.close();
  rmSync(dir,{recursive:true,force:true});
}
