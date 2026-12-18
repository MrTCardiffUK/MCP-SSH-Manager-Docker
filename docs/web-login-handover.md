# Web login and browser compatibility — handover

## Current state (2026-12-18)
- Existing image baseline commit `9258c15137520fd7fbbd1e7a68fb32a316788ac0`; AMD64 and ARM64 CI passed in run 50282678941. This does not establish browser compatibility.
- NAS deployment is running after correcting the API key bind mount from a directory to a regular file and recreating the container. Web port 8765, MCP port 8766. Nginx HTTPS proxy not yet configured at last report.
- Browser shows a white screen even after adding IP:port to WEB_ALLOWED_HOSTS and using the ephemeral token. Root without token returned 401 as expected. Actual cause remains unknown. Direct HTTP is not the supported HTTPS deployment.
- No login implementation has been committed. Do not claim the problem is fixed.

## Implementation plan
1. Inspect upstream v4.4.12 source (https://github.com/bvisible/mcp-ssh-manager), especially control server, HTML, JS initialisation, token validation, SSE and browser API requests. Record exact paths and findings. Reproduce blank screen in real browser with console and network capture, including HTTPS deployment.
2. Design a wrapper login using persistent username and password secret (prefer password hash or protected secret file), secure HttpOnly SameSite cookies, bounded expiring sessions, logout, CSRF protection and bounded login throttling. Keep HTTPS and host/origin checks. Never expose upstream token in logs, URLs or browser unless strictly necessary and reviewed. Use supported upstream token configuration if available; otherwise inspect a safe private handoff from the control process. Do not weaken SSH approvals or MCP bearer authentication.
3. Implement on a development branch; update start.sh, web-proxy.mjs, Dockerfile, compose examples and documentation as required. Preserve nonroot execution, persistent vault and known_hosts, blocked desktop routes and separate MCP credentials. Avoid forking upstream if feasible.
4. Update tests/smoke.sh and tests/mcp-test.py for new login flow. Test unauthenticated access, wrong password, throttling, session expiry/logout, CSRF, host/origin rejection, token non-disclosure, SSE, approvals, MCP regression and container replacement. Add real browser test with HTTPS, successful login and visible rendered UI; capture console errors. Never publish an untested fix.
5. Verify actual AMD64/ARM64 workflow logs and image publication. Deploy pinned tested digest to NAS only after CI succeeds; preserve volume, configure HTTPS Nginx and local DNS, verify browser and Hermes live. Rotate previously exposed control tokens. Do not expose raw ports publicly. Check anonymous GHCR pull separately.

## Resume instructions
Read this file and existing docs/security-design.md, docs/deployment.md, web-proxy.mjs, start.sh and tests. Continue at step 1; update this handover with evidence and commit IDs after each completed stage. User wants implementation rather than repeated planning, with no unnecessary approvals. Existing image remains unchanged. Deferred acceptance checks include approval broker timeout/unavailability and vulnerability review.
