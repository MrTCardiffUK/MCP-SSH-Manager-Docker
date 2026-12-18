#!/bin/bash
set -eu
umask 077
: "${WEB_ALLOWED_HOSTS:?Configure WEB_ALLOWED_HOSTS}"
: "${MCP_API_KEY_FILE:=/run/secrets/mcp_api_key}"
test -s "$MCP_API_KEY_FILE"
mkdir -p "$SSH_MANAGER_HOME" "$(dirname "$SSH_MANAGER_APPROVAL_SOCKET")"
pids=()
cleanup() {
  trap - EXIT TERM INT
  if (("${#pids[@]}")); then
    kill -TERM "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
ssh-manager control --port 8082 &
pids+=("$!")
for ((i=0;i<100;i++)); do
  test -S "$SSH_MANAGER_APPROVAL_SOCKET" && break
  kill -0 "${pids[0]}"
  sleep 0.1
done
test -S "$SSH_MANAGER_APPROVAL_SOCKET"
node /opt/ssh-manager/web-proxy.mjs &
pids+=("$!")
supergateway --stdio "mcp-ssh-manager" --outputTransport streamableHttp --stateful --host 0.0.0.0 --port 8081 --apiKeyFile "$MCP_API_KEY_FILE" &
pids+=("$!")
wait -n "${pids[@]}" || true
exit 1
