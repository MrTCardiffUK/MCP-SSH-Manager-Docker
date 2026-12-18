import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebProxy } from '../web-proxy.mjs';

const listen = s => new Promise(resolve => s.listen(0,'127.0.0.1',()=>resolve(s.address().port)));
const close = s => { s.closeAllConnections(); return new Promise(resolve=>s.close(resolve)); };

test('web login protects proxy, rotates sessions, bounds lifetime and throttles', async () => {
  const token = 'a'.repeat(48); // synthetic fixture, not a deployed token
  const dir = mkdtempSync(join(tmpdir(),'web-auth-'));
  writeFileSync(join(dir,'index.html'), '<html><body><div id="root"></div></body></html>');
  writeFileSync(join(dir,'app.css'), 'body{color:black}');
  let forwarded = 0;
  const upstream = http.createServer((req,res)=>{
    forwarded++;
    assert.equal(req.headers['x-control-token'],token);
    assert.equal(req.headers.cookie,undefined);
    assert.equal(new URL(req.url,'http://local').searchParams.has('token'),false);
    res.setHeader('Content-Type','application/json');
    res.end('{}');
  });
  const port = await listen(upstream);
  const proxy = createWebProxy({allowedHosts:'ssh-manager.test',username:'tester',password:'synthetic-fixture-password',upstreamPort:port,upstreamToken:token,appDir:dir,sessionMs:1500});
  const webPort = await listen(proxy);
  function request(path, options={}) {
    return new Promise((resolve,reject)=>{
      const req = http.request({host:'127.0.0.1',port:webPort,path,method:options.method||'GET',
        headers:{Host:'ssh-manager.test','X-Forwarded-Proto':'https',...options.headers}},res=>{
          const chunks=[]; res.on('data',x=>chunks.push(x));
          res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));
        });
      req.on('error',reject); req.end(options.body);
    });
  }
  const form = (password,headers={})=>request('/login',{method:'POST',headers:{Origin:'https://ssh-manager.test','Content-Type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams({username:'tester',password}).toString()});
  try {
    assert.equal((await request('/')).status,303);
    assert.equal((await request('/api/state?token=ignored')).status,401);
    assert.equal((await request('/api/state',{headers:{'X-Control-Token':'bad'}})).status,401);
    assert.equal(forwarded,0);
    assert.equal((await form('wrong',{Origin:'https://evil.test'})).status,403);
    assert.equal((await form('wrong')).status,401);
    const login = await form('synthetic-fixture-password');
    assert.equal(login.status,303);
    const raw = login.headers['set-cookie'][0];
    assert.match(raw,/Secure; HttpOnly; SameSite=Strict/);
    const headers={Cookie:raw.split(';')[0]};
    assert.equal((await request('/',{headers})).body.includes(token),false);
    assert.equal((await request('/app.css',{headers})).body.includes(token),false);
    assert.equal((await request('/api/state?token=ignored',{headers})).status,200);
    assert.equal((await request('/api/decide',{method:'POST',headers})).status,403);
    assert.equal((await request('/api/desktop/install',{method:'POST',headers:{...headers,Origin:'https://ssh-manager.test'}})).status,403);
    assert.equal(forwarded,1);
    await new Promise(resolve=>setTimeout(resolve,1600));
    assert.equal((await request('/api/state',{headers})).status,401);
    const next = await form('synthetic-fixture-password');
    const fresh = next.headers['set-cookie'][0].split(';')[0];
    assert.notEqual(fresh,headers.Cookie);
    assert.equal((await request('/logout',{method:'POST',headers:{Cookie:fresh,Origin:'https://ssh-manager.test'}})).status,303);
    assert.equal((await request('/api/state',{headers:{Cookie:fresh}})).status,401);
    let result;
    for(let i=0;i<8;i++){result=await form('wrong');if(result.status===429)break;}
    assert.equal(result.status,429);
  } finally { await close(proxy); await close(upstream); rmSync(dir,{recursive:true,force:true}); }
});
