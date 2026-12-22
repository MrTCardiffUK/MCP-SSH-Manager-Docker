# Headless web access security design

Status: experimental; not approved for production deployment.

Upstream 4.4.16 binds the control plane to 127.0.0.1 and checks Host and a per-run control token on every HTTP request. See [control-plane.js](https://github.com/bvisible/mcp-ssh-manager/blob/099d7e893e5058b7012babecdb50343047e84419/src/control-plane.js).

The internal Node.js proxy must validate an explicitly configured external hostname and reject unexpected browser origins before rewriting Host for the loopback upstream. The headless wrapper embeds the upstream ControlPlane and keeps its freshly generated token in memory. An independent operator login is required before any API request reaches upstream; the proxy discards client-supplied token parameters and headers. The original UI assets are served only after authentication, without embedding upstream tokens. Require HTTPS and a trusted reverse proxy that overwrites X-Forwarded-Proto; keep raw backend access restricted to that proxy. Default published ports to host loopback; do not expose the control plane directly to the Internet.

Deny desktop installation/open/update and agent-engine switching endpoints in the headless distribution. Review local filesystem endpoints and limit container mounts to necessary application data. Never mount the Docker socket or host SSH keys. Run as non-root.

Persist SSH_MANAGER_HOME, the file-based vault key and SSH_MANAGER_KNOWN_HOSTS in a protected volume. Use a separate ephemeral approval socket directory shared by the engine and control plane. Never expose the socket over the network.

Before publishing: test invalid Host, cross-origin requests, missing/invalid sessions, desktop endpoint denial, streaming responses, command approval/denial, shutdown fail-closed behavior, vault persistence and concurrent MCP sessions. Do not claim remote access is supported until these tests pass.

## Review findings and residual risks

- The default bindings, explicit Host/Origin checks, authenticated upstream token, desktop/agent route deny-list and bearer-protected MCP gateway are defense in depth, not a multi-tenant authentication system. The control token identifies a privileged operator, not an ordinary user. The upstream local file browser and terminal are powerful administrative capabilities; do not grant web access to untrusted users.
- SSH host trust is persisted separately from the vault at `/data/known_hosts`; the standard OpenSSH known_hosts path links to that file as well. Upstream uses trust on first use, so verify the initial server fingerprint out of band. Never accept an unexpected changed host key without investigation.
- The vault encrypts credential fields, not host metadata. The master key is stored alongside the vault in the same protected data volume. Encryption therefore does not defend against an attacker with access to the entire volume or running container. Encrypt backups and restrict Docker/Portainer administrators.
- MCP bearer access is powerful. Use dedicated least-privilege SSH accounts and per-server policy/approval; do not assume the Hermes tool allowlist is a server-side permission boundary. A reverse proxy must not log bearer headers or token-bearing URLs.
- Upstream tests are pinned to the matching source revision and run inside the image without external networking. Actions versions are pinned to commits. Publishing is limited to main after both architecture jobs have passed, with package-write permission confined to the publication job. Top-level npm package versions are pinned; base-image and transitive dependency resolution can still change on rebuild. Use exact tested digest and review vulnerability findings before deploying.
- No formal penetration test, independent dependency audit, or comprehensive proxy/recovery test on the NAS has been performed. In particular, the live approval timeout/unavailable broker case remains an explicit acceptance gate. See [final acceptance](acceptance.md).

## Web login

The username is configured explicitly and a separate protected password file is read at startup. The password is verified with salted scrypt and constant-time comparison. A bounded in-memory session table uses random identifiers, Secure HttpOnly SameSite=Strict host-only cookies, eight-hour absolute expiry and logout; active proxied streams are disconnected on expiration/logout. Restart invalidates sessions but not the configured credentials. Login attempts are globally rate-limited and concurrent password verification is bounded. The global limit can temporarily block legitimate operators; it is not a distributed denial-of-service defense. Mutating requests require an exact HTTPS Origin, including login and logout, with cross-site fetch rejection and no CORS. This origin verification is required in addition to cookie attributes. The raw HTTP backend is not a public service: a forwarded-protocol marker can be spoofed by callers with direct backend reachability, so network isolation remains necessary. See [OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
