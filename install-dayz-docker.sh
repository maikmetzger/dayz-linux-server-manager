#!/usr/bin/env bash
# =============================================================================
# DayZ Docker Server Installer
# =============================================================================
# On the host: makes sure Docker is installed, then hands over to
# ./dayz-manager, which opens the UI or runs this script again inside the
# manager container.
# In the manager container (no questions, called by the UI and by
# `dayz-manager install`): creates an instance in the volume layout
# (lib/instance_files.sh), rebuilds the server image, switches RCON access.
# =============================================================================

set -euo pipefail
IFS=$'\n\t'
trap 'echo "ERROR: failed on line $LINENO" >&2' ERR

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

# =============================================================================
# Load Libraries
# =============================================================================
for lib in colors utils docker instance stack instance_files; do
    source "${SCRIPT_DIR}/lib/${lib}.sh"
done

# =============================================================================
# User Identity & Permission Setup
# =============================================================================
init_user_identity
invoking_user="$INVOKING_USER"
invoking_home="$INVOKING_HOME"

# Inside the manager container the host user has no passwd entry; the
# launcher passes PUID/PGID instead.
PUID="${PUID:-$(id -u "${invoking_user}")}"
PGID="${PGID:-$(id -g "${invoking_user}")}"

SUDO=""
if [[ "${EUID}" -ne 0 ]] && ! is_manager_container; then SUDO="sudo"; fi

DOCKER_GROUP_ADDED_THIS_RUN=0

# =============================================================================
# Prompts and generated secrets
# =============================================================================
# An RCON password the installer generated (none given) is shown once, so the
# owner can use RCON tools.
GENERATED_RCON_PASS=""
show_generated_secrets() {
    [[ -n "${GENERATED_RCON_PASS}" ]] || return 0
    info ""
    info "Generated RCON password (shown once; change it in the manager: Admin tools, Passwords): ${GENERATED_RCON_PASS}"
}

prompt_yn() {
    local msg="$1" def="$2"
    local prompt
    [[ "${def}" == "Y" || "${def}" == "y" ]] && prompt="[Y/n]" || prompt="[y/N]"
    while true; do
        read -r -p "${msg} ${prompt}: " ans || true
        ans="${ans:-$def}"
        case "${ans}" in
            [Yy]*) return 0 ;;
            [Nn]*) return 1 ;;
            *) info "Answer y or n." ;;
        esac
    done
}

require_root_or_sudo() {
    [[ "${EUID}" -eq 0 || -n "${SUDO}" ]] || die "Root privileges required. Re-run with sudo."
}

# =============================================================================
# Docker Socket Permission Check
# =============================================================================
require_sudo_for_docker_socket() {
    if ! is_cmd docker; then return 0; fi
    if docker info >/dev/null 2>&1; then return 0; fi

    if is_cmd sudo && sudo docker info >/dev/null 2>&1; then
        cat >&2 <<EOF
${YELLOW}WARN:${RESET} Docker is installed but your current shell user cannot access the Docker daemon socket.

What you must do:
  Re-run this installer with sudo:
    sudo $0

Alternative (then you can run without sudo):
  Refresh group membership: newgrp docker
  then re-run: $0
EOF
        exit 1
    fi

    die "Docker is installed but not reachable. Check: sudo systemctl status docker"
}

# =============================================================================
# Docker Installation (Installer-Specific)
# =============================================================================
ensure_docker() {
    step "Step: Docker check / install"

    if is_cmd docker && docker info >/dev/null 2>&1; then
        ok "Docker OK: $(docker --version 2>/dev/null || true)"
    else
        warn "Docker not found or daemon not reachable."
        if ! prompt_yn "Install Docker Engine + Compose plugin now?" "Y"; then
            die "Docker required. Install it, then re-run."
        fi

        require_root_or_sudo

        source /etc/os-release || true
        case "${ID:-}" in ubuntu|debian) ;; *) die "Auto Docker install supported only on Ubuntu/Debian." ;; esac

        info "Installing Docker..."
        run_arr ${SUDO} apt-get update -y
        run_arr ${SUDO} apt-get install -y ca-certificates curl gnupg
        run_arr ${SUDO} install -m 0755 -d /etc/apt/keyrings
        run_arr ${SUDO} curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
        run_arr ${SUDO} chmod a+r /etc/apt/keyrings/docker.asc

        arch="$(${SUDO} dpkg --print-architecture)"
        codename="${VERSION_CODENAME:-noble}"

        run_shell "echo 'deb [arch=${arch} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${codename} stable' | ${SUDO} tee /etc/apt/sources.list.d/docker.list >/dev/null"
        run_arr ${SUDO} apt-get update -y
        run_arr ${SUDO} apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
        run_arr ${SUDO} systemctl enable --now docker

        if prompt_yn "Add user '${invoking_user}' to docker group (avoids sudo; requires re-login)?" "Y"; then
            run_arr ${SUDO} usermod -aG docker "${invoking_user}"
            DOCKER_GROUP_ADDED_THIS_RUN=1
            warn "User '${invoking_user}' was added to the 'docker' group."
            warn "This does NOT apply until you log out/in (or run: newgrp docker)."
        fi
    fi

    docker compose version >/dev/null 2>&1 || die "docker compose plugin missing."
    select_docker_wrapper || die "Docker installed but not usable (permission/daemon issue)."

    ok "Docker Compose plugin OK: $(docker compose version 2>/dev/null || true)"
    ok "Using docker wrapper: ${DOCKER_ARR[*]}"
}

# =============================================================================
# Instance Creation
# =============================================================================
# ---- instance files (used by create_instance) --------------------------------
# run.sh, the ban expiry daemon and its helpers are part of the server image
# (docker/server/Dockerfile); the compose file and marker come from
# lib/instance_files.sh.

# serverDZ.cfg, BEServer_x64.cfg and empty mod lists, all private (0600)
write_server_configs() {
    local inst_dir="$1" name="$2" dz_port="$3" query_port="$4" admin_pw="$5" rcon_pass="$6"
    local cfg_dir="${inst_dir}/data/config"

    write_file "${cfg_dir}/serverDZ.cfg" \
"hostname = \"DayZ ${name}\";
password = \"\";
passwordAdmin = \"${admin_pw}\";
maxPlayers = 30;
verifySignatures = 2;
forceSameBuild = 1;
persistent = 1;
instanceId = 1;

steamQueryPort = ${query_port};

class Missions { class DayZ { template = \"dayzOffline.chernarusplus\"; }; };
"
    chmod 600 "${cfg_dir}/serverDZ.cfg"

    write_file "${cfg_dir}/BEServer_x64.cfg" \
"RConPassword ${rcon_pass}
RConPort $((dz_port+3))
RestrictRCon 1"
    chmod 600 "${cfg_dir}/BEServer_x64.cfg"

    [[ -f "${cfg_dir}/mods.txt" ]] || write_file "${cfg_dir}/mods.txt" "# one Workshop ID per line\n"
    [[ -f "${cfg_dir}/servermods.txt" ]] || write_file "${cfg_dir}/servermods.txt" "# one Workshop ID per line\n"
    chmod 600 "${cfg_dir}/mods.txt" "${cfg_dir}/servermods.txt" || true
}

# .env for docker compose: ports, flags, no secrets
write_env_file() {
    local inst_dir="$1" name="$2" dz_port="$3" query_port="$4" extra_params="$5"
    local sync_on_start="$6" update_on_start="$7"
    write_file "${inst_dir}/.env" \
"PUID=${PUID}
PGID=${PGID}
INSTANCE_NAME=$(env_quote "${name}")
CONTAINER_NAME=$(env_quote "dayz-${name}")

APPID=223350
WORKSHOP_APPID=221100

DZ_PORT=${dz_port}
DZ_QUERY_PORT=${query_port}
DZ_EXTRA_PARAMS=$(env_quote "${extra_params}")

DZ_SYNC_ON_START=${sync_on_start}
DZ_UPDATE_ON_START=${update_on_start}
"
    chmod 600 "${inst_dir}/.env"
}

# Steam credentials live in a private file inside the (0700) config dir,
# which run.sh reads only when it calls steamcmd. Keeping them out of the
# container environment keeps them out of 'docker inspect' and out of
# every process the game server starts.
write_steam_env() {
    local inst_dir="$1" steam_user="$2" steam_pass="$3"
    write_file "${inst_dir}/data/config/.steam.env" \
"STEAM_USER=$(env_quote "${steam_user}")
STEAM_PASS=$(env_quote "${steam_pass}")
"
    chmod 600 "${inst_dir}/data/config/.steam.env"
}

# Create a new instance directory with all its files (no container start)
# Uses: CLI_ADMIN_PASS CLI_RCON_PASS CLI_RCON_EXTERNAL
# Usage: create_instance DIR NAME HOST_NET(yes|no) PORT QUERY_PORT STEAM_USER STEAM_PASS EXTRA_PARAMS SYNC_ON_START UPDATE_ON_START
create_instance() {
    local inst_dir="$1" name="$2"
    local use_host_net="$3" dz_port="$4" query_port="$5"
    local steam_user="$6" steam_pass="$7" extra_params="$8"
    local sync_on_start="$9" update_on_start="${10}"
    local container_name="dayz-${name}"

    step "Step: Creating instance files"
    info "Instance directory: ${inst_dir}"
    info "Container name:      ${container_name}"

    if "${DOCKER_ARR[@]}" ps -a --format '{{.Names}}' | grep -qx "${container_name}"; then
        die "Container '${container_name}' already exists."
    fi
    [[ -e "${inst_dir}/.dayz-instance" ]] && die "Marker exists in ${inst_dir}. Use update mode or choose a new directory."

    create_instance_data_dirs "${inst_dir}"
    chmod 700 "${inst_dir}/data" "${inst_dir}/data/config" "${inst_dir}/data/state" || true

    # The default is random: a guessable RCON password lets anyone who reaches
    # the RCON port kick, ban and read player IPs.
    local rcon_pass="${CLI_RCON_PASS}"
    if [[ -z "${rcon_pass}" ]]; then
        GENERATED_RCON_PASS="$(random_secret)"
        rcon_pass="${GENERATED_RCON_PASS}"
    fi

    write_server_configs "${inst_dir}" "${name}" "${dz_port}" "${query_port}" "${CLI_ADMIN_PASS}" "${rcon_pass}"
    write_env_file "${inst_dir}" "${name}" "${dz_port}" "${query_port}" "${extra_params}" "${sync_on_start}" "${update_on_start}"
    write_steam_env "${inst_dir}" "${steam_user}" "${steam_pass}"
    write_compose_file "${inst_dir}" "${name}" "${use_host_net}" "${dz_port}"
    write_instance_marker "${inst_dir}" "${name}" "${dz_port}" "${query_port}" "${use_host_net}"
    set_rcon_access "${inst_dir}" "${CLI_RCON_EXTERNAL}" "${dz_port}"

    if [[ "${EUID}" -eq 0 ]]; then
        chown -R "${PUID}:${PGID}" "${inst_dir}" || true
    fi
    ok "Instance created."
}

# Rebuild the server image (run.sh, ban expiry daemon) and recreate a
# running instance so it uses it. 'compose restart' would keep the old image.
update_server_image() {
    local inst_dir="$1"
    local marker="${inst_dir}/.dayz-instance"
    [[ -f "${marker}" ]] || die "No instance marker at: ${marker}"

    local container_name
    container_name="$(marker_get "${marker}" "CONTAINER_NAME")"
    [[ -n "${container_name}" ]] || die "Could not read CONTAINER_NAME from marker."

    step "Step: Rebuilding the server image (run.sh and lib files)"
    ensure_server_image "${PUID}" "${PGID}" 1 || die "Building the server image failed."

    if "${DOCKER_ARR[@]}" ps --format '{{.Names}}' | grep -qx "${container_name}"; then
        if [[ "${CLI_RECREATE}" == "1" ]]; then
            run_in_dir "${inst_dir}" "${DOCKER_ARR[@]}" compose up -d
            ok "Recreated ${container_name}."
        else
            info "${container_name} keeps running on the old image until its next restart."
        fi
    else
        warn "Container '${container_name}' not running. It uses the new image on its next start."
    fi
}

# =============================================================================
# CLI Mode Support
# =============================================================================
CLI_MODE=0
CLI_NAME=""
CLI_PORT=""
CLI_QUERY_PORT=""
CLI_HOST_NET=""
CLI_STEAM_USER=""
CLI_STEAM_PASS=""
CLI_ADMIN_PASS=""
CLI_RCON_PASS=""
CLI_EXTRA_PARAMS=""
CLI_SYNC_ON_START=""
CLI_UPDATE_ON_START=""
CLI_NO_START=0
CLI_REBUILD=""
CLI_RECREATE=0
CLI_RCON_EXTERNAL="no"
CLI_RCON_ACCESS=""

show_usage() {
    cat <<'EOF'
DayZ Docker Server Installer

USAGE:
  ./install-dayz-docker.sh             # Host: install Docker if missing, open the manager
  ./install-dayz-docker.sh [OPTIONS]   # Create an instance (no questions)

REQUIRED OPTIONS:
  --steam-user <user>     Steam account username
  --steam-pass <pass>     Steam account password (or DAYZ_STEAM_PASS, preferred)
  --admin-pass <pass>     Server admin password (or DAYZ_ADMIN_PASS, preferred)
  --rcon-pass <pass>      RCON password (or DAYZ_RCON_PASS; default: random)

  Passwords given as options show up in ps and the shell history; set the
  DAYZ_*_PASS variables instead.

OPTIONAL OPTIONS:
  --name <name>           Instance name (default: server1)
  --port <port>           Game port UDP (default: 2302)
  --query-port <port>     Steam query port UDP (default: 27016)
  --host-net              Use host networking (default, bridge when
                          DAYZ_NETWORK_DEFAULT=bridge)
  --no-host-net           Use bridge networking
  --extra-params <str>    Extra DayZ launch parameters
  --sync-on-start         Auto-sync mods on container start
  --update-on-start       Auto-update server on container start
  --rcon-external         Let external RCON tools reach the server (BattleMetrics,
                          CFTools, ...). Default: only the manager can use RCON
  --no-start              Don't start container after creation
  --rebuild-image <name>  Rebuild the server image for an instance (no new instance)
  --recreate              With --rebuild-image: recreate the running container on it
  --rcon-access <name> internal|external
                          Switch RCON access of an instance (after its next restart)
  -h, --help              Show this help
EOF
}

warn_secret_arg() {
    warn "$1 puts the password on the command line (visible in ps and the shell history); prefer DAYZ_STEAM_PASS, DAYZ_ADMIN_PASS, DAYZ_RCON_PASS"
}

# "external" -> yes, "internal" -> no
rcon_access_flag() {
    case "$1" in
        external) echo yes ;;
        internal) echo no ;;
        *) die "RCON access must be internal or external, not '$1'." ;;
    esac
}

parse_args() {
    while [[ $# -gt 0 ]]; do
        case "$1" in
            -h|--help) show_usage; exit 0 ;;
            --steam-user) CLI_STEAM_USER="$2"; shift 2 ;;
            --steam-pass) CLI_STEAM_PASS="$2"; warn_secret_arg "--steam-pass"; shift 2 ;;
            --admin-pass) CLI_ADMIN_PASS="$2"; warn_secret_arg "--admin-pass"; shift 2 ;;
            --rcon-pass) CLI_RCON_PASS="$2"; warn_secret_arg "--rcon-pass"; shift 2 ;;
            --name) CLI_NAME="$2"; shift 2 ;;
            --dir) die "--dir is no longer supported: every instance lives in the volume as <name>." ;;
            --port) CLI_PORT="$2"; shift 2 ;;
            --query-port) CLI_QUERY_PORT="$2"; shift 2 ;;
            --host-net) CLI_HOST_NET="yes"; shift ;;
            --no-host-net) CLI_HOST_NET="no"; shift ;;
            --extra-params) CLI_EXTRA_PARAMS="$2"; shift 2 ;;
            --sync-on-start) CLI_SYNC_ON_START="1"; shift ;;
            --update-on-start) CLI_UPDATE_ON_START="1"; shift ;;
            --no-ufw) shift ;; # accepted for old scripts: the installer never touches the firewall
            --rcon-external) CLI_RCON_EXTERNAL="yes"; shift ;;
            --no-start) CLI_NO_START=1; shift ;;
            --rebuild-image) CLI_REBUILD="$2"; shift 2 ;;
            --recreate) CLI_RECREATE=1; shift ;;
            --rcon-access) CLI_RCON_ACCESS="${2:-}"; CLI_RCON_EXTERNAL="$(rcon_access_flag "${3:-}")" || exit 1; shift 3 ;;
            *) die "Unknown option: $1. Use --help for usage." ;;
        esac
    done

    # Secrets from the environment keep them out of ps and shell history
    # (dayz-manager install passes these names through, not their values)
    CLI_STEAM_PASS="${CLI_STEAM_PASS:-${DAYZ_STEAM_PASS:-}}"
    CLI_ADMIN_PASS="${CLI_ADMIN_PASS:-${DAYZ_ADMIN_PASS:-}}"
    CLI_RCON_PASS="${CLI_RCON_PASS:-${DAYZ_RCON_PASS:-}}"

    # Other actions on an existing instance: exported passwords must not turn them into an install
    [[ -z "${CLI_REBUILD}${CLI_RCON_ACCESS}" ]] || return 0

    if [[ -n "${CLI_STEAM_USER}" || -n "${CLI_STEAM_PASS}" || -n "${CLI_ADMIN_PASS}" || 
          -n "${CLI_NAME}" || -n "${CLI_PORT}" ]]; then
        CLI_MODE=1
    fi

    if [[ "${CLI_MODE}" == "1" ]]; then
        [[ -n "${CLI_STEAM_USER}" ]] || die "An instance needs --steam-user"
        [[ -n "${CLI_STEAM_PASS}" ]] || die "An instance needs --steam-pass"
        [[ -n "${CLI_ADMIN_PASS}" ]] || die "An instance needs --admin-pass"
        
        CLI_NAME="${CLI_NAME:-server1}"
        CLI_PORT="${CLI_PORT:-2302}"
        CLI_QUERY_PORT="${CLI_QUERY_PORT:-27016}"
        CLI_HOST_NET="${CLI_HOST_NET:-$(default_host_net)}"
        CLI_SYNC_ON_START="${CLI_SYNC_ON_START:-0}"
        CLI_UPDATE_ON_START="${CLI_UPDATE_ON_START:-0}"
        
        [[ "${CLI_NAME}" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{0,31}$ ]] || die "Invalid --name"
        [[ "${CLI_PORT}" =~ ^[0-9]+$ ]] || die "Invalid --port"
        [[ "${CLI_QUERY_PORT}" =~ ^[0-9]+$ ]] || die "Invalid --query-port"
    fi
}

# Host networking unless the launcher asks for bridge mode (Docker Desktop on
# Windows and macOS sets DAYZ_NETWORK_DEFAULT=bridge: host mode does not reach
# the host there)
default_host_net() {
    if [[ "${DAYZ_NETWORK_DEFAULT:-}" == "bridge" ]]; then echo "no"; else echo "yes"; fi
}

run_cli_mode() {
    step "Creating DayZ instance"
    
    local name="${CLI_NAME}"
    local inst_dir
    inst_dir="$(servers_root)/${name}"
    local dz_port="${CLI_PORT}"
    local query_port="${CLI_QUERY_PORT}"
    local use_host_net="${CLI_HOST_NET}"
    local steam_user="${CLI_STEAM_USER}"
    local steam_pass="${CLI_STEAM_PASS}"
    local extra_params="${CLI_EXTRA_PARAMS:-}"
    local sync_on_start="${CLI_SYNC_ON_START}"
    local update_on_start="${CLI_UPDATE_ON_START}"
    
    info "Instance name:    ${name}"
    info "Install dir:      ${inst_dir}"
    info "Game port:        ${dz_port}"
    info "Query port:       ${query_port}"
    info "Host networking:  ${use_host_net}"
    info "RCON access:      $([[ "${CLI_RCON_EXTERNAL}" == "yes" ]] && echo "external tools" || echo "manager only")"
    
    if "${DOCKER_ARR[@]}" ps -a --format '{{.Names}}' | grep -qx "dayz-${name}"; then
        die "Container 'dayz-${name}' already exists. Without an instance of that name it is a leftover: docker rm -f dayz-${name}"
    fi
    
    if [[ -e "${inst_dir}/.dayz-instance" ]]; then
        die "Instance marker exists at ${inst_dir}."
    fi
    
    create_instance "${inst_dir}" "${name}" "${use_host_net}" "${dz_port}" "${query_port}" \
        "${steam_user}" "${steam_pass}" "${extra_params}" "${sync_on_start}" "${update_on_start}"
    info "Firewall: open the UDP ports on the host with: dayz-manager ufw ${name} (Windows: firewall ${name})"
    
    step "Step: Server image"
    ensure_server_image "${PUID}" "${PGID}" || die "Building the server image failed."
    ok "Server image ${DAYZ_SERVER_IMAGE} is ready."
    
    if [[ "${CLI_NO_START}" != "1" ]]; then
        step "Step: Starting container"
        run_in_dir "${inst_dir}" "${DOCKER_ARR[@]}" compose up -d
        ok "Started: dayz-${name}"
        info "Logs: open the instance in the manager, then View Logs."
    else
        info "Container not started (--no-start)."
    fi
    
    hr
    ok "Install complete!"
    info "Instance directory: ${inst_dir}"
    info "Container name: dayz-${name}"
    show_generated_secrets
    
    # Ban expiry daemon now runs inside the container (no host timer needed)
    ok "Ban expiry daemon will run inside container (checks every minute)"
    
    info ""
    info "Manage with: dayz-manager"
}

# Switch RCON access of an existing instance (RCON settings in the UI)
# Usage: switch_rcon_access NAME yes|no
switch_rcon_access() {
    local name="$1" external="$2" inst_dir
    is_valid_instance_name "${name}" || die "Invalid instance name: ${name}"
    inst_dir="$(servers_root)/${name}"
    [[ -f "${inst_dir}/.dayz-instance" ]] || die "No instance '${name}' in $(servers_root)."
    [[ -f "${inst_dir}/data/config/BEServer_x64.cfg" ]] || die "No BEServer_x64.cfg: '${name}' has no RCON settings yet."
    set_rcon_access "${inst_dir}" "${external}" "$(marker_get "${inst_dir}/.dayz-instance" DZ_PORT)" \
        || die "Could not switch RCON access of '${name}'."
    ok "RCON access of ${name}: $([[ "${external}" == "yes" ]] && echo "external tools" || echo "manager only") (after the next restart)."
}

# =============================================================================
# Main Entry Point
# =============================================================================
main() {
    parse_args "$@"

    if ! is_manager_container; then
        # Host: make sure Docker is there, then continue in the manager
        # container, where instances are created in the volume.
        require_sudo_for_docker_socket
        ensure_docker
        if [[ "${DOCKER_GROUP_ADDED_THIS_RUN}" == "1" && "${EUID}" -ne 0 ]]; then
            hr
            warn "Docker group membership changed. Please re-login or run 'newgrp docker'."
            exit 0
        fi
        [[ $# -gt 0 ]] || exec bash "${SCRIPT_DIR}/dayz-manager"
        exec bash "${SCRIPT_DIR}/dayz-manager" install "$@"
    fi

    if [[ -n "${CLI_REBUILD}" ]]; then
        is_valid_instance_name "${CLI_REBUILD}" || die "Invalid --rebuild-image name"
        update_server_image "$(servers_root)/${CLI_REBUILD}"
        exit 0
    fi

    if [[ -n "${CLI_RCON_ACCESS}" ]]; then
        switch_rcon_access "${CLI_RCON_ACCESS}" "${CLI_RCON_EXTERNAL}"
        exit 0
    fi

    if [[ "${CLI_MODE}" != "1" ]]; then
        show_usage
        info "To answer questions instead, open the manager (dayz-manager) and press n."
        exit 2
    fi
    run_cli_mode
}

# Sourced by the tests for its functions; executed it runs the installer
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
