FROM node:22-bookworm-slim
ARG SSH_MANAGER_VERSION=4.4.12
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssh-client rsync sshpass tini && rm -rf /var/lib/apt/lists/*
RUN npm install --global --omit=dev --ignore-scripts mcp-ssh-manager@${SSH_MANAGER_VERSION} && npm cache clean --force
ENV HOME=/home/node
WORKDIR /home/node
USER node
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["ssh-manager", "control"]
