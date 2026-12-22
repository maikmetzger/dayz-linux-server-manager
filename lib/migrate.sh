#!/usr/bin/env bash
# =============================================================================
# DayZ Server Scripts - Migration of old host folder instances into the volume
# =============================================================================
# Runs inside the manager container as root, with the old servers folder
# mounted at /legacy and the volume at /servers. For each old instance:
#   stop it, copy data/ into the volume, write the volume compose file and
#   marker, verify the copy, then rename the old marker to
#   .dayz-instance.migrated. The old folder stays as a backup.
# Environment: PUID/PGID (fallback owner), LEGACY_HOST_ROOT (host path of
# /legacy, only used in messages).
# Requires: lib/utils.sh, lib/docker.sh, lib/instance.sh, lib/stack.sh,
#           lib/instance_files.sh
# =============================================================================

# Prevent double-sourcing
[[ -n "${_DAYZ_MIGRATE_LOADED:-}" ]] && return 0
_DAYZ_MIGRATE_LOADED=1

# Free space kept on top of the copied data, so the volume never runs full
readonly MIGRATE_SPACE_MARGIN_BYTES=$((512 * 1024 * 1024))
# Seconds the server gets to save and shut down (same as stop_grace_period)
readonly MIGRATE_STOP_TIMEOUT=90

# Markers of old layout instances below ROOT (volume instances are skipped)
# Usage: mapfile -t markers < <(migrate_find_legacy /legacy)
migrate_find_legacy() {
    local root="$1" marker
    while IFS= read -r marker; do
        [[ "$(marker_get "${marker}" LAYOUT)" == "volume" ]] && continue
        echo "${marker}"
    done < <(discover_instances_under "${root}" | LC_ALL=C sort)
}

# Host path of a folder below the mounted old root, for messages
migrate_host_path() {
    local root="${MIGRATE_LEGACY_ROOT:-/legacy}"
    echo "${LEGACY_HOST_ROOT:-${root}}${1#"${root}"}"
}

# "<type> <count> <bytes>" lines describing a tree, to compare two copies
# Usage: migrate_tree_stats DIR
migrate_tree_stats() {
    (cd "$1" && find . -printf '%y %s\n') | awk '{ n[$1]++; if ($1 == "f") b += $2 }
        END { for (t in n) print t, n[t], (t == "f" ? b : 0) }' | LC_ALL=C sort
}

# Read one old instance into the caller's m_* variables
# Uses: m_name m_container m_host_net m_port m_query m_owner
migrate_read_instance() {
    local legacy_dir="$1"
    local marker="${legacy_dir}/.dayz-instance" env_file="${legacy_dir}/.env"
    m_name="$(marker_get "${marker}" INSTANCE_NAME)"
    [[ -n "${m_name}" ]] || m_name="$(basename "${legacy_dir}")"
    is_valid_instance_name "${m_name}" || { warn "Invalid instance name '${m_name}'."; return 1; }
    m_container="$(marker_get "${marker}" CONTAINER_NAME)"
    [[ -n "${m_container}" ]] || m_container="dayz-${m_name}"
    m_host_net="$(marker_get "${marker}" HOST_NETWORK)"
    [[ "${m_host_net}" == "no" ]] || m_host_net="yes"
    [[ -f "${env_file}" ]] || { warn "Missing ${env_file}."; return 1; }
    m_port="$(dotenv_get "${env_file}" DZ_PORT || marker_get "${marker}" DZ_PORT)"
    m_query="$(dotenv_get "${env_file}" DZ_QUERY_PORT || marker_get "${marker}" DZ_QUERY_PORT)"
    [[ "${m_port}" =~ ^[0-9]+$ && "${m_query}" =~ ^[0-9]+$ ]] \
        || { warn "Cannot read the ports of '${m_name}'."; return 1; }
    local puid pgid
    puid="$(dotenv_get "${env_file}" PUID || true)"
    pgid="$(dotenv_get "${env_file}" PGID || true)"
    m_owner="${puid:-${PUID:-1000}}:${pgid:-${PGID:-1000}}"
}

# Enough free space in the volume for a copy of SRC?
migrate_check_space() {
    local src="$1" dst_root="$2" need avail
    [[ -d "${src}" ]] || return 0
    need="$(du -sb "${src}" | cut -f1)"
    avail="$(df -B1 --output=avail "${dst_root}" | tail -n1 | tr -d ' ')"
    if (( need + MIGRATE_SPACE_MARGIN_BYTES > avail )); then
        warn "Not enough space: need $((need / 1048576)) MiB, $((avail / 1048576)) MiB free."
        return 1
    fi
}

# Stop and remove the old container. Sets the caller's m_was_running.
migrate_stop_container() {
    local container="$1" project
    m_was_running=0
    "${DOCKER_ARR[@]}" ps -a --format '{{.Names}}' | grep -qx "${container}" || return 0
    if [[ "$(get_container_status "${container}")" == "RUNNING" ]]; then
        m_was_running=1
        info "Stopping ${container} (up to ${MIGRATE_STOP_TIMEOUT}s) ..."
        "${DOCKER_ARR[@]}" stop -t "${MIGRATE_STOP_TIMEOUT}" "${container}" >/dev/null || return 1
    fi
    project="$("${DOCKER_ARR[@]}" inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "${container}" 2>/dev/null || true)"
    if [[ -n "${project}" ]]; then
        "${DOCKER_ARR[@]}" compose -p "${project}" down --remove-orphans >/dev/null 2>&1 || true
    fi
    "${DOCKER_ARR[@]}" rm -f "${container}" >/dev/null 2>&1 || true
}

# Data folders the old instance did not have yet (for example backups)
migrate_add_missing_dirs() {
    local target="$1" owner="$2" dir
    if [[ ! -d "${target}/data" ]]; then
        mkdir -p "${target}/data" && chmod 700 "${target}/data" && chown "${owner}" "${target}/data"
    fi
    for dir in "${DAYZ_INSTANCE_DATA_DIRS[@]}"; do
        [[ -d "${target}/data/${dir}" ]] && continue
        mkdir -p "${target}/data/${dir}" && chown "${owner}" "${target}/data/${dir}" || return 1
    done
}

# Copy data/ and the instance settings, then write the volume layout files
# Uses: m_name m_host_net m_port m_query m_owner
migrate_copy_instance() {
    local legacy_dir="$1" target="$2"
    mkdir -p "${target}" || return 1
    if [[ -d "${legacy_dir}/data" ]]; then
        cp -a "${legacy_dir}/data" "${target}/data" || return 1
    fi
    migrate_add_missing_dirs "${target}" "${m_owner}" || return 1
    cp -a "${legacy_dir}/.env" "${target}/.env" || return 1
    [[ ! -f "${legacy_dir}/UFW_RULES.txt" ]] || cp -a "${legacy_dir}/UFW_RULES.txt" "${target}/"
    write_compose_file "${target}" "${m_name}" "${m_host_net}" "${m_port}" || return 1
    write_instance_marker "${target}" "${m_name}" "${m_port}" "${m_query}" "${m_host_net}" \
        "MIGRATED_FROM=$(migrate_host_path "${legacy_dir}")" || return 1
    chown "${m_owner}" "${target}" "${target}/docker-compose.yml" "${target}/.dayz-instance"
}

# Same files, links and sizes in the old data/ and the copy?
# The copy may have gained empty folders (migrate_add_missing_dirs).
migrate_verify() {
    local legacy_dir="$1" target="$2" old new
    [[ -d "${legacy_dir}/data" ]] || return 0
    old="$(migrate_tree_stats "${legacy_dir}/data" | grep -v '^d ' || true)"
    new="$(migrate_tree_stats "${target}/data" | grep -v '^d ' || true)"
    [[ "${old}" == "${new}" ]]
}

# Old marker out of the way (the migration is not offered again), note left behind
migrate_mark_legacy() {
    local legacy_dir="$1" target="$2"
    mv "${legacy_dir}/.dayz-instance" "${legacy_dir}/.dayz-instance.migrated" || return 1
    cat > "${legacy_dir}/MIGRATED.txt" <<EOF
This instance was migrated on $(date -Is) into the Docker volume
'${DAYZ_VOLUME}' (folder '${target#"${DAYZ_SERVERS_MOUNT}"/}' inside it).

This folder is the untouched backup of the old layout and is not used
anymore. Once the migrated server runs fine you can delete it, together
with the old per instance image (docker image ls, name ends in "-dayz").
EOF
    chown --reference="${legacy_dir}" "${legacy_dir}/MIGRATED.txt" "${legacy_dir}/.dayz-instance.migrated" 2>/dev/null || true
}

# Migrate one old instance. Appends to the caller's migrated/restart arrays.
# Uses: migrated restart
migrate_instance() {
    local legacy_dir="$1"
    local m_name m_container m_host_net m_port m_query m_owner m_was_running=0
    step "Migrating $(migrate_host_path "${legacy_dir}")"
    migrate_read_instance "${legacy_dir}" || return 1
    local target
    target="$(servers_root)/${m_name}"
    [[ ! -e "${target}" ]] || { warn "'${m_name}' already exists in the volume, skipped."; return 1; }
    migrate_check_space "${legacy_dir}/data" "$(servers_root)" || return 1
    migrate_stop_container "${m_container}" || { warn "Could not stop ${m_container}."; return 1; }
    info "Copying data of '${m_name}' ..."
    # the Steam login moves after the check: it adds a file the old data/ lacks
    if ! migrate_copy_instance "${legacy_dir}" "${target}" || ! migrate_verify "${legacy_dir}" "${target}" \
        || ! move_steam_credentials "${target}" "${m_owner}"; then
        warn "Copy of '${m_name}' failed or differs; removing the partial copy."
        rm -rf -- "${target}"
        [[ "${m_was_running}" == "1" ]] && warn "${m_container} was stopped. Start it on the host: cd '$(migrate_host_path "${legacy_dir}")' && docker compose up -d"
        return 1
    fi
    migrate_mark_legacy "${legacy_dir}" "${target}" || warn "Could not rename the old marker in $(migrate_host_path "${legacy_dir}")."
    ok "Migrated '${m_name}'."
    migrated+=("${m_name}")
    [[ "${m_was_running}" == "1" ]] && restart+=("${m_name}")
    return 0
}

# Start instances again (they were running before the migration)
migrate_restart() {
    local name
    for name in "$@"; do
        (cd "$(servers_root)/${name}" && "${DOCKER_ARR[@]}" compose up -d) \
            && ok "Started ${name}." || warn "Starting ${name} failed."
    done
}

# Migrate every old instance below ROOT
# Usage: migrate_all /legacy
migrate_all() {
    local root="$1"
    MIGRATE_LEGACY_ROOT="${root}"
    detect_docker || die "Docker is not reachable from the manager container."
    local -a markers=() migrated=() restart=() failed=()
    mapfile -t markers < <(migrate_find_legacy "${root}")
    [[ ${#markers[@]} -gt 0 ]] || { info "No old instances found in $(migrate_host_path "${root}")."; return 0; }
    local marker
    for marker in "${markers[@]}"; do
        migrate_instance "$(dirname "${marker}")" || failed+=("$(migrate_host_path "$(dirname "${marker}")")")
    done
    hr
    [[ ${#migrated[@]} -eq 0 ]] || ok "Migrated: ${migrated[*]}"
    [[ ${#failed[@]} -eq 0 ]] || warn "Not migrated: ${failed[*]}"
    if [[ ${#restart[@]} -gt 0 ]]; then
        local ans="y"
        [[ -t 0 ]] && read -r -p "Start again what was running before (${restart[*]})? [Y/n]: " ans
        [[ "${ans:-y}" =~ ^[Yy] ]] && migrate_restart "${restart[@]}"
    fi
    [[ ${#failed[@]} -eq 0 ]]
}
