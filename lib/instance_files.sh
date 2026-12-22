#!/usr/bin/env bash
# =============================================================================
# DayZ Server Scripts - Instance Files (compose file, marker)
# =============================================================================
# Writes the files that describe one instance in the volume layout:
#   <servers root>/<name>/docker-compose.yml
#   <servers root>/<name>/.dayz-instance
# Used by the installer (new instances) and by the migration (old ones).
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
