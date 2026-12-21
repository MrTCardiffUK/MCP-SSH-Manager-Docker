import json
import os
import select
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

URL = "http://127.0.0.1:18766/mcp"
base_headers = {
    "Authorization": "Bearer ci-only-test-key-not-for-deployment",
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
}

def call(method, params=None, request_id=None, headers=None):
    if headers is None:
        headers = primary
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

def initialize(stateful=True):
    headers = base_headers.copy()
    result = call("initialize", {
        "protocolVersion": "2025-03-26",
        "capabilities": {},
        "clientInfo": {"name": "docker-ci", "version": "1"},
    }, 1, headers)
    assert ("Mcp-Session-Id" in headers) == stateful, "Unexpected MCP session ID behavior"
    headers["MCP-Protocol-Version"] = result["protocolVersion"]
    call("notifications/initialized", headers=headers)
    tools = call("tools/list", {}, 2, headers)["tools"]
    assert tools and all("name" in t and "inputSchema" in t for t in tools)
    assert {"ssh_list_servers", "ssh_execute"} <= {t["name"] for t in tools}
    return headers

if len(sys.argv) > 1 and sys.argv[1] == "stateless":
    headers = initialize(stateful=False)
    result = call("tools/call", {"name": "ssh_list_servers", "arguments": {}}, 3, headers)
    assert not result.get("isError"), "Stateless read-only tool call failed"
    assert "Mcp-Session-Id" not in headers
    print("Authenticated stateless MCP discovery and read-only tool call passed")
    sys.exit(0)

primary = initialize()
print("Authenticated MCP discovery passed")

def tool_json(name, arguments, request_id, headers=None):
    result = call("tools/call", {"name": name, "arguments": arguments}, request_id, headers)
    assert not result.get("isError"), name + " failed"
    return json.loads(result["content"][0]["text"])

def verify_fixture(headers=None, request_id=3, marker="docker-ci-marker"):
    listed = tool_json("ssh_list_servers", {}, request_id, headers)
    assert any(s["name"] == "ci_fixture" and s["host"] == "127.0.0.1" and
               int(s["port"]) == 22222 and s["user"] == "fixture" for s in listed)
    result = tool_json("ssh_execute", {"server": "ci_fixture",
        "command": "printf " + marker, "timeout": 10000}, request_id + 1, headers)
    assert result["code"] == 0 and result["success"] is True and result["stdout"].strip() == marker, "Fixture did not return expected stdout"

def web(method, path, payload=None):
    req = urllib.request.Request("http://127.0.0.1:18765" + path,
        None if payload is None else json.dumps(payload).encode(),
        {"Host": "ssh-manager.test", "X-Forwarded-Proto": "https", "Cookie": os.environ["CI_WEB_COOKIE"], "Origin": "https://ssh-manager.test",
         "Content-Type": "application/json"}, method=method)
    with urllib.request.urlopen(req, timeout=15) as response:
        return json.load(response)

def verify_vault():
    status = web("GET", "/api/vault/status")
    assert status["exists"] and status["readable"] and status["secrets"] >= 1
    # Inspect only this disposable fixture's encrypted field, inside CI.
    # No vault content or fixture credential is emitted to logs.
    subprocess.run(["docker", "exec", "-i", "ssh-manager-smoke", "node", "-e",
        """const fs = require('node:fs');
const fixture = JSON.parse(fs.readFileSync('/data/vault.json','utf8')).servers.ci_fixture;
const sample = fs.readFileSync(0,'utf8');
if (!fixture || typeof fixture.password !== 'string' ||
    !fixture.password.startsWith('v1:') || fixture.password.includes(sample)) process.exit(1);
"""], input=password, text=True, check=True, timeout=15)
    print("Disposable fixture vault encryption and readability passed")

def verify_web_stream():
    req = urllib.request.Request("http://127.0.0.1:18765/api/events",
        headers={"Host":"ssh-manager.test", "X-Forwarded-Proto":"https", "Cookie":os.environ["CI_WEB_COOKIE"], "Origin":"https://ssh-manager.test",
                 "Accept":"text/event-stream"})
    with urllib.request.urlopen(req, timeout=10) as response:
        assert "text/event-stream" in response.headers.get("Content-Type", "")
        assert response.readline().strip() == b": connected"
    print("Web SSE streaming passed")

# Start an isolated SSH fixture using the packaged ssh2 dependency.
password = os.environ["CI_FIXTURE_PASSWORD"]
phase = sys.argv[1] if len(sys.argv) > 1 else "before"
assert phase in ("before", "after")
fixture = r"""
const {Server}=require('/usr/local/lib/node_modules/mcp-ssh-manager/node_modules/ssh2');
const fs=require('node:fs');
const {key,password}=JSON.parse(fs.readFileSync(0,'utf8'));
const server=new Server({hostKeys:[key]},client=>{
  client.on('error',()=>{});
  client.on('authentication',ctx=>{
    if(ctx.method==='password' && ctx.username==='fixture' && ctx.password===password) ctx.accept(); else ctx.reject(['password']);
  });
  client.on('ready',()=>client.on('session',accept=>accept().on('exec',(accept,reject,info)=>{
    const stream=accept();
    const match=info.command.match(/printf (docker-ci-marker(?:-[ab])?)(?![a-z-])/);
    if(match) {stream.write(match[1]);stream.exit(0);}
    else {stream.exit(1);}
    stream.end();
  })));
});
server.listen(22222,'127.0.0.1',()=>console.log('fixture-ready'));
"""
with open(os.environ["CI_FIXTURE_KEY"], "r") as key:
    fixture_input = json.dumps({"key": key.read(), "password": password})
proc = subprocess.Popen(["docker","exec","-i","ssh-manager-smoke","node","-e",fixture],
    stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
proc.stdin.write(fixture_input)
proc.stdin.close()
try:
    assert select.select([proc.stdout],[],[],15)[0], "SSH fixture startup timed out"
    assert proc.stdout.readline().strip() == "fixture-ready"
    config = {"name":"ci_fixture","host":"127.0.0.1","port":22222,"user":"fixture",
              "password":password,"approval":"never"}
    if phase == "after":
        # Do not register or modify the server before this verification.
        verify_vault()
        subprocess.run(["docker", "exec", "ssh-manager-smoke", "test", "-s", "/data/known_hosts"], check=True)
        verify_fixture()
        assert web("DELETE","/api/servers?name=ci_fixture")["ok"]
        print("Encrypted vault reauthentication after container replacement passed")
        sys.exit(0)

    assert web("POST","/api/servers",config)["ok"]
    verify_fixture()
    subprocess.run(["docker", "exec", "ssh-manager-smoke", "test", "-s", "/data/known_hosts"], check=True)
    verify_web_stream()
    # Independent sessions, identical request IDs, distinct command responses.
    secondary = initialize()
    assert secondary["Mcp-Session-Id"] != primary["Mcp-Session-Id"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        a = pool.submit(verify_fixture, primary, 20, "docker-ci-marker-a")
        b = pool.submit(verify_fixture, secondary, 20, "docker-ci-marker-b")
        a.result(timeout=35)
        b.result(timeout=35)
    print("Concurrent independent MCP sessions passed")
    # Exercise actual approval decisions through the authenticated web API.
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
                assert not result.get("isError")
                output = json.loads(result["content"][0]["text"])
                assert output["code"] == 0 and output["stdout"].strip() == "docker-ci-marker"
            else:
                assert result.get("isError"), "Denied command did not return an error"
            assert not web("GET","/api/state")["pending"]
            print("End-to-end approval "+decision+" passed")
    # Preserve the fixture for the replacement-container test.
    assert web("POST","/api/servers",config)["ok"]
    verify_vault()
    print("End-to-end web vault and MCP SSH execution passed")
finally:
    proc.terminate()
    proc.wait(timeout=10)
