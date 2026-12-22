# DayZ server image: Debian + steamcmd, runs as the owner's UID/GID.
# Build context is the repository root (see lib/stack.sh, ensure_server_image).
# The files copied below are listed in DAYZ_SERVER_IMAGE_SOURCES in lib/stack.sh.
# Debian 12: bullseye left LTS in 2026 and its security packages are gone from the mirrors.
FROM debian:bookworm-slim
ARG PUID=1000
ARG PGID=1000
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
&& apt-get install -y --no-install-recommends \
    ca-certificates curl jq \
    lib32gcc-s1 libstdc++6 libcurl4 \
    libtbb12 \
    procps iproute2 \
    tini tar gzip unzip \
    python3 \
&& rm -rf /var/lib/apt/lists/*
# -o: the owner's IDs may already exist in the image (root, GID 100 "users")
RUN groupadd -o -g ${PGID} dayz \
&& useradd -o -u ${PUID} -g ${PGID} -m -d /dayz dayz \
&& mkdir -p /dayz /opt/steamcmd \
&& chown -R dayz:dayz /dayz /opt/steamcmd
RUN curl -fsSL "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz" -o /tmp/steamcmd.tar.gz \
&& tar -xzf /tmp/steamcmd.tar.gz -C /opt/steamcmd \
&& rm -f /tmp/steamcmd.tar.gz \
&& chmod -R a+rX /opt/steamcmd \
&& chmod +x /opt/steamcmd/steamcmd.sh \
&& { find /opt/steamcmd -type f -name steamcmd -exec chmod +x {} \; || true; } \
&& chown -R dayz:dayz /opt/steamcmd

# Server control script and the helpers it starts (ban expiry daemon).
# rowfmt.py and fileutil.py are imported by ban_manager.py and player_manager.py.
COPY run.sh /dayz/run.sh
COPY lib/ban_manager.py lib/ban_expiry_daemon.sh lib/be_rcon.py lib/player_manager.py lib/rowfmt.py lib/fileutil.py /dayz/lib/
RUN sed -i 's/\r$//' /dayz/run.sh /dayz/lib/*.sh \
&& chmod 0755 /dayz/run.sh /dayz/lib /dayz/lib/*.sh /dayz/lib/*.py

ENV STEAMCMD=/opt/steamcmd/steamcmd.sh
ENV HOME=/dayz
WORKDIR /dayz
USER dayz
ENTRYPOINT ["/usr/bin/tini","--"]
