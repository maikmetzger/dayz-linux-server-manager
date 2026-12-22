#!/usr/bin/env bash
# =============================================================================
# DayZ Manager Container Entrypoint
# =============================================================================
# Started by the host launcher (dayz-manager). Commands:
#   tui                    Bash TUI (server-manager.sh)                user
#   preview                new OpenTUI app (tui/), phase 2             user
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

# Print "GAME_PORT QUERY_PORT" from an instance marker
print_ports() {
    local name="$1"
    is_valid_instance_name "${name}" || die "Invalid instance name: ${name}"
    local marker
    marker="$(servers_root)/${name}/.dayz-instance"
    [[ -f "${marker}" ]] || die "No instance '${name}' in $(servers_root)"
    echo "$(marker_get "${marker}" DZ_PORT) $(marker_get "${marker}" DZ_QUERY_PORT)"
}

main() {
    local cmd="${1:-tui}"
    [[ $# -gt 0 ]] && shift
    case "${cmd}" in
        tui)     seed_manager_data; upgrade_instance_files; exec bash "${SCRIPT_DIR}/server-manager.sh" ;;
        preview) seed_manager_data; upgrade_instance_files; cd "${SCRIPT_DIR}/tui" && exec bun src/main.tsx ;;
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
