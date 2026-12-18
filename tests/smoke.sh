#!/usr/bin/env bash
set -euo pipefail
name=ssh-manager-smoke
volume=ssh-manager-smoke-data
tmp=$(mktemp -d)
secret="$tmp/mcp-key"
CI_FIXTURE_KEY="$tmp/fixture.pem"
export CI_FIXTURE_KEY
openssl genrsa -traditional -out "$CI_FIXTURE_KEY" 2048 2>/dev/null
CI_FIXTURE_PASSWORD=$(python3 -c 'import secrets; print(secrets.token_hex(24))')
export CI_FIXTURE_PASSWORD
printf '%s' 'ci-only-test-key-not-for-deployment' > "$secret"
chmod 644 "$secret"
cleanup() {
  local rc=$?
  if ((rc != 0)); then docker logs "$name" 2>&1 | sed -E "s/(token=)[^ &]+/\\1[REDACTED]/g" || true; fi
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
docker volume create "$volume" >/dev/null
run_container() {
docker run -d --platform "${TEST_PLATFORM:-linux/amd64}" --name "$name" -e SSH_MANAGER_APPROVAL_TIMEOUT_MS=5000 -e WEB_ALLOWED_HOSTS=ssh-manager.test -e MCP_API_KEY_FILE=/run/secrets/mcp_api_key -v "$volume:/data" -v "$secret:/run/secrets/mcp_api_key:ro" --tmpfs /run/ssh-manager:uid=1000,gid=1000,mode=0700 --cap-drop ALL --security-opt no-new-privileges -p 127.0.0.1:18765:8080 -p 127.0.0.1:18766:8081 ssh-manager:ci
}
run_container
web=http://127.0.0.1:18765
ready=0
for i in {1..120}; do
  test "$(docker inspect -f '{{.State.Running}}' "$name")" = true || exit 1
  web_status=$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' -H 'Host: ssh-manager.test' "$web/" || true)
  mcp_status=$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:18766/mcp || true)
  if [[ "$web_status" == 401 && "$mcp_status" == 401 ]]; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1 || { echo "Services not ready: web=$web_status mcp=$mcp_status"; exit 1; }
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
# Obtain the ephemeral control token from the isolated test container only.
token=$(docker logs "$name" 2>&1 | sed -nE 's/.*[?&]token=([A-Za-z0-9_-]+).*/\1/p' | head -n 1)
test -n "$token" || { echo "Control token not found"; exit 1; }
auth=(-H 'Host: ssh-manager.test' -H "X-Control-Token: $token")
expect 200 "${auth[@]}" "$web/"
expect 200 "${auth[@]}" "$web/app.js"
expect 200 "${auth[@]}" "$web/app.css"
expect 200 "${auth[@]}" "$web/api/state"
expect 200 "${auth[@]}" -H 'Origin: https://ssh-manager.test' "$web/api/state"
expect 403 "${auth[@]}" -H 'Origin: https://evil.test' "$web/api/state"
expect 403 "${auth[@]}" -X POST "$web/api/desktop/install"
expect 403 "${auth[@]}" -X POST "$web/api/agents/use"
echo 'Authenticated web tests passed'
# Exercise the authenticated MCP protocol using the host Python runtime.
CI_CONTROL_TOKEN="$token" python3 tests/mcp-test.py before
docker exec "$name" sh -ec 'umask 077; printf persistence-test > /data/.ci-persistence'
docker stop -t 10 "$name" >/dev/null
test "$(docker inspect -f '{{.State.Running}}' "$name")" = false
docker rm "$name" >/dev/null
run_container
ready=0
for i in {1..120}; do
  test "$(docker inspect -f '{{.State.Running}}' "$name")" = true || exit 1
  if docker exec "$name" test -S /run/ssh-manager/approval.sock && [[ "$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' -H 'Host: ssh-manager.test' "$web/" || true)" == 401 ]]; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1
docker exec "$name" sh -ec 'test "$(cat /data/.ci-persistence)" = persistence-test'
docker exec "$name" test -s /home/node/.ssh/known_hosts
echo 'Volume persistence and approval socket recreation passed'
# The replacement has a fresh control token and new MCP session.
token=$(docker logs "$name" 2>&1 | sed -nE 's/.*[?&]token=([A-Za-z0-9_-]+).*/\1/p' | head -n 1)
test -n "$token"
CI_CONTROL_TOKEN="$token" python3 tests/mcp-test.py after
echo 'Smoke tests passed'
