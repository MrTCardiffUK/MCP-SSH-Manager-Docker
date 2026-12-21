#!/usr/bin/env bash
set -euo pipefail
name=ssh-manager-smoke
volume=ssh-manager-smoke-data
tmp=$(mktemp -d)
secret="$tmp/mcp-key"
websecret="$tmp/web-password"
export CI_WEB_PASSWORD="$(python3 -c 'import secrets; print(secrets.token_hex(24))')"
printf '%s' "$CI_WEB_PASSWORD" > "$websecret"
chmod 644 "$websecret"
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
docker run -d --platform "${TEST_PLATFORM:-linux/amd64}" --name "$name" -e SSH_MANAGER_APPROVAL_TIMEOUT_MS=5000 -e WEB_ALLOWED_HOSTS=ssh-manager.test,127.0.0.1:18767 -e WEB_USERNAME=ci-admin -e WEB_PASSWORD_FILE=/run/secrets/web_password -v "$websecret:/run/secrets/web_password:ro" -e MCP_API_KEY_FILE=/run/secrets/mcp_api_key -v "$volume:/data" -v "$secret:/run/secrets/mcp_api_key:ro" --tmpfs /run/ssh-manager:uid=1000,gid=1000,mode=0700 --cap-drop ALL --security-opt no-new-privileges -p 127.0.0.1:18765:8080 -p 127.0.0.1:18766:8081 "$@" ssh-manager:ci
}
run_container
web=http://127.0.0.1:18765
ready=0
for i in {1..120}; do
  test "$(docker inspect -f '{{.State.Running}}' "$name")" = true || exit 1
  web_status=$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' -H 'Host: ssh-manager.test' -H 'X-Forwarded-Proto: https' "$web/" || true)
  mcp_status=$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:18766/mcp || true)
  if [[ "$web_status" == 303 && "$mcp_status" == 401 ]]; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1 || { echo "Services not ready: web=$web_status mcp=$mcp_status"; exit 1; }
expect() {
  local expected=$1; shift
  local actual
  actual=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$@")
  test "$actual" = "$expected" || { echo "Expected $expected, got $actual"; exit 1; }
}
host=(-H 'Host: ssh-manager.test' -H 'X-Forwarded-Proto: https')
expect 426 -H 'Host: ssh-manager.test' "$web/"
origin=(-H 'Origin: https://ssh-manager.test')
expect 403 "$web/"
expect 303 "${host[@]}" "$web/"
expect 200 "${host[@]}" "$web/login"
expect 401 "${host[@]}" "$web/api/state?token=invalid"
expect 401 "${host[@]}" -H 'X-Control-Token: invalid' "$web/app.js"
expect 403 "${host[@]}" -H 'Origin: https://evil.test' "$web/"
expect 403 "${host[@]}" -H 'Sec-Fetch-Site: cross-site' "$web/"
expect 403 "${host[@]}" "$web/api/desktop/install"
expect 403 "${host[@]}" "$web/api/agents/use"
expect 401 -X POST -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"ci","version":"1"}}}' http://127.0.0.1:18766/mcp
login() {
  curl -fsS -D "$tmp/headers" -o /dev/null "${host[@]}" "${origin[@]}" --data-urlencode 'username=ci-admin' --data-urlencode "password=$CI_WEB_PASSWORD" "$web/login"
  grep -qi 'set-cookie: __Host-ssh_manager_session=.*Secure; HttpOnly; SameSite=Strict' "$tmp/headers"
  cookie=$(sed -nE 's/^[Ss]et-[Cc]ookie: ([^;]+);.*/\1/p' "$tmp/headers" | head -n1)
  test -n "$cookie"
}
expect 403 "${host[@]}" --data 'username=ci-admin&password=wrong' "$web/login"
expect 401 "${host[@]}" "${origin[@]}" --data 'username=ci-admin&password=wrong' "$web/login"
login
auth=("${host[@]}" -H "Cookie: $cookie")
expect 200 "${auth[@]}" "$web/"
expect 200 "${auth[@]}" "$web/app.js"
expect 200 "${auth[@]}" "$web/app.css"
expect 200 "${auth[@]}" "$web/api/state"
expect 200 "${auth[@]}" "$web/api/state?token=bogus"
expect 403 "${auth[@]}" -H 'Origin: https://evil.test' "$web/api/state"
expect 403 "${auth[@]}" -X POST "$web/api/desktop/install"
expect 403 "${auth[@]}" "${origin[@]}" -X POST "$web/api/agents/use"
expect 403 "${auth[@]}" -X POST "$web/api/decide"
# Login and assets must not contain an embedded upstream token.
for path in / /app.css; do
  curl -fsS "${auth[@]}" "$web$path" > "$tmp/page"
  if grep -Eq 'token=[a-f0-9]{48}' "$tmp/page"; then echo 'Unexpected control token in response'; exit 1; fi
done
if [[ -n "${CI_BROWSER_MODULE:-}" ]]; then timeout 90 node tests/browser-test.mjs; fi
CI_WEB_COOKIE="$cookie" python3 tests/mcp-test.py before
expect 303 "${auth[@]}" "${origin[@]}" -X POST "$web/logout"
expect 401 "${auth[@]}" "$web/api/state"
echo 'Authenticated web tests and logout passed'
# A separate bounded-rate test after legitimate sessions have completed.
for _ in {1..8}; do
  status=$(curl -s -o /dev/null -w '%{http_code}' "${host[@]}" "${origin[@]}" --data 'username=ci-admin&password=wrong' "$web/login")
  [[ "$status" == 401 || "$status" == 429 ]]
  [[ "$status" != 429 ]] || break
done
expect 429 "${host[@]}" "${origin[@]}" --data 'username=ci-admin&password=wrong' "$web/login"
old_cookie="$cookie"
docker exec "$name" sh -ec 'umask 077; printf persistence-test > /data/.ci-persistence'
docker stop -t 10 "$name" >/dev/null
test "$(docker inspect -f '{{.State.Running}}' "$name")" = false
docker rm "$name" >/dev/null
run_container
ready=0
for i in {1..120}; do
  test "$(docker inspect -f '{{.State.Running}}' "$name")" = true || exit 1
  if docker exec "$name" test -S /run/ssh-manager/approval.sock && [[ "$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' -H 'Host: ssh-manager.test' -H 'X-Forwarded-Proto: https' "$web/" || true)" == 303 ]]; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1
docker exec "$name" sh -ec 'test "$(cat /data/.ci-persistence)" = persistence-test'
docker exec "$name" test -s /home/node/.ssh/known_hosts
echo 'Volume persistence and approval socket recreation passed'
# Restart invalidates sessions, but the same password still works.
expect 401 "${host[@]}" -H "Cookie: $old_cookie" "$web/api/state"
login
CI_WEB_COOKIE="$cookie" python3 tests/mcp-test.py after
# Test the explicit stateless mode without changing the default stateful checks.
docker stop -t 10 "$name" >/dev/null
docker rm "$name" >/dev/null
run_container -e MCP_STATEFUL=false
ready=0
for i in {1..120}; do
  test "$(docker inspect -f '{{.State.Running}}' "$name")" = true || exit 1
  if [[ "$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:18766/mcp || true)" == 401 ]]; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1
expect 401 -X POST -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"ci","version":"1"}}}' http://127.0.0.1:18766/mcp
expect 405 -H 'Authorization: Bearer ci-only-test-key-not-for-deployment' -H 'Accept: text/event-stream' http://127.0.0.1:18766/mcp
python3 tests/mcp-test.py stateless
echo 'Smoke tests passed'
