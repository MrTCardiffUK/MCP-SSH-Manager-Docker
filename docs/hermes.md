# Hermes integration

Hermes has a native HTTP MCP client and an on-demand Tool Search mechanism; no bespoke bridge plugin is necessary. The server's tool catalog is discovered on connection; the client can defer full tool schemas until they are required by the model.

For your test Hermes profile, merge the following into its existing `config.yaml`. Do not replace existing `tools` or `mcp_servers` entries.

```yaml
mcp_servers:
  ssh_manager:
    url: "https://ssh-mcp.example.internal/mcp"
    headers:
      Authorization: "Bearer ${SSH_MANAGER_MCP_API_KEY}"
    timeout: 180
    connect_timeout: 60
    tools:
      include:
        - ssh_list_servers
      resources: false
      prompts: false

tools:
  tool_search:
    enabled: "on"
```

Replace the hostname with the reachable, trusted MCP endpoint. Store the same bearer value from the Docker host in the protected Hermes profile `.env` as `SSH_MANAGER_MCP_API_KEY`, not in the YAML. For a same-host private Docker network, the endpoint may be `http://ssh-manager:8081/mcp` if the service name resolves there. Do not use plain HTTP across an untrusted network.

Restart the test profile or reload MCP using the supported Hermes command for its installed version. Check MCP discovery and model-visible tool calls. Start with the server-list tool; its result should list only configured server metadata. Ask Hermes to search for the SSH manager server-list capability and use `tool_describe` and `tool_call` if deferred. Inspect actual tool traces rather than accepting the model's claim. After this passes, add `ssh_execute` to the include list for a disposable low-privilege remote account and request a harmless identification command. Leave upstream human approval and server policy enabled; tool search changes schema visibility, not authorization. Check approval allow and deny from the UI.

For the real deployment, assess the installed Hermes version and local model's ability to reliably search and describe tools. An eager small allowlist is the fallback if the model struggles. Only expand the allowlist as required; it is a client-side exposure control, not a replacement for server-side SSH restrictions.

Official references: [Hermes Tool Search](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/tool-search.md) and [Hermes MCP configuration](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/mcp.md).
