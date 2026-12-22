# DayZ manager image: the OpenTUI app in tui/ (Bun) and the classic Bash TUI
# plus everything they call (Python 3, docker CLI with compose and buildx, curl
# for the Steam API, nano as file editor, socat for the Docker Desktop socket
# relay, see exec_as_owner in lib/stack.sh).
# Build context is the repository root (see lib/stack.sh, ensure_manager_image).
FROM oven/bun:1.4.5 AS bun
FROM docker:cli AS dockercli

FROM python:3.12-slim
RUN apt-get update \
&& apt-get install -y --no-install-recommends ca-certificates curl nano procps socat \
&& rm -rf /var/lib/apt/lists/*
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=dockercli /usr/local/libexec/docker/cli-plugins/ /usr/local/libexec/docker/cli-plugins/
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

# Dependencies first, so a code change does not download them again
COPY tui/package.json tui/bun.lock /app/tui/
RUN cd /app/tui && bun install --frozen-lockfile --production && rm -rf /root/.bun

COPY . /app
RUN sed -i 's/\r$//' /app/*.sh /app/lib/*.sh /app/docker/manager/entrypoint.sh \
&& chmod -R a+rX /app \
&& chmod 0755 /app/docker/manager/entrypoint.sh

# The container runs as the host user (no passwd entry), so HOME must be
# writable for anyone. Manager wide data lives in the volume (see entrypoint).
ENV DAYZ_MANAGER=1 \
    DAYZ_SERVERS_ROOT=/servers \
    DAYZ_MANAGER_DATA=/servers/.manager \
    XDG_STATE_HOME=/servers/.manager/state \
    HOME=/tmp \
    LANG=C.UTF-8 \
    PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
ENTRYPOINT ["/app/docker/manager/entrypoint.sh"]
CMD ["app"]
