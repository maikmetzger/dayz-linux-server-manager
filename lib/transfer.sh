#!/usr/bin/env bash
# =============================================================================
# DayZ Server Scripts - Export/Import of instance files
# =============================================================================
# Runs inside the manager container as root, with a host folder mounted at
# /transfer. Gives direct file access now that instances live in a volume
# (for example to edit configs with an editor or SFTP on the host).
#   export NAME [--all]   instance files -> /transfer (owned by PUID:PGID)
#   import NAME           /transfer -> instance (server must be stopped)
# Requires: lib/utils.sh, lib/docker.sh, lib/stack.sh, lib/instance_files.sh
# =============================================================================

# Prevent double-sourcing
[[ -n "${_DAYZ_TRANSFER_LOADED:-}" ]] && return 0
_DAYZ_TRANSFER_LOADED=1

TRANSFER_DIR="/transfer"

# What a default export contains: settings, profile, state and the mission
# folder. Game files and workshop downloads (tens of GB) only with --all.
TRANSFER_DEFAULT_PATHS=(
    .env
    .dayz-instance
    docker-compose.yml
    data/config
    data/profile
    data/state
    data/serverfiles/mpmissions
)

# Files that name the instance (container name, volume subpaths, ports): an
# export of server1 imported into server2 would make both run server1's
# container on server1's data. Import never copies them (keep the find
# -prune list in transfer_import in step).
TRANSFER_IDENTITY_FILES=(.env .dayz-instance docker-compose.yml)

# Instance folder of NAME, dies when it does not exist
transfer_instance_dir() {
    local name="$1"
    is_valid_instance_name "${name}" || die "Invalid instance name: ${name}"
    local dir
    dir="$(servers_root)/${name}"
    [[ -f "${dir}/.dayz-instance" ]] || die "No instance '${name}' in the volume."
    echo "${dir}"
}

# Usage: transfer_export NAME [--all]
transfer_export() {
    local name="${1:-}" mode="${2:-}"
    local src
    src="$(transfer_instance_dir "${name}")"
    if [[ "${mode}" == "--all" ]]; then
        cp -a "${src}/." "${TRANSFER_DIR}/" || die "Export failed."
    else
        local rel
        for rel in "${TRANSFER_DEFAULT_PATHS[@]}"; do
            [[ -e "${src}/${rel}" ]] || continue
            mkdir -p "${TRANSFER_DIR}/$(dirname "${rel}")"
            cp -a "${src}/${rel}" "${TRANSFER_DIR}/${rel}" || die "Export of ${rel} failed."
        done
    fi
    chown -R "${PUID:-1000}:${PGID:-1000}" "${TRANSFER_DIR}"
    ok "Exported '${name}'."
}

# Usage: transfer_import NAME
transfer_import() {
    local name="${1:-}"
    local dst
    dst="$(transfer_instance_dir "${name}")"
    detect_docker || die "Docker is not reachable from the manager container."
    [[ "$(get_container_status "dayz-${name}")" != "RUNNING" ]] \
        || die "Stop '${name}' first; the server overwrites its files while running."
    local owner rel external=no
    owner="$(stat -c '%u:%g' "${dst}")"
    ! is_rcon_external "${dst}" || external=yes
    local -a excludes=()
    for rel in "${TRANSFER_IDENTITY_FILES[@]}"; do
        excludes+=(--exclude="./${rel}")
        [[ ! -e "${TRANSFER_DIR}/${rel}" ]] || info "Skipped ${rel}: it names the exported instance, '${name}' keeps its own."
    done
    tar -C "${TRANSFER_DIR}" "${excludes[@]}" -cf - . | tar -C "${dst}" --no-same-owner -xf - \
        || die "Import failed."
    # Only the imported entries get the instance owner (not the whole tree)
    (cd "${TRANSFER_DIR}" && find . -mindepth 1 \
        \( -path ./.env -o -path ./.dayz-instance -o -path ./docker-compose.yml \) -prune -o -print0) \
        | (cd "${dst}" && xargs -0 -r chown -h "${owner}")
    # Who can reach RCON belongs to the instance (its compose file publishes the port)
    [[ ! -f "$(be_config_path "${dst}")" ]] \
        || set_rcon_access "${dst}" "${external}" "$(marker_get "${dst}/.dayz-instance" DZ_PORT)" \
        || warn "Could not keep the RCON access of '${name}'; check RCON settings in the manager."
    ok "Imported into '${name}'."
}
