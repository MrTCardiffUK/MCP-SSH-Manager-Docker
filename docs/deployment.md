# Deployment (Docker Compose / Portainer)

Use an isolated test deployment first. Do not connect an unrestricted administrator account. Keep both services private.

## Prepare the Docker host

1. On the Docker host, create a private directory for the MCP bearer credential, owned by the administrator. Generate a unique random value (for example, `openssl rand -hex 32`) into a file with owner-only access. The container runs as UID 1000; make the file readable by that UID (for example, set owner UID 1000 and mode 0600). Do not commit, print, or copy the value into a stack file. This is distinct from SSH credentials and the per-start web control token.
2. For a registry deployment, check the GitHub Actions publish job succeeded. Choose its reported candidate tag or preferably the verified manifest digest. GHCR package access follows GitHub registry settings; if it is not publicly readable, configure an authorized GHCR registry in Portainer. Do not change package visibility merely to deploy privately.
3. Configure the stack environment:
   
   | Variable | Example / purpose |
   |---|---|
   | `SSH_MANAGER_IMAGE` | `ghcr.io/mrtcardiffuk/mcp-ssh-manager-docker:sha-<successful-commit>` (Portainer image stack only; use actual tag or digest) |
   | `WEB_ALLOWED_HOSTS` | `ssh-manager.home` (exact HTTPS hostname, including port if nonstandard) |
   | `MCP_API_KEY_PATH` | absolute path of the bearer key file on the Docker host |
   | `WEB_BIND_IP`, `MCP_BIND_IP` | default `127.0.0.1` |
   | `WEB_PORT`, `MCP_PORT` | defaults `8765`, `8766` |

For Portainer, create a **test** stack with the contents of [compose.portainer.yaml](../compose.portainer.yaml), add the environment variables in the stack editor and deploy. For local development use `docker compose up -d --build` with a populated local `.env`. Never put the actual key in source control. Check the container is up and its logs report the control UI startup; those logs include a sensitive per-start access URL, so keep them private.

## Network and web access

The web service on container port 8080 forwards to a control plane bound to container loopback. Configure a trusted HTTPS reverse proxy with independent operator authentication and preserve the exact external Host header. Forward streaming responses without buffering. The upstream control token is still required; retrieve the current access URL privately from the container log and use its token at the configured HTTPS hostname. Do not include query strings or Authorization headers in reverse-proxy access logs. Keep the token out of shell history, screenshots and shared bookmarks.

MCP listens on container port 8081, path `/mcp`, with bearer authentication. A reverse proxy for remote clients must use HTTPS, preserve the Authorization and MCP session/protocol headers, and support SSE/streamable HTTP without buffering. Do not expose either raw port to the Internet.

On the same Docker host, a separate trusted Docker network may connect Hermes to the MCP container by service name; default Compose networks are separate per stack. If using a shared network, limit membership to the trusted client and proxy and keep host-published ports loopback-only. Use HTTPS when traffic leaves that host. The proxy itself must be able to reach the container; a proxy in another container cannot reach the host's loopback address simply by using its own loopback. Do not disable TLS verification to fix a private CA problem; install the CA.

## Persistence and recovery

The named volume at `/data` contains vault data, the file-based vault master key, trusted SSH host keys and other application state. Container replacement retains it; removing the volume destroys it. Volume data and the local master key together are sensitive: use encrypted, access-controlled backups. Keep separate, protected upstream recovery exports and test restore on a disposable volume first.

Use the same Portainer stack name and volume on replacement. Back up before any update. If moving from an earlier pre-release build, trust was stored in the disposable container home; verify remote fingerprints from a trusted source before registering host trust in the new persistent file. Never disable host verification. Do not enable unattended updates of the experimental `edge` tag.

Follow the [acceptance checklist](acceptance.md) before using live accounts.
