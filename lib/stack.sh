#!/usr/bin/env bash
# =============================================================================
# DayZ Server Scripts - Docker Stack (images, volume, paths)
# =============================================================================
# Shared by the host launcher (dayz-manager) and by the tools running inside
# the manager container. Knows where instance data lives and how the server
# and manager images are built.
# Requires: lib/utils.sh (info/ok/warn), lib/docker.sh (DOCKER_ARR)
# =============================================================================

# Prevent double-sourcing
[[ -n "${_DAYZ_STACK_LOADED:-}" ]] && return 0
_DAYZ_STACK_LOADED=1

# -----------------------------------------------------------------------------
# Names
# -----------------------------------------------------------------------------
# One volume holds every instance: <volume>/<name>/data/<dir>
DAYZ_VOLUME="${DAYZ_VOLUME:-dayz-servers}"
DAYZ_SERVER_IMAGE="${DAYZ_SERVER_IMAGE:-dayz-server:local}"
DAYZ_MANAGER_IMAGE="${DAYZ_MANAGER_IMAGE:-dayz-manager:local}"

# Images the GitHub Action publishes (.github/workflows/images.yml). The server
# image there is built for 1000:1000; ensure_server_image pulls it only when its
# source hash label matches what this checkout would build.
DAYZ_REGISTRY="${DAYZ_REGISTRY:-ghcr.io/maikmetzger}"
DAYZ_REMOTE_SERVER_IMAGE="${DAYZ_REMOTE_SERVER_IMAGE:-${DAYZ_REGISTRY}/dayz-server:latest}"
DAYZ_REMOTE_MANAGER_IMAGE="${DAYZ_REMOTE_MANAGER_IMAGE:-${DAYZ_REGISTRY}/dayz-manager:latest}"
# Owner the published server image is built for
DAYZ_DEFAULT_IDS="1000:1000"

# Mount point of the volume inside the manager container
DAYZ_SERVERS_MOUNT="/servers"

# Image label that records which sources an image was built from
DAYZ_SRC_HASH_LABEL="dayz.src-hash"

# Folders below <instance>/data, each mounted to /dayz/<dir> in the server
DAYZ_INSTANCE_DATA_DIRS=(serverfiles config profile state backups)

# Files baked into the server image (keep in sync with docker/server/Dockerfile)
DAYZ_SERVER_IMAGE_SOURCES=(
    docker/server/Dockerfile
    run.sh
    lib/ban_manager.py
    lib/ban_expiry_daemon.sh
    lib/be_rcon.py
    lib/player_manager.py
    lib/rowfmt.py
    lib/fileutil.py
)

# -----------------------------------------------------------------------------
# Paths
# -----------------------------------------------------------------------------

# True inside the manager container (set by docker/manager/Dockerfile)
is_manager_container() { [[ "${DAYZ_MANAGER:-}" == "1" ]]; }

# Folder that contains the instance folders
# Usage: root="$(servers_root)"
servers_root() {
    if [[ -n "${DAYZ_SERVERS_ROOT:-}" ]]; then
        echo "${DAYZ_SERVERS_ROOT}"
    elif is_manager_container; then
        echo "${DAYZ_SERVERS_MOUNT}"
    else
        echo "${INVOKING_HOME:-$HOME}/servers"
    fi
}

# Writable folder for manager wide data (workshop cache, workshop rules).
# Inside the container it lives in the volume, so it survives --rm.
# Usage: dir="$(manager_data_dir)"
manager_data_dir() {
    echo "${DAYZ_MANAGER_DATA:-${SCRIPT_DIR}/data}"
}

# A valid instance name (same rule the installer has always used)
# Usage: is_valid_instance_name "server1"
is_valid_instance_name() {
    [[ "$1" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{0,31}$ ]]
}

# -----------------------------------------------------------------------------
# Image Builds
# -----------------------------------------------------------------------------

# Hash of a list of files (relative to SCRIPT_DIR) plus extra strings
# Usage: hash="$(stack_src_hash "extra" file1 file2 ...)"
stack_src_hash() {
    local extra="$1"; shift
    {
        printf '%s\n' "${extra}"
        local f
        for f in "$@"; do
            printf '%s\n' "${f}"
            cat "${SCRIPT_DIR}/${f}"
        done
    } | sha256sum | cut -c1-16
}

# Files the manager image is built from (sorted, relative to SCRIPT_DIR)
stack_manager_sources() {
    (cd "${SCRIPT_DIR}" && find . \
        \( -path ./.git -o -path ./.claude -o -path ./.auto-claude -o -path ./.github -o -path ./.shots -o -path ./.handoff \
           -o -path ./.agent -o -path ./.pytest_cache -o -path ./tests -o -path ./docs -o -path ./tui/node_modules -o -path ./tui/test \
           -o -name '__pycache__' \) -prune -o \
        -type f ! -name '*.pyc' ! -name '*.md' ! -name 'workshop_cache*.json' -print \
        | sed 's#^\./##' | LC_ALL=C sort)
}

# Label value of an image, empty when the image does not exist
stack_image_hash() {
    "${DOCKER_ARR[@]}" image inspect -f "{{ index .Config.Labels \"${DAYZ_SRC_HASH_LABEL}\" }}" "$1" 2>/dev/null || true
}

# Build an image unless it already carries the expected source hash
# Usage: stack_build_image TAG DOCKERFILE HASH FORCE(0|1) [build args...]
stack_build_image() {
    local tag="$1" dockerfile="$2" hash="$3" force="$4"; shift 4
    if [[ "${force}" != "1" && "$(stack_image_hash "${tag}")" == "${hash}" ]]; then
        return 0
    fi
    info "Building image ${tag} ..."
    "${DOCKER_ARR[@]}" build -q -f "${SCRIPT_DIR}/${dockerfile}" \
        --label "${DAYZ_SRC_HASH_LABEL}=${hash}" -t "${tag}" "$@" "${SCRIPT_DIR}" >/dev/null \
        || { warn "Building ${tag} failed."; return 1; }
    ok "Image ${tag} is up to date."
}

# Source hash of the server image for an owner (label value, see stack_build_image)
# Usage: hash="$(server_image_hash PUID PGID)"
server_image_hash() {
    stack_src_hash "$1:$2" "${DAYZ_SERVER_IMAGE_SOURCES[@]}"
}

# Pull the published server image and tag it as the local one, but only when it
# was built from the same sources for the same owner (its hash label matches).
# Usage: pull_server_image HASH
pull_server_image() {
    local hash="$1"
    [[ "${DAYZ_PULL_IMAGES:-1}" == "1" ]] || return 1
    info "Pulling ${DAYZ_REMOTE_SERVER_IMAGE} ..."
    "${DOCKER_ARR[@]}" pull -q "${DAYZ_REMOTE_SERVER_IMAGE}" >/dev/null 2>&1 || { info "Not available, building instead."; return 1; }
    if [[ "$(stack_image_hash "${DAYZ_REMOTE_SERVER_IMAGE}")" != "${hash}" ]]; then
        info "The published image is from other sources, building instead."
        return 1
    fi
    "${DOCKER_ARR[@]}" tag "${DAYZ_REMOTE_SERVER_IMAGE}" "${DAYZ_SERVER_IMAGE}" || return 1
    ok "Image ${DAYZ_SERVER_IMAGE} is up to date (pulled)."
}

# Server image, built for the given owner (files in the volume belong to it).
# For the default owner the published image saves the build (steamcmd download).
# Usage: ensure_server_image PUID PGID [FORCE]
ensure_server_image() {
    local puid="$1" pgid="$2" force="${3:-0}"
    local hash
    hash="$(server_image_hash "${puid}" "${pgid}")"
    if [[ "${force}" != "1" && "$(stack_image_hash "${DAYZ_SERVER_IMAGE}")" == "${hash}" ]]; then
        return 0
    fi
    if [[ "${force}" != "1" && "${puid}:${pgid}" == "${DAYZ_DEFAULT_IDS}" ]] && pull_server_image "${hash}"; then
        return 0
    fi
    stack_build_image "${DAYZ_SERVER_IMAGE}" docker/server/Dockerfile "${hash}" 1 \
        --build-arg "PUID=${puid}" --build-arg "PGID=${pgid}"
}

# Manager image with this checkout's Bash TUI inside
# Usage: ensure_manager_image [FORCE]
manager_image_hash() {
    local -a files=()
    mapfile -t files < <(stack_manager_sources)
    stack_src_hash "manager" "${files[@]}"
}

ensure_manager_image() {
    local force="${1:-0}" hash
    hash="$(manager_image_hash)"
    stack_build_image "${DAYZ_MANAGER_IMAGE}" docker/manager/Dockerfile "${hash}" "${force}"
}

# -----------------------------------------------------------------------------
# Volume
# -----------------------------------------------------------------------------

# Create the instance volume and hand its root to the owner
# Usage: ensure_servers_volume PUID PGID
ensure_servers_volume() {
    local puid="$1" pgid="$2"
    "${DOCKER_ARR[@]}" volume inspect "${DAYZ_VOLUME}" >/dev/null 2>&1 && return 0
    "${DOCKER_ARR[@]}" volume create "${DAYZ_VOLUME}" >/dev/null || return 1
    "${DOCKER_ARR[@]}" run --rm --user 0 --entrypoint chown \
        -v "${DAYZ_VOLUME}:${DAYZ_SERVERS_MOUNT}" "${DAYZ_MANAGER_IMAGE}" \
        "${puid}:${pgid}" "${DAYZ_SERVERS_MOUNT}" || return 1
    ok "Created volume ${DAYZ_VOLUME}."
}

# -----------------------------------------------------------------------------
# Running as the owner (Docker Desktop)
# -----------------------------------------------------------------------------
# On Linux the launcher starts the manager with --user and the socket's group.
# Docker Desktop (Windows, macOS) gives no host side view of the socket, so the
# launcher starts the manager as root with DAYZ_RUN_AS=UID:GID and the
# entrypoint drops to that owner here. When the socket's group cannot be used,
# a root owned socat relay hands the owner a socket of its own.

# Group id that gives UID:GID write access to SOCK, empty when none does
# Usage: gid="$(socket_access_group SOCK UID GID)"
socket_access_group() {
    local sock="$1" uid="$2" gid="$3" group
    group="$(stat -c %g "${sock}" 2>/dev/null)" || return 1
    setpriv --reuid="${uid}" --regid="${gid}" --groups="${group}" -- test -w "${sock}" 2>/dev/null || return 1
    echo "${group}"
}

# Socket relay owned by UID (socat runs as root and outlives the exec below)
# Usage: start_socket_relay SOCK RELAY UID
start_socket_relay() {
    local sock="$1" relay="$2" uid="$3" i
    rm -f "${relay}"
    socat "UNIX-LISTEN:${relay},fork,user=${uid},mode=600" "UNIX-CONNECT:${sock}" </dev/null >/dev/null 2>&1 &
    for ((i = 0; i < 50; i++)); do
        [[ -S "${relay}" ]] && return 0
        sleep 0.1
    done
    return 1
}

# Replace this root process with the same command as DAYZ_RUN_AS (UID:GID).
# Usage: exec_as_owner COMMAND [ARGS...]
exec_as_owner() {
    local ids="${DAYZ_RUN_AS}" sock="${DAYZ_DOCKER_SOCK:-/var/run/docker.sock}" uid gid group
    [[ "${ids}" =~ ^[0-9]+:[0-9]+$ ]] || die "DAYZ_RUN_AS must be UID:GID, not '${ids}'."
    uid="${ids%%:*}" gid="${ids##*:}"
    if group="$(socket_access_group "${sock}" "${uid}" "${gid}")"; then
        exec env -u DAYZ_RUN_AS setpriv --reuid="${uid}" --regid="${gid}" --groups="${group}" -- "$@"
    fi
    local relay="${DAYZ_RELAY_SOCK:-/tmp/dayz-docker.sock}"
    start_socket_relay "${sock}" "${relay}" "${uid}" || die "No access to ${sock} for ${ids}."
    exec env -u DAYZ_RUN_AS DOCKER_HOST="unix://${relay}" setpriv --reuid="${uid}" --regid="${gid}" --clear-groups -- "$@"
}
