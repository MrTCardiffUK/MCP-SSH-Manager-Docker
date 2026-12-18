# Headless web access security design

Status: experimental; not approved for production deployment.

Upstream 4.4.12 binds the control plane to 127.0.0.1 and checks Host and a per-run control token on every HTTP request. See [control-plane.js](https://github.com/bvisible/mcp-ssh-manager/blob/main/src/control-plane.js).

The proposed internal Node.js proxy must validate an explicitly configured external hostname and reject unexpected browser origins before rewriting Host for the loopback upstream. It must preserve upstream token validation, never inject a privileged token, and avoid logging query strings or credentials. Require HTTPS and independent authentication at the external reverse proxy for remote access. Default published ports to host loopback; do not expose the control plane directly to the Internet.

Deny desktop installation/open/update and agent-engine switching endpoints in the headless distribution. Review local filesystem endpoints and limit container mounts to necessary application data. Never mount the Docker socket or host SSH keys. Run as non-root.

Persist SSH_MANAGER_HOME and file-based vault key in a protected volume. Use a separate ephemeral approval socket directory shared by the engine and control plane. Never expose the socket over the network.

Before publishing: test invalid Host, cross-origin requests, missing/invalid tokens, desktop endpoint denial, streaming responses, command approval/denial, shutdown fail-closed behavior, vault persistence and concurrent MCP sessions. Do not claim remote access is supported until these tests pass.
