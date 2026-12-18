# Acceptance checklist

This is an experimental candidate. Automated tests are recorded in the Actions run for the exact image commit; a green upstream unit test is not proof of live-stack integration.

| Stage | Validation | Status |
|---|---|---|
| 14 | Disposable real SSH fixture, authenticated MCP discovery/list/execute | Passed AMD64/ARM64 |
| 15A | Actual allow and deny through authenticated control UI API | Passed AMD64/ARM64 |
| 15B | Approval timeout and unavailable broker in the deployed stack | Deferred; upstream approval tests passed, full Docker failure-path test outstanding |
| 16 | Encrypted fixture vault, persisted trust file and reauthentication after container replacement | Passed AMD64/ARM64 |
| 17 | Independent concurrent MCP sessions, matching results and web event stream | Passed AMD64/ARM64 |
| 18 | Security design review, packaged policy, host-key verification and log-redaction tests | Review documented; see candidate CI |
| 19 | Multi-platform GHCR candidate publication gated on both test jobs | See publish job |
| 20 | Daily upstream package release check | Scheduled, no automatic updates |
| 21 | Portainer and reverse-proxy deployment guide | Documented; live deployment pending |
| 22 | Hermes MCP progressive disclosure and approval | Config documented; installed-version/model verification pending |

Stages 14–17 evidence: [CI run 50281748440](https://github.com/MrTCardiffUK/MCP-SSH-Manager-Docker/actions/runs/50281748440).

## Final deployment test

Use a disposable vault/volume, temporary MCP key, and a low-privilege disposable SSH account. Do not run failure simulations on a production system. Keep real credentials and secrets out of captured evidence.

- [ ] Deploy an exact successful candidate digest on the NAS via Portainer. Confirm intended architecture, non-root status, restricted mounts, and loopback bindings.
- [ ] Verify HTTPS, upstream token enforcement, independent web proxy authentication, invalid bearer rejection, and working event streams. Confirm no direct Internet access and secret-bearing logs are private.
- [ ] Register the test account securely and verify its host fingerprint independently.
- [ ] Discover server list and execute a harmless command from Hermes, with Tool Search enabled. Verify the actual tool traces and check the restricted tool exposure in the profile.
- [ ] Verify the UI allows a legitimate test request when approved and denies one when rejected.
- [ ] Verify timeout and unavailable approval broker fail closed in the isolated deployment (stage 15B). Do not proceed to production if a command runs without required approval.
- [ ] Replace the container while retaining its volume: verify state and trusted host identity persist, a fresh web token works, and a new MCP session can reauthenticate.
- [ ] Exercise encrypted backup and recovery in a separate disposable volume.
- [ ] Review the candidate image's vulnerability scan using your available local scanner, including OS and npm dependencies. Review any high/critical findings before use; CI is not a comprehensive security audit.
- [ ] Confirm update/rollback plan: retain prior digest and encrypted backup, avoid unattended upgrades, and recover using the original or compatible volume only.

Production use is not approved just because CI passes.
