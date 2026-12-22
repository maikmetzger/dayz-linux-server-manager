#!/usr/bin/env bash
# =============================================================================
# DayZ Server Scripts - Instance Files (compose file, marker)
# =============================================================================
# Writes the files that describe one instance in the volume layout:
#   <servers root>/<name>/docker-compose.yml
#   <servers root>/<name>/.dayz-instance
# and switches who can reach RCON. Used by the installer (new instances), the
# migration (old ones), the import and the launcher (firewall ports).
#
# The compose file never uses relative bind mounts. Compose runs inside the
# manager container, where "./data" resolves to a path the Docker daemon on
# the host does not know: the daemon then mounts empty folders and the server
# starts with an empty config, without any error. Each data folder is a
# subpath of the shared volume instead.
# Requires: lib/stack.sh, lib/utils.sh
# =============================================================================

# Prevent double-sourcing
[[ -n "${_DAYZ_INSTANCE_FILES_LOADED:-}" ]] && return 0
_DAYZ_INSTANCE_FILES_LOADED=1

# UDP ports DayZ uses above the game port: game +0..+3 (RCON is +3)
readonly DAYZ_PORT_RANGE_EXTRA=3

# Network part of the service: host networking, or published UDP ports
# (all of the range; set_rcon_access takes the RCON port out again)
# Usage: compose_network_block yes|no GAME_PORT
compose_network_block() {
    local use_host_net="$1" dz_port="$2"
    if [[ "${use_host_net}" == "yes" ]]; then
        echo "    network_mode: host"
        return 0
    fi
    echo "    ports:"
    local p
    for ((p = dz_port; p <= dz_port + DAYZ_PORT_RANGE_EXTRA; p++)); do
        echo "      - \"${p}:${p}/udp\""
    done
    echo "      - \"\${DZ_QUERY_PORT}:\${DZ_QUERY_PORT}/udp\""
}

# One volume mount per data folder, all subpaths of the shared volume
# Usage: compose_volume_mounts NAME
compose_volume_mounts() {
    local name="$1" dir
    echo "    volumes:"
    for dir in "${DAYZ_INSTANCE_DATA_DIRS[@]}"; do
        cat <<EOF
      - type: volume
        source: servers
        target: /dayz/${dir}
        volume:
          subpath: ${name}/data/${dir}
EOF
    done
}

# Full docker-compose.yml for an instance on stdout
# Usage: compose_yaml NAME yes|no GAME_PORT
compose_yaml() {
    local name="$1" use_host_net="$2" dz_port="$3"
    cat <<EOF
name: dayz-${name}
services:
  dayz:
    image: \${DAYZ_SERVER_IMAGE:-${DAYZ_SERVER_IMAGE}}
    pull_policy: never
    container_name: \${CONTAINER_NAME}
    restart: on-failure:5
$(compose_network_block "${use_host_net}" "${dz_port}")
    stop_signal: SIGINT
    stop_grace_period: 90s
    user: "\${PUID}:\${PGID}"
    environment:
      HOME: /dayz
      APPID: \${APPID}
      WORKSHOP_APPID: \${WORKSHOP_APPID}
      DZ_PORT: \${DZ_PORT}
      DZ_QUERY_PORT: \${DZ_QUERY_PORT}
      DZ_EXTRA_PARAMS: \${DZ_EXTRA_PARAMS}
      DZ_SYNC_ON_START: \${DZ_SYNC_ON_START}
      DZ_UPDATE_ON_START: \${DZ_UPDATE_ON_START}
      DZ_SERVERFILES: /dayz/serverfiles
      DZ_CONFIG_DIR: /dayz/config
      DZ_PROFILE: /dayz/profile
      DZ_STATE: /dayz/state
    ulimits:
      nofile:
        soft: 100000
        hard: 100000
$(compose_volume_mounts "${name}")
    command: ["/dayz/run.sh","foreground"]
    healthcheck:
      test: ["CMD-SHELL","${DAYZ_HEALTHCHECK}"]
      interval: 30s
      timeout: 30s
      retries: 3
      # steamcmd installs and mod syncs run before DayZServer starts
      start_period: 10m
volumes:
  servers:
    name: ${DAYZ_VOLUME}
    external: true
EOF
}

# Healthcheck of compose files written before the fix: "pgrep -f" matched the
# healthcheck's own "sh -c" command line, so a server reported healthy even
# while DayZServer was not running.
DAYZ_OLD_HEALTHCHECK='pgrep -f DayZServer >/dev/null || exit 1'
DAYZ_HEALTHCHECK='pgrep -x DayZServer >/dev/null || pgrep -x DayZServer_x64 >/dev/null || exit 1'

# Replace the old healthcheck in every instance's compose file (idempotent).
# Errors (a file of another owner) are logged and skipped.
# Usage: upgrade_compose_files [ROOT]
upgrade_compose_files() {
    local root="${1:-$(servers_root)}" file
    for file in "${root}"/*/docker-compose.yml; do
        [[ -f "${file}" ]] || continue
        grep -qF "${DAYZ_OLD_HEALTHCHECK}" "${file}" || continue
        # "#" as delimiter: both commands hold "/" and "|" (literal in a basic regex)
        sed -i "s#${DAYZ_OLD_HEALTHCHECK}#${DAYZ_HEALTHCHECK}#" "${file}" \
            || warn "Cannot update the healthcheck in ${file}"
    done
    return 0
}

# Old instances kept STEAM_USER/STEAM_PASS in .env, which the volume compose
# file no longer passes to the server: mod downloads fell back to anonymous
# and failed. Move them into data/config/.steam.env (0600), where run.sh
# reads them, and out of .env. An existing .steam.env wins.
# Usage: move_steam_credentials TARGET OWNER
move_steam_credentials() {
    local target="$1" owner="$2" user pass steam_env
    steam_env="${target}/data/config/.steam.env"
    user="$(dotenv_get "${target}/.env" STEAM_USER || true)"
    pass="$(dotenv_get "${target}/.env" STEAM_PASS || true)"
    [[ -n "${user}${pass}" ]] || return 0
    if [[ ! -f "${steam_env}" && -n "${user}" && "${user}" != "anonymous" ]]; then
        mkdir -p "${target}/data/config" || return 1
        ( umask 077; printf 'STEAM_USER=%s\nSTEAM_PASS=%s\n' "$(env_quote "${user}")" "$(env_quote "${pass}")" > "${steam_env}" ) \
            || return 1
        chown "${owner}" "${steam_env}" || return 1
        info "Steam login moved into data/config/.steam.env"
    fi
    sed -i '/^STEAM_USER=/d; /^STEAM_PASS=/d' "${target}/.env"
}

# Instances migrated before the fix above still have the login in .env:
# move it for every instance this user owns (manager start, idempotent).
# Usage: upgrade_steam_credentials [ROOT]
upgrade_steam_credentials() {
    local root="${1:-$(servers_root)}" env_file dir
    for env_file in "${root}"/*/.env; do
        [[ -f "${env_file}" && -O "${env_file}" ]] || continue
        grep -qE '^STEAM_(USER|PASS)=' "${env_file}" || continue
        dir="$(dirname "${env_file}")"
        move_steam_credentials "${dir}" "$(id -u):$(id -g)" \
            || warn "Cannot move the Steam login of ${dir} out of .env"
    done
    return 0
}

# Usage: write_compose_file INSTANCE_DIR NAME yes|no GAME_PORT
write_compose_file() {
    local inst_dir="$1" name="$2" use_host_net="$3" dz_port="$4"
    compose_yaml "${name}" "${use_host_net}" "${dz_port}" > "${inst_dir}/docker-compose.yml"
}

# Every data folder an instance needs (the volume subpaths must exist)
# Usage: create_instance_data_dirs INSTANCE_DIR
create_instance_data_dirs() {
    local inst_dir="$1" dir
    for dir in "${DAYZ_INSTANCE_DATA_DIRS[@]}"; do
        mkdir -p "${inst_dir}/data/${dir}"
    done
}

# .dayz-instance marker the server manager discovers instances by.
# EXTRA is appended as is (for example "MIGRATED_FROM=/home/me/servers/x").
# Usage: write_instance_marker INSTANCE_DIR NAME GAME_PORT QUERY_PORT yes|no [EXTRA]
write_instance_marker() {
    local inst_dir="$1" name="$2" dz_port="$3" query_port="$4" use_host_net="$5" extra="${6:-}"
    {
        echo "INSTANCE_NAME=${name}"
        echo "CONTAINER_NAME=dayz-${name}"
        echo "DIR=${inst_dir}"
        echo "DZ_PORT=${dz_port}"
        echo "DZ_QUERY_PORT=${query_port}"
        echo "HOST_NETWORK=${use_host_net}"
        echo "LAYOUT=volume"
        [[ -z "${extra}" ]] || echo "${extra}"
    } > "${inst_dir}/.dayz-instance"
    chmod 600 "${inst_dir}/.dayz-instance" || true
}

# -----------------------------------------------------------------------------
# RCON access
# -----------------------------------------------------------------------------
# RConIP in BEServer_x64.cfg is the one place that says who can reach RCON:
#   127.x      manager only. The manager and the ban expiry daemon talk to
#              RCON from inside the container, so nothing else is needed.
#   otherwise  external tools (BattleMetrics, CFTools, ...) can connect too.
# In bridge mode Docker must publish the port as well (docker-compose.yml).

# Usage: path="$(be_config_path INSTANCE_DIR)"
be_config_path() { echo "$1/data/config/BEServer_x64.cfg"; }

# No RConIP means all addresses, as in instances from before this setting
# Usage: if is_rcon_external INSTANCE_DIR; then ...
is_rcon_external() {
    ! grep -qE '^[[:space:]]*RConIP[[:space:]]+127\.' "$(be_config_path "$1")" 2>/dev/null
}

# RConPort of the instance, game port + 3 when it is not set
# Usage: port="$(instance_rcon_port INSTANCE_DIR GAME_PORT)"
instance_rcon_port() {
    local port
    port="$(sed -nE 's/^[[:space:]]*RConPort[[:space:]]+([0-9]+)[[:space:]]*$/\1/p' "$(be_config_path "$1")" 2>/dev/null | head -n1 || true)"
    echo "${port:-$(($2 + DAYZ_PORT_RANGE_EXTRA))}"
}

# Rewrite a file through awk, atomically and with its owner and mode
# Usage: awk_in_place FILE AWK_ARGS...
awk_in_place() {
    local file="$1" tmp="$1.tmp.$$"; shift
    if cp -p "${file}" "${tmp}" && awk "$@" "${file}" > "${tmp}" && mv "${tmp}" "${file}"; then return 0; fi
    rm -f "${tmp}"
    return 1
}

# Publish the RCON port in the compose file, or stop publishing it.
# Host networking has no port list: nothing to do.
# Usage: publish_rcon_port COMPOSE_FILE yes|no RCON_PORT GAME_PORT
publish_rcon_port() {
    local file="$1" external="$2" rcon_port="$3" game_port="$4"
    local line="      - \"${rcon_port}:${rcon_port}/udp\""
    [[ -f "${file}" ]] && grep -qxF '    ports:' "${file}" || return 0
    if [[ "${external}" == "yes" ]]; then
        grep -qxF -- "${line}" "${file}" && return 0
        awk_in_place "${file}" -v line="${line}" '{ print } $0 == "    ports:" { print line }'
    elif [[ "${rcon_port}" != "${game_port}" ]]; then   # players need the game port
        awk_in_place "${file}" -v line="${line}" '$0 != line'
    fi
}

# Who can reach RCON: yes = external tools, no = the manager only. A custom
# RConIP stays when RCON is external already. Applies after a restart.
# Usage: set_rcon_access INSTANCE_DIR yes|no GAME_PORT
set_rcon_access() {
    local inst_dir="$1" external="$2" game_port="$3" cfg
    cfg="$(be_config_path "${inst_dir}")"
    if [[ "${external}" == "yes" ]] && ! is_rcon_external "${inst_dir}"; then
        awk_in_place "${cfg}" '$1 != "RConIP"' || return 1
    elif [[ "${external}" != "yes" ]]; then
        awk_in_place "${cfg}" '$1 != "RConIP" { print } END { print "RConIP 127.0.0.1" }' || return 1
    fi
    publish_rcon_port "${inst_dir}/docker-compose.yml" "${external}" \
        "$(instance_rcon_port "${inst_dir}" "${game_port}")" "${game_port}"
}

# UDP ports the firewall must let through, without the RCON port when only the
# manager uses it: "2302-2304 27016"
# Usage: ports="$(instance_firewall_ports INSTANCE_DIR)"
instance_firewall_ports() {
    local inst_dir="$1" marker="$1/.dayz-instance" game query rcon external=no
    game="$(marker_get "${marker}" DZ_PORT)"
    query="$(marker_get "${marker}" DZ_QUERY_PORT)"
    [[ "${game}" =~ ^[0-9]+$ && "${query}" =~ ^[0-9]+$ ]] || return 1
    rcon="$(instance_rcon_port "${inst_dir}" "${game}")"
    ! is_rcon_external "${inst_dir}" || external=yes
    local p start="" out="" last=$((game + DAYZ_PORT_RANGE_EXTRA))
    # one step past the end closes the last range
    for ((p = game; p <= last + 1; p++)); do
        if [[ ${p} -gt ${last} || ( "${external}" == no && ${p} -eq ${rcon} && ${p} -ne ${game} ) ]]; then
            [[ -z "${start}" ]] || out+="${start}$([[ ${start} -eq $((p - 1)) ]] || echo "-$((p - 1))") "
            start=""
        else
            start="${start:-${p}}"
        fi
    done
    out+="${query}"
    if [[ "${external}" == yes && ( ${rcon} -lt ${game} || ${rcon} -gt ${last} ) ]]; then out+=" ${rcon}"; fi
    echo "${out}"
}
