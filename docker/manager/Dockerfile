# DayZ manager image: the Bash TUI plus everything it calls (Python 3, docker
# CLI with compose and buildx, curl for the Steam API, nano as file editor).
# Build context is the repository root (see lib/stack.sh, ensure_manager_image).
FROM docker:cli AS dockercli

FROM python:3.12-slim
RUN apt-get update \
&& apt-get install -y --no-install-recommends ca-certificates curl nano procps \
&& rm -rf /var/lib/apt/lists/*
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=dockercli /usr/local/libexec/docker/cli-plugins/ /usr/local/libexec/docker/cli-plugins/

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
CMD ["tui"]
