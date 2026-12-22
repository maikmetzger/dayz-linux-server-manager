#!/usr/bin/env bash
# =============================================================================
# DayZ Docker Server Installer
# =============================================================================
# Creates and manages DayZ server instances in Docker containers
# Supports both interactive TUI wizard and CLI mode
#
# On the host it only makes sure Docker is installed, then hands over to
# ./dayz-manager, which runs this script again inside the manager container.
# There it creates instances in the volume layout (lib/instance_files.sh).
# =============================================================================

set -euo pipefail
IFS=$'\n\t'
trap 'echo "ERROR: failed on line $LINENO" >&2' ERR

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

# =============================================================================
# Load Libraries
# =============================================================================
for lib in colors tui menu dialogs utils docker instance stack instance_files; do
    source "${SCRIPT_DIR}/lib/${lib}.sh"
done

# Set up cleanup trap
trap cleanup EXIT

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
# Additional Installer-Specific Prompts
# =============================================================================
prompt_default() {
    local msg="$1" def="$2"
    read -r -p "${msg} [${def}]: " ans || true
    echo "${ans:-$def}"
}

# Like prompt_default, but the input is not echoed and the default stays hidden
prompt_secret() {
    local msg="$1" def="$2" ans=""
    read -rs -p "${msg} [hidden, Enter keeps the default]: " ans || true
    echo >&2
    echo "${ans:-$def}"
}

# Passwords the installer generated (Enter on the prompt, no CLI value) are
# shown once, so the owner can use RCON tools and #login in game.
GENERATED_ADMIN_PASS=""
GENERATED_RCON_PASS=""
show_generated_secrets() {
    [[ -n "${GENERATED_ADMIN_PASS}${GENERATED_RCON_PASS}" ]] || return 0
    info ""
    info "Generated passwords (shown once; change them in the manager: Admin tools, Passwords):"
    [[ -z "${GENERATED_ADMIN_PASS}" ]] || info "  DayZ admin (#login): ${GENERATED_ADMIN_PASS}"
    [[ -z "${GENERATED_RCON_PASS}" ]] || info "  RCON:                ${GENERATED_RCON_PASS}"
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
${YLW}WARN:${C0} Docker is installed but your current shell user cannot access the Docker daemon socket.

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
# UFW Configuration
# =============================================================================
run_sudo_arr() {
    if [[ -n "${SUDO}" ]]; then
        run_arr sudo "$@"
    else
        run_arr "$@"
    fi
}

ufw_allow_with_comment_fallback() {
    local rule="$1" comment="$2"
    if run_sudo_arr ufw allow "${rule}" comment "${comment}"; then
        return 0
    fi
    warn "ufw rule with comment failed; retrying without comment."
    run_sudo_arr ufw allow "${rule}"
}

configure_ufw() {
    local port="$1" query="$2" inst_dir="$3"
    if is_manager_container; then
        info "Firewall: open the UDP ports on the host with: ./dayz-manager ufw $(basename "${inst_dir}")"
        return 0
    fi
    is_cmd ufw || { warn "ufw not installed; skipping firewall rules."; return 0; }

    step "Step: Firewall (UFW) rules"
    
    local missing=0
    local port_rule="${port}:$((port+3))/udp"
    local query_rule="${query}/udp"
    
    if ${SUDO} ufw status | grep -q "${port_rule}"; then
        info "Rule exists for Game Ports: ${port_rule}"
    else
        missing=1
        info "MISSING Rule for Game Ports: ${port_rule}"
    fi
    
    if ${SUDO} ufw status | grep -q "${query_rule}"; then
        info "Rule exists for Query Port: ${query_rule}"
    else
        missing=1
        info "MISSING Rule for Query Port: ${query_rule}"
    fi

    if [[ $missing -eq 0 ]]; then
        ok "All firewall rules are already present."
        return 0
    fi
    
    info "New rules will be recorded in: ${inst_dir}/UFW_RULES.txt"
    
    if ! prompt_yn "Add MISSING UFW rules now?" "Y"; then
        warn "Skipping UFW changes."; return 0
    fi

    require_root_or_sudo
    mkdir -p "${inst_dir}"

    cat > "${inst_dir}/UFW_RULES.txt" <<EOF
DayZ UFW rules for this instance

1) UDP ${port}:$((port+3))
   Purpose: DayZ server base game port range (base +0..+3)

2) UDP ${query}
   Purpose: Steam query port (steamQueryPort in serverDZ.cfg)
EOF
    chmod 600 "${inst_dir}/UFW_RULES.txt" || true

    ufw_allow_with_comment_fallback "${port_rule}" "DayZ game ports (base +0..+3)"
    ufw_allow_with_comment_fallback "${query_rule}" "DayZ Steam query port"

    ${SUDO} ufw status | grep -qi "Status: active" && ok "UFW active; rules applied." || warn "UFW inactive; rules added but not active."
}

# =============================================================================
# Instance Deletion
# =============================================================================
delete_instance_dir() {
    local inst_dir="$1"
    local marker="${inst_dir}/.dayz-instance"
    [[ -f "${marker}" ]] || die "No instance marker at: ${marker}"

    local name container_name
    name="$(marker_get "${marker}" "INSTANCE_NAME")"
    container_name="$(marker_get "${marker}" "CONTAINER_NAME")"
    [[ -n "${name}" ]] || name="$(basename "${inst_dir}")"
    [[ -n "${container_name}" ]] || container_name="dayz-${name}"

    step "Step: Delete instance"
    warn "You are about to DELETE this DayZ instance:"
    warn "  Instance name:   ${name}"
    warn "  Container name:  ${container_name}"
    warn "  Directory:       ${inst_dir}"

    if ! prompt_yn "Continue with deletion?" "N"; then
        warn "Deletion cancelled."
        return 1
    fi

    local confirm_input=""
    read -r -p "Type the instance name '${name}' to confirm: " confirm_input || true
    [[ "${confirm_input}" == "${name}" ]] || die "Confirmation did not match. Aborting."

    if [[ -f "${inst_dir}/docker-compose.yml" ]]; then
        run_in_dir "${inst_dir}" "${DOCKER_ARR[@]}" compose down --remove-orphans || true
    fi

    if "${DOCKER_ARR[@]}" ps -a --format '{{.Names}}' | grep -qx "${container_name}"; then
        run_arr "${DOCKER_ARR[@]}" rm -f "${container_name}"
    fi

    if rm -rf "${inst_dir}" 2>/dev/null; then
        :
    else
        warn "Direct rm failed (permissions). Retrying with sudo."
        run_arr ${SUDO:+"$SUDO"} rm -rf "${inst_dir}"
    fi

    ok "Deleted instance '${name}'."
}

delete_container_only() {
    local container="$1"

    step "Step: Delete container"
    warn "You are about to DELETE the container:"
    warn "  ${container}"
    if ! prompt_yn "Continue with deletion?" "N"; then
        warn "Deletion cancelled."
        return 1
    fi

    local confirm_input=""
    read -r -p "Type DELETE to confirm: " confirm_input || true
    [[ "${confirm_input}" == "DELETE" ]] || die "Confirmation did not match. Aborting."

    local workdir=""
    workdir="$(compose_workdir_for_container "${container}")"

    if [[ -n "${workdir}" && -d "${workdir}" && -f "${workdir}/docker-compose.yml" ]]; then
        run_in_dir "${workdir}" "${DOCKER_ARR[@]}" compose down --remove-orphans || true
    fi

    if "${DOCKER_ARR[@]}" ps -a --format '{{.Names}}' | grep -qx "${container}"; then
        run_arr "${DOCKER_ARR[@]}" rm -f "${container}"
    fi

    if [[ -n "${workdir}" ]] && container_has_compose_dir "${workdir}"; then
        warn "Compose working directory detected: ${workdir}"
        if prompt_yn "Delete that directory as well?" "Y"; then
            if rm -rf "${workdir}" 2>/dev/null; then :
            else run_arr ${SUDO:+"$SUDO"} rm -rf "${workdir}"; fi
            ok "Deleted directory: ${workdir}"
        else
            warn "Directory kept: ${workdir}"
        fi
    fi

    ok "Deleted container '${container}'."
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
RestrictRCon 1
"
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
# Usage: create_instance DIR NAME HOST_NET(yes|no) PORT QUERY_PORT STEAM_USER STEAM_PASS EXTRA_PARAMS SYNC_ON_START UPDATE_ON_START RCON_PASS
create_instance() {
    local inst_dir="$1" name="$2"
    local use_host_net="$3" dz_port="$4" query_port="$5"
    local steam_user="$6" steam_pass="$7" extra_params="$8"
    local sync_on_start="$9" update_on_start="${10}"
    local rcon_pass="${11}"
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

    # The TUI and the CLI both collect the admin password into CLI_ADMIN_PASS;
    # only ask when nothing was provided.
    # Defaults are random: a guessable RCON password lets anyone who reaches
    # the RCON port kick, ban and read player IPs.
    local admin_pw="${CLI_ADMIN_PASS:-}"
    if [[ -z "${admin_pw}" ]]; then
        GENERATED_ADMIN_PASS="$(random_secret)"
        admin_pw="$(prompt_secret "Set passwordAdmin for serverDZ.cfg (Enter keeps a random one)" "${GENERATED_ADMIN_PASS}")"
    fi
    if [[ -z "${rcon_pass}" ]]; then
        GENERATED_RCON_PASS="$(random_secret)"
        rcon_pass="${GENERATED_RCON_PASS}"
    fi

    write_server_configs "${inst_dir}" "${name}" "${dz_port}" "${query_port}" "${admin_pw}" "${rcon_pass}"
    write_env_file "${inst_dir}" "${name}" "${dz_port}" "${query_port}" "${extra_params}" "${sync_on_start}" "${update_on_start}"
    write_steam_env "${inst_dir}" "${steam_user}" "${steam_pass}"
    write_compose_file "${inst_dir}" "${name}" "${use_host_net}" "${dz_port}"
    write_instance_marker "${inst_dir}" "${name}" "${dz_port}" "${query_port}" "${use_host_net}"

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
        # --rebuild-image answers up front (--recreate), the menu asks
        local recreate=0
        if [[ -n "${CLI_REBUILD}" ]]; then
            recreate="${CLI_RECREATE}"
        elif prompt_yn "Container '${container_name}' is running. Recreate it with the new image now?" "Y"; then
            recreate=1
        fi
        if [[ "${recreate}" == "1" ]]; then
            run_in_dir "${inst_dir}" "${DOCKER_ARR[@]}" compose up -d
            ok "Recreated ${container_name}."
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
CLI_NO_UFW=0
CLI_NO_START=0
CLI_REBUILD=""
CLI_RECREATE=0

show_usage() {
    cat <<'EOF'
DayZ Docker Server Installer

USAGE:
  ./install-dayz-docker.sh                    # Interactive wizard mode
  ./install-dayz-docker.sh [OPTIONS]          # CLI mode (non-interactive)

REQUIRED OPTIONS (CLI mode):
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
  --no-ufw                Skip UFW firewall configuration
  --no-start              Don't start container after creation
  --rebuild-image <name>  Rebuild the server image for an instance (no new instance)
  --recreate              With --rebuild-image: recreate the running container on it
  -h, --help              Show this help
EOF
}

warn_secret_arg() {
    warn "$1 puts the password on the command line (visible in ps and the shell history); prefer DAYZ_STEAM_PASS, DAYZ_ADMIN_PASS, DAYZ_RCON_PASS"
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
            --no-ufw) CLI_NO_UFW=1; shift ;;
            --no-start) CLI_NO_START=1; shift ;;
            --rebuild-image) CLI_REBUILD="$2"; shift 2 ;;
            --recreate) CLI_RECREATE=1; shift ;;
            *) die "Unknown option: $1. Use --help for usage." ;;
        esac
    done

    # Secrets from the environment keep them out of ps and shell history
    # (dayz-manager install passes these names through, not their values)
    CLI_STEAM_PASS="${CLI_STEAM_PASS:-${DAYZ_STEAM_PASS:-}}"
    CLI_ADMIN_PASS="${CLI_ADMIN_PASS:-${DAYZ_ADMIN_PASS:-}}"
    CLI_RCON_PASS="${CLI_RCON_PASS:-${DAYZ_RCON_PASS:-}}"

    if [[ -n "${CLI_STEAM_USER}" || -n "${CLI_STEAM_PASS}" || -n "${CLI_ADMIN_PASS}" || 
          -n "${CLI_NAME}" || -n "${CLI_PORT}" ]]; then
        CLI_MODE=1
    fi

    if [[ "${CLI_MODE}" == "1" ]]; then
        [[ -n "${CLI_STEAM_USER}" ]] || die "CLI mode requires --steam-user"
        [[ -n "${CLI_STEAM_PASS}" ]] || die "CLI mode requires --steam-pass"
        [[ -n "${CLI_ADMIN_PASS}" ]] || die "CLI mode requires --admin-pass"
        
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
    step "CLI Mode: Creating DayZ instance"
    
    local name="${CLI_NAME}"
    local inst_dir
    inst_dir="$(servers_root)/${name}"
    local dz_port="${CLI_PORT}"
    local query_port="${CLI_QUERY_PORT}"
    local use_host_net="${CLI_HOST_NET}"
    local steam_user="${CLI_STEAM_USER}"
    local steam_pass="${CLI_STEAM_PASS}"
    local rcon_pass="${CLI_RCON_PASS:-}"   # empty: create_instance picks a random one
    local extra_params="${CLI_EXTRA_PARAMS:-}"
    local sync_on_start="${CLI_SYNC_ON_START}"
    local update_on_start="${CLI_UPDATE_ON_START}"
    
    info "Instance name:    ${name}"
    info "Install dir:      ${inst_dir}"
    info "Game port:        ${dz_port}"
    info "Query port:       ${query_port}"
    info "Host networking:  ${use_host_net}"
    
    if "${DOCKER_ARR[@]}" ps -a --format '{{.Names}}' | grep -qx "dayz-${name}"; then
        die "Container 'dayz-${name}' already exists."
    fi
    
    if [[ -e "${inst_dir}/.dayz-instance" ]]; then
        die "Instance marker exists at ${inst_dir}."
    fi
    
    if [[ "${CLI_NO_UFW}" != "1" ]]; then
        configure_ufw "${dz_port}" "${query_port}" "${inst_dir}"
    else
        info "Skipping UFW configuration (--no-ufw)"
    fi
    
    create_instance "${inst_dir}" "${name}" "${use_host_net}" "${dz_port}" "${query_port}" \
        "${steam_user}" "${steam_pass}" "${extra_params}" "${sync_on_start}" "${update_on_start}" \
        "${rcon_pass}"
    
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
    ok "CLI install complete!"
    info "Instance directory: ${inst_dir}"
    info "Container name: dayz-${name}"
    show_generated_secrets
    
    # Ban expiry daemon now runs inside the container (no host timer needed)
    ok "Ban expiry daemon will run inside container (checks every minute)"
    
    info ""
    info "Manage with: ./dayz-manager"
}

# =============================================================================
# TUI Interactive Logic
# =============================================================================
main_tui() {
    local scan_root
    scan_root="$(servers_root)"
    
    while true; do
        draw_header "DayZ Docker Installer"
        
        mapfile -t markers < <(discover_instances_under "${scan_root}")
        mapfile -t containers < <(list_dayz_containers)
        
        local -a menu_items=()
        menu_items+=("🆕|Create NEW Instance")

        if [[ "${#markers[@]}" -gt 0 ]]; then
            menu_items+=("🔄|Rebuild Server Image for Instance")
        else
            menu_items+=("🔄|Rebuild Server Image (No instances found)")
        fi
        
        menu_items+=("🗑️|Delete Instance/Container")
        menu_items+=("--------------------")
        menu_items+=("✨|Run Server Manager")
        menu_items+=("--------------------")
        menu_items+=("❌|Exit")
        
        if ! run_menu menu_items "Main Menu"; then return; fi
        
        local selected_item="${menu_items[$MENU_RESULT]}"
        case "$selected_item" in
            "🆕|Create NEW Instance") tui_create_instance ;;
            "🔄|Rebuild Server Image"*)
                if [[ "${#markers[@]}" -eq 0 ]]; then
                    show_message "No marker-based instances found." "Error"
                    continue
                fi
                tui_update_instance "${markers[@]}"
                ;;
            "🗑️|Delete Instance/Container") tui_delete_menu "${scan_root}" || true ;;
            "✨|Run Server Manager")
                if [[ -f "${SCRIPT_DIR}/server-manager.sh" ]]; then
                    bash "${SCRIPT_DIR}/server-manager.sh"
                    # After returning from server-manager, we stay in the installer
                    # and let the loop continue or return to main_menu.
                else
                    show_message "server-manager.sh not found."
                fi
                ;;
            "❌|Exit"|----*)
                exit 0
                ;;
        esac
    done
}

tui_create_instance() {
    local name
    name=$(read_input "Instance Name" "${preset_name:-server1}" "Create Instance")
    [[ -z "$name" ]] && return
    
    is_valid_instance_name "$name" || { show_message "Invalid name." "Error"; return; }

    # The volume subpaths in the compose file are <name>/data/..., so the
    # instance folder is always <servers root>/<name>.
    if [[ -e "$(servers_root)/${name}" ]]; then
        show_message "An instance named '${name}' already exists." "Error"
        return
    fi
    
    local use_host_net="yes" net_default="y"
    [[ "$(default_host_net)" == "yes" ]] || net_default="n"
    if ! confirm "Use Host Networking? (Recommended on Linux)" "${net_default}"; then
        use_host_net="no"
    fi
    
    local dz_port query_port
    dz_port=$(read_input "DayZ Game Port (UDP)" "${preset_dz_port:-2302}" "Network Config")
    [[ -z "$dz_port" ]] && return
    
    query_port=$(read_input "Steam Query Port (UDP)" "${preset_query_port:-27016}" "Network Config")
    [[ -z "$query_port" ]] && return
    
    local steam_user steam_pass
    while true; do
        steam_user=$(read_input "Steam Username (REQUIRED)" "" "Steam Credentials")
        [[ -z "$steam_user" ]] && continue
        [[ "${steam_user,,}" == "anonymous" ]] && { show_message "Anonymous not allowed for DayZ." "Error"; continue; }
        break
    done
    if [[ "$steam_user" != "anonymous" ]]; then
        steam_pass=$(read_secret "Steam Password" "" "Steam Credentials")
    fi
    
    # Enter keeps a random password (shown once at the end of the install)
    local admin_pass admin_default rcon_default
    admin_default="$(random_secret)"
    admin_pass=$(read_secret "DayZ Admin Password (Enter = random)" "${admin_default}" "Security")
    [[ -z "$admin_pass" ]] && return
    [[ "${admin_pass}" != "${admin_default}" ]] || GENERATED_ADMIN_PASS="${admin_default}"
    
    local rcon_pass
    rcon_default="$(random_secret)"
    rcon_pass=$(read_secret "RCON Password (Enter = random)" "${rcon_default}" "Security")
    [[ -z "$rcon_pass" ]] && return
    [[ "${rcon_pass}" != "${rcon_default}" ]] || GENERATED_RCON_PASS="${rcon_default}"
    
    CLI_NAME="$name"
    CLI_HOST_NET="$use_host_net"
    CLI_PORT="$dz_port"
    CLI_QUERY_PORT="$query_port"
    CLI_STEAM_USER="$steam_user"
    CLI_STEAM_PASS="$steam_pass"
    CLI_ADMIN_PASS="$admin_pass"
    CLI_RCON_PASS="$rcon_pass"
    CLI_SYNC_ON_START="0"
    CLI_UPDATE_ON_START="0"
    
    printf "%s" "$SHOW_CURSOR" "$CLEAR_SCREEN"
    hr
    info "Configuration complete. Starting installation..."
    hr
    
    run_cli_mode
    
    printf "\n%s%sPress Enter to return to menu...%s" "$DIM" "$BOLD" "$RESET"
    read -rsn1
}

tui_update_instance() {
    local -a markers=("${@}")
    local -a items=()
    local -a paths=()
    
    for m in "${markers[@]}"; do
        local n d
        n="$(marker_get "${m}" "INSTANCE_NAME")"
        d="$(dirname "${m}")"
        items+=("📁|${n:-?} (${d})")
        paths+=("$d")
    done
    items+=("--------------------")
    items+=("←|Cancel")
    
    if run_menu items "Rebuild Server Image - Select Instance"; then
        if [[ $MENU_RESULT -lt ${#paths[@]} ]]; then
            local chosen="${paths[$MENU_RESULT]}"
            printf "%s" "$SHOW_CURSOR" "$CLEAR_SCREEN"
            update_server_image "$chosen"
            printf "\n%s%sPress Enter to return to menu...%s" "$DIM" "$BOLD" "$RESET"
            read -rsn1
        fi
    fi
    return 0
}

tui_delete_menu() {
    local scan_root="$1"
    local choices=("🏷️|Marker-based Instances" "🐳|Containers detected by Docker" "--------------------" "←|Back")
    
    while true; do
        if ! run_menu choices "Delete Instance"; then return; fi
        
        local selected_choice="${choices[$MENU_RESULT]}"
        case "$selected_choice" in
            "🏷️|Marker-based Instances")
                mapfile -t markers < <(discover_instances_under "${scan_root}")
                if [[ ${#markers[@]} -eq 0 ]]; then
                    show_message "No instances found."
                    continue
                fi
                local -a items=() paths=()
                for m in "${markers[@]}"; do
                    local n d
                    n="$(marker_get "${m}" "INSTANCE_NAME")"
                    d="$(dirname "${m}")"
                    items+=("🗑️|${n} ($d)")
                    paths+=("$d")
                done
                items+=("--------------------")
                items+=("←|Back")
                
                if run_menu items "Select Instance to DELETE"; then
                    local selected_item="${items[$MENU_RESULT]}"
                    if [[ "$selected_item" == "←|Back" || "$selected_item" == ----* ]]; then continue; fi
                    
                    local p="${paths[$MENU_RESULT]}"
                    if confirm "DELETE directory and data: $p?" "n"; then
                        printf "%s" "$SHOW_CURSOR" "$CLEAR_SCREEN"
                        collect_presets_from_dir "$p"
                        delete_instance_dir "$p"
                        return
                    fi
                fi
                ;;
            "🐳|Containers detected by Docker")
                mapfile -t containers < <(list_dayz_containers)
                if [[ ${#containers[@]} -eq 0 ]]; then
                    show_message "No containers found."
                    continue
                fi
                local -a c_items=()
                for c in "${containers[@]}"; do c_items+=("🗑️|$c"); done
                c_items+=("--------------------")
                c_items+=("←|Back")
                if run_menu c_items "Select Container to DELETE"; then
                    local selected_item="${c_items[$MENU_RESULT]}"
                    if [[ "$selected_item" == "←|Back" || "$selected_item" == ----* ]]; then continue; fi
                    
                    local ctn="${containers[$MENU_RESULT]}"
                    if confirm "DELETE container $ctn?" "n"; then
                        printf "%s" "$SHOW_CURSOR" "$CLEAR_SCREEN"
                        collect_presets_from_container "$ctn"
                        delete_container_only "$ctn"
                        return
                    fi
                fi
                ;;
            "←|Back"|----*) return 0 ;;
        esac
    done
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
        cleanup
        trap - EXIT
        exec bash "${SCRIPT_DIR}/dayz-manager" install "$@"
    fi

    if [[ -n "${CLI_REBUILD}" ]]; then
        is_valid_instance_name "${CLI_REBUILD}" || die "Invalid --rebuild-image name"
        update_server_image "$(servers_root)/${CLI_REBUILD}"
        exit 0
    fi

    if [[ "${CLI_MODE}" == "1" ]]; then
        run_cli_mode
        exit 0
    fi
    
    main_tui
}

# Sourced by the tests for its functions; executed it runs the installer
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
