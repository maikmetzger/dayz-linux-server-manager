#!/usr/bin/env bash
# =============================================================================
# DayZ Manager Container Entrypoint
# =============================================================================
# Started by the host launcher (dayz-manager). Commands:
#   app                    the server manager (OpenTUI app in tui/)     user
#   classic                old Bash TUI (server-manager.sh)             user
#   images [--force]       pull or build the server image (release)     user
#   install [ARGS]         instance installer (install-dayz-docker.sh) user
#   migrate                move old ~/servers instances into the volume  root
#   export NAME [--all]    copy instance files to /transfer             root
#   import NAME            copy /transfer into an instance              root
#   ports NAME             print "GAME_PORT QUERY_PORT" of an instance  any
#   shell                  interactive shell (debugging)                any
# =============================================================================

set -euo pipefail

SCRIPT_DIR="/app"
for lib in colors utils docker instance stack instance_files; do
    source "${SCRIPT_DIR}/lib/${lib}.sh"
done

# Manager wide data (workshop cache and rules) lives in the volume, so it
# survives the --rm container. The shipped rules are the starting point.
seed_manager_data() {
    local data_dir
    data_dir="$(manager_data_dir)"
    mkdir -p "${data_dir}" "${XDG_STATE_HOME:-${data_dir}/state}" 2>/dev/null \
        || { warn "Cannot write ${data_dir}; workshop cache and rules will not be kept."; return 0; }
    [[ -f "${data_dir}/workshop_rules.json" ]] \
        || cp "${SCRIPT_DIR}/data/workshop_rules.json" "${data_dir}/workshop_rules.json"
}

# Fixes for instances written by older versions (healthcheck, Steam login)
upgrade_instance_files() {
    upgrade_compose_files
    upgrade_steam_credentials
}

# Server image for the owner the launcher passed (PUID/PGID): the published one
# when it matches, else built from the sources in this image
build_server_image() {
    local force=0
    [[ "${1:-}" == "--force" ]] && force=1
    ensure_server_image "${PUID:?}" "${PGID:?}" "${force}"
}

# Print "GAME_PORT QUERY_PORT" from an instance marker
print_ports() {
    local name="$1"
    is_valid_instance_name "${name}" || die "Invalid instance name: ${name}"
    local marker
    marker="$(servers_root)/${name}/.dayz-instance"
    [[ -f "${marker}" ]] || die "No instance '${name}' in $(servers_root)"
    echo "$(marker_get "${marker}" DZ_PORT) $(marker_get "${marker}" DZ_QUERY_PORT)"
}

# Commands that run as the owner of the instance files, never as root
is_owner_command() {
    case "$1" in app|preview|classic|tui|install|images|shell) return 0 ;; *) return 1 ;; esac
}

main() {
    local cmd="${1:-app}"
    # Docker Desktop launcher: started as root, continue as the owner
    if [[ -n "${DAYZ_RUN_AS:-}" && "$(id -u)" == "0" ]] && is_owner_command "${cmd}"; then
        exec_as_owner "$0" "$@"
    fi
    [[ $# -gt 0 ]] && shift
    case "${cmd}" in
        app|preview)  seed_manager_data; upgrade_instance_files; cd "${SCRIPT_DIR}/tui" && exec bun src/main.tsx ;;
        classic|tui)  seed_manager_data; upgrade_instance_files; exec bash "${SCRIPT_DIR}/server-manager.sh" ;;
        images)  build_server_image "$@" ;;
        install) seed_manager_data; exec bash "${SCRIPT_DIR}/install-dayz-docker.sh" "$@" ;;
        migrate) source "${SCRIPT_DIR}/lib/migrate.sh"; migrate_all "/legacy" ;;
        export)  source "${SCRIPT_DIR}/lib/transfer.sh"; transfer_export "$@" ;;
        import)  source "${SCRIPT_DIR}/lib/transfer.sh"; transfer_import "$@" ;;
        ports)   print_ports "$@" ;;
        shell)   exec bash ;;
        *)       die "Unknown command: ${cmd}" ;;
    esac
}

main "$@"
