FROM node:22-bookworm-slim
ARG SSH_MANAGER_VERSION=4.4.16
ARG SUPERGATEWAY_VERSION=4.5.0
LABEL org.opencontainers.image.source="https://github.com/MrTCardiffUK/MCP-SSH-Manager-Docker" \
      org.opencontainers.image.description="Experimental headless Docker wrapper for MCP SSH Manager"
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssh-client rsync sshpass tini && rm -rf /var/lib/apt/lists/*
RUN npm install --global --omit=dev --ignore-scripts mcp-ssh-manager@${SSH_MANAGER_VERSION} supergateway@${SUPERGATEWAY_VERSION} && npm cache clean --force
ENV HOME=/home/node \
    SSH_MANAGER_HOME=/data \
    SSH_MANAGER_VAULT=/data/vault.json \
    SSH_MANAGER_KEY_SOURCE=file \
    SSH_MANAGER_KNOWN_HOSTS=/data/known_hosts \
    SSH_MANAGER_APPROVAL_SOCKET=/run/ssh-manager/approval.sock
RUN mkdir -p /data /run/ssh-manager /opt/ssh-manager && chown node:node /data /run/ssh-manager && chmod 700 /data /run/ssh-manager
# Keep system OpenSSH (e.g. rsync) and the SSH engine on the same trust store.
RUN install -d -o node -g node -m 0700 /home/node/.ssh && ln -s /data/known_hosts /home/node/.ssh/known_hosts
COPY web-proxy.mjs headless-control.mjs start.sh /opt/ssh-manager/
WORKDIR /home/node
USER node
EXPOSE 8080 8081
ENTRYPOINT ["/usr/bin/tini", "-g", "--"]
CMD ["/bin/bash", "/opt/ssh-manager/start.sh"]
