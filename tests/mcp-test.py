import json
import urllib.request

URL = "http://127.0.0.1:18766/mcp"
headers = {
    "Authorization": "Bearer ci-only-test-key-not-for-deployment",
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
}

def call(method, params=None, request_id=None):
    payload = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        payload["params"] = params
    if request_id is not None:
        payload["id"] = request_id
    request = urllib.request.Request(URL, json.dumps(payload).encode(), headers)
    with urllib.request.urlopen(request, timeout=30) as response:
        session = response.headers.get("Mcp-Session-Id")
        if session:
            headers["Mcp-Session-Id"] = session
        if request_id is None:
            return
        if "text/event-stream" in response.headers.get("Content-Type", ""):
            for line in response:
                if line.startswith(b"data:"):
                    result = json.loads(line[5:])
                    if result.get("id") == request_id:
                        break
            else:
                raise AssertionError("No matching MCP response")
        else:
            result = json.load(response)
        assert "error" not in result, result
        assert result.get("id") == request_id, result
        return result["result"]

result = call("initialize", {
    "protocolVersion": "2025-03-26",
    "capabilities": {},
    "clientInfo": {"name": "docker-ci", "version": "1"},
}, 1)
assert "Mcp-Session-Id" in headers, "Missing stateful session ID"
headers["MCP-Protocol-Version"] = result["protocolVersion"]
call("notifications/initialized")
tools = call("tools/list", {}, 2)["tools"]
assert tools, "No MCP tools discovered"
assert all("name" in tool and "inputSchema" in tool for tool in tools)
print("Authenticated MCP discovery passed:", len(tools), "tools")

# Start an isolated SSH fixture using the packaged ssh2 dependency.
import subprocess
import time
import secrets
password = secrets.token_hex(24)
fixture = r"""
const {Server}=require('/usr/local/lib/node_modules/mcp-ssh-manager/node_modules/ssh2');
const crypto=require('node:crypto');
const key=crypto.generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs1',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}}).privateKey;
const server=new Server({hostKeys:[key]},client=>{
  client.on('error',()=>{});
  client.on('authentication',ctx=>{
    if(ctx.method==='password' && ctx.username==='fixture' && ctx.password===process.argv[1]) ctx.accept(); else ctx.reject(['password']);
  });
  client.on('ready',()=>client.on('session',accept=>accept().on('exec',(accept,reject,info)=>{
    const stream=accept();
    if(info.command.includes('printf docker-ci-marker')) {stream.write('docker-ci-marker');stream.exit(0);}
    else {stream.exit(1);}
    stream.end();
  })));
});
server.listen(22222,'127.0.0.1',()=>console.log('fixture-ready'));
"""
proc = subprocess.Popen(["docker","exec","ssh-manager-smoke","node","-e",fixture,password],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    import select
    assert select.select([proc.stdout],[],[],15)[0], "SSH fixture startup timed out"
    assert proc.stdout.readline().strip() == "fixture-ready"
    import os
    token = os.environ["CI_CONTROL_TOKEN"]
    def web(method, path, payload=None):
        req = urllib.request.Request("http://127.0.0.1:18765"+path,
            None if payload is None else json.dumps(payload).encode(),
            {"Host":"ssh-manager.test","X-Control-Token":token,"Content-Type":"application/json"},method=method)
        with urllib.request.urlopen(req,timeout=15) as response:
            return json.load(response)
    assert web("POST","/api/servers",{"name":"ci_fixture","host":"127.0.0.1","port":22222,"user":"fixture","password":password,"approval":"never"})["ok"]
    listed = call("tools/call",{"name":"ssh_list_servers","arguments":{}},3)
    assert not listed.get("isError") and "ci_fixture" in json.dumps(listed)
    executed = call("tools/call",{"name":"ssh_execute","arguments":{"server":"ci_fixture","command":"printf docker-ci-marker","timeout":10000}},4)
    assert not executed.get("isError") and "docker-ci-marker" in json.dumps(executed), json.dumps(executed).replace(password, "[redacted]")
    # Exercise actual approval decisions through the authenticated web API.
    from concurrent.futures import ThreadPoolExecutor
    assert web("POST","/api/servers",{"name":"ci_fixture","host":"127.0.0.1","port":22222,"user":"fixture","password":password,"approval":"always"})["ok"]
    def execute(request_id):
        return call("tools/call",{"name":"ssh_execute","arguments":{"server":"ci_fixture","command":"printf docker-ci-marker","timeout":10000}},request_id)
    with ThreadPoolExecutor(max_workers=1) as pool:
        for request_id, decision in [(5,"allow"),(6,"deny")]:
            future = pool.submit(execute,request_id)
            deadline = time.monotonic()+10
            pending = []
            while time.monotonic()<deadline:
                pending = web("GET","/api/state")["pending"]
                if pending:
                    break
                assert not future.done(), "Command completed before approval"
                time.sleep(0.1)
            assert len(pending)==1, "Expected one pending approval"
            assert not future.done(), "Command completed before decision"
            assert web("POST","/api/decide",{"id":pending[0]["id"],"decision":decision})["ok"]
            result = future.result(timeout=20)
            if decision=="allow":
                assert not result.get("isError") and "docker-ci-marker" in json.dumps(result)
            else:
                assert result.get("isError"), "Denied command did not return an error"
            assert not web("GET","/api/state")["pending"]
            print("End-to-end approval "+decision+" passed")
    assert web("DELETE","/api/servers?name=ci_fixture")["ok"]
    print("End-to-end web vault and MCP SSH execution passed")
finally:
    proc.terminate()
    proc.wait(timeout=10)
