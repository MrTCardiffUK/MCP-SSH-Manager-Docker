#!/bin/bash
set -eu
umask 077
: "${WEB_ALLOWED_HOSTS:?Configure WEB_ALLOWED_HOSTS}"
: "${MCP_API_KEY_FILE:=/run/secrets/mcp_api_key}"
test -s "$MCP_API_KEY_FILE"
# Preserve existing behavior unless stateless mode is explicitly requested.
mcp_session_args=()
case "${MCP_STATEFUL:-true}" in
  true) mcp_session_args+=(--stateful) ;;
  false) ;;
  *) echo "MCP_STATEFUL must be true or false" >&2; exit 1 ;;
esac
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
node /opt/ssh-manager/headless-control.mjs &
pids+=("$!")
for ((i=0;i<100;i++)); do
  test -S "$SSH_MANAGER_APPROVAL_SOCKET" && break
  kill -0 "${pids[0]}"
  sleep 0.1
done
test -S "$SSH_MANAGER_APPROVAL_SOCKET"
supergateway --stdio "mcp-ssh-manager" --outputTransport streamableHttp "${mcp_session_args[@]}" --host 0.0.0.0 --port 8081 --apiKeyFile "$MCP_API_KEY_FILE" &
pids+=("$!")
wait -n "${pids[@]}" || true
exit 1
