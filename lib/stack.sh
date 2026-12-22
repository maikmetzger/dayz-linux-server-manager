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
        \( -path ./.git -o -path ./.claude -o -path ./.auto-claude -o -path ./tests -o -path ./docs -o -path ./tui/node_modules -o -path ./tui/test -o -name '__pycache__' \) -prune -o \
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

# Server image, built for the given owner (files in the volume belong to it)
# Usage: ensure_server_image PUID PGID [FORCE]
ensure_server_image() {
    local puid="$1" pgid="$2" force="${3:-0}"
    local hash
    hash="$(stack_src_hash "${puid}:${pgid}" "${DAYZ_SERVER_IMAGE_SOURCES[@]}")"
    stack_build_image "${DAYZ_SERVER_IMAGE}" docker/server/Dockerfile "${hash}" "${force}" \
        --build-arg "PUID=${puid}" --build-arg "PGID=${pgid}"
}

# Manager image with this checkout's Bash TUI inside
# Usage: ensure_manager_image [FORCE]
ensure_manager_image() {
    local force="${1:-0}" hash
    local -a files=()
    mapfile -t files < <(stack_manager_sources)
    hash="$(stack_src_hash "manager" "${files[@]}")"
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
