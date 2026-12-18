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
