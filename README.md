# MCP SSH Manager — Docker

A headless Docker distribution of [bvisible/mcp-ssh-manager](https://github.com/bvisible/mcp-ssh-manager). It packages the upstream SSH engine and control UI with a configurable Streamable HTTP MCP gateway (stateful by default), a protected web proxy and persistent configuration. Upstream engine 4.4.16 and Supergateway 4.5.0 are pinned.

**Status: experimental release candidate.** CI validates Linux AMD64 and ARM64. Live Portainer/Hermes validation is still required; do not expose either port to the public Internet.

## Start here

- [Deployment and Portainer guide](docs/deployment.md)
- [Hermes integration and on-demand tools](docs/hermes.md)
- [Security model and limitations](docs/security-design.md)
- [Final acceptance checklist](docs/acceptance.md)
- [GitHub Actions results](../../actions)

Local builds use `compose.yaml` and `.env.example`. Registry deployments use `compose.portainer.yaml` and the image tag/digest of a successful candidate. The two architectures are tested before the workflow publishes an image index; the publication job uploads the actual images tested, not an untested rebuild. `edge` is a moving experimental tag; pin the digest for deployment. No production `latest` tag is published.

The daily upstream watch compares the npm latest versions against the Dockerfile pins. When versions differ, it opens or updates one tracking issue and closes it once both pins match again. Registry and GitHub API errors still fail the check. No updates or deployments happen automatically. Review a new release, update the matching upstream test-fixture revision and rerun CI before upgrading.

Upstream MCP SSH Manager is MIT-licensed; see its [license](https://github.com/bvisible/mcp-ssh-manager/blob/099d7e893e5058b7012babecdb50343047e84419/LICENSE). This repository is a Docker wrapper, not an independent SSH engine.
