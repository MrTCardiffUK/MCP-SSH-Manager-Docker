#!/usr/bin/env bash
set -euo pipefail
name=ssh-manager-smoke
secret=$(mktemp)
printf '%s' 'ci-only-test-key-not-for-deployment' > "$secret"
chmod 644 "$secret"
cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  rm -f "$secret"
}
trap cleanup EXIT
docker run -d --name "$name" -e WEB_ALLOWED_HOSTS=ssh-manager.test -e MCP_API_KEY_FILE=/run/secrets/mcp_api_key -v "$secret:/run/secrets/mcp_api_key:ro" --tmpfs /run/ssh-manager:uid=1000,gid=1000,mode=0700 --cap-drop ALL --security-opt no-new-privileges -p 127.0.0.1:18765:8080 -p 127.0.0.1:18766:8081 ssh-manager:ci
web=http://127.0.0.1:18765
for i in {1..60}; do
  if curl -s --max-time 2 -o /dev/null -H 'Host: ssh-manager.test' "$web/"; then break; fi
  sleep 1
done
expect() {
  local expected=$1; shift
  local actual
  actual=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$@")
  test "$actual" = "$expected" || { echo "Expected $expected, got $actual"; exit 1; }
}
expect 403 "$web/"
expect 401 -H 'Host: ssh-manager.test' "$web/"
expect 401 -H 'Host: ssh-manager.test' "$web/?token=invalid"
expect 403 -H 'Host: ssh-manager.test' -H 'Origin: https://evil.test' "$web/"
expect 403 -H 'Host: ssh-manager.test' -H 'Sec-Fetch-Site: cross-site' "$web/"
expect 403 -H 'Host: ssh-manager.test' "$web/api/desktop/install"
expect 403 -H 'Host: ssh-manager.test' "$web/api/agents/use"
expect 401 -X POST -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"ci","version":"1"}}}' http://127.0.0.1:18766/mcp
test "$(docker inspect -f '{{.State.Running}}' "$name")" = true
# Exercise the authenticated MCP protocol using the host Python runtime.
python3 tests/mcp-test.py
docker stop -t 10 "$name" >/dev/null
test "$(docker inspect -f '{{.State.Running}}' "$name")" = false
echo 'Smoke tests passed'
