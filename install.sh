#!/usr/bin/env bash
# =============================================================================
# DayZ Manager - installer (Linux)
# =============================================================================
#   curl -fsSL https://raw.githubusercontent.com/maikmetzger/dayz-linux-server-manager/main/install.sh | bash
#
# Installs Docker when it is missing (Ubuntu/Debian), pulls the manager image
# and puts the `dayz-manager` launcher into PATH. Everything else (the UI,
# Python, the server image) comes from the images; servers are created in the
# manager. Without a git checkout on the host, `dayz-manager update` pulls new
# images and replaces the launcher.
#
# Options:
#   --yes            answer every question with yes (needed without a terminal)
#   --prefix DIR     install folder (default: /opt/dayz-manager as root,
#                    ~/.local/share/dayz-manager otherwise)
#   --bin DIR        folder for the dayz-manager link (default: /usr/local/bin
#                    as root, ~/.local/bin otherwise)
#   --image IMAGE    manager image (default: ghcr.io/maikmetzger/dayz-manager:latest)
#   --no-docker      never install Docker, only check it
# This file must stay self-contained: it runs before anything else is on disk.
# =============================================================================

set -euo pipefail

IMAGE="${DAYZ_MANAGER_IMAGE:-ghcr.io/maikmetzger/dayz-manager:latest}"
ASSUME_YES=0
INSTALL_DOCKER=1
PREFIX=""
BIN_DIR=""
SUDO=""
DOCKER=(docker)

say()  { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
warn() { printf 'WARN: %s\n' "$*" >&2; }
die()  { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
has()  { command -v "$1" >/dev/null 2>&1; }

# Yes/no from the terminal, also when this script itself arrives on stdin (curl | bash)
ask() {
    local question="$1" answer=""
    [[ "${ASSUME_YES}" == "1" ]] && return 0
    [[ -r /dev/tty ]] || die "No terminal for the question '${question}'. Run again with --yes."
    read -r -p "${question} [Y/n]: " answer < /dev/tty || true
    [[ "${answer:-y}" =~ ^[Yy] ]]
}

usage() {
    cat <<'EOF'
DayZ Manager installer (Linux): Docker, the manager image, the dayz-manager command.

Options:
  --yes            answer every question with yes (needed without a terminal)
  --prefix DIR     install folder (root: /opt/dayz-manager, else ~/.local/share/dayz-manager)
  --bin DIR        folder for the dayz-manager link (root: /usr/local/bin, else ~/.local/bin)
  --image IMAGE    manager image (default: ghcr.io/maikmetzger/dayz-manager:latest)
  --no-docker      never install Docker, only check it
EOF
}

parse_args() {
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --yes|-y)    ASSUME_YES=1; shift ;;
            --prefix)    PREFIX="${2:?--prefix needs a folder}"; shift 2 ;;
            --bin)       BIN_DIR="${2:?--bin needs a folder}"; shift 2 ;;
            --image)     IMAGE="${2:?--image needs a name}"; shift 2 ;;
            --no-docker) INSTALL_DOCKER=0; shift ;;
            -h|--help)   usage; exit 0 ;;
            *)           die "Unknown option: $1" ;;
        esac
    done
}

# Install folders: system wide as root, in the home folder otherwise
default_paths() {
    if [[ "${EUID}" -eq 0 ]]; then
        PREFIX="${PREFIX:-/opt/dayz-manager}"
        BIN_DIR="${BIN_DIR:-/usr/local/bin}"
    else
        PREFIX="${PREFIX:-${HOME}/.local/share/dayz-manager}"
        BIN_DIR="${BIN_DIR:-${HOME}/.local/bin}"
        has sudo && SUDO="sudo"
    fi
}

# -----------------------------------------------------------------------------
# Docker
# -----------------------------------------------------------------------------

# Docker Engine and the compose plugin from Docker's apt repository
install_docker_apt() {
    local id codename arch
    id="$(. /etc/os-release && echo "${ID:-}")"
    codename="$(. /etc/os-release && echo "${VERSION_CODENAME:-}")"
    case "${id}" in
        ubuntu|debian) ;;
        *) die "Installing Docker automatically works on Ubuntu and Debian. Install Docker Engine (https://docs.docker.com/engine/install/), then run this again." ;;
    esac
    [[ "${EUID}" -eq 0 || -n "${SUDO}" ]] || die "Installing Docker needs root: run this again with sudo."
    ${SUDO} apt-get update -y
    ${SUDO} apt-get install -y ca-certificates curl
    ${SUDO} install -m 0755 -d /etc/apt/keyrings
    ${SUDO} curl -fsSL "https://download.docker.com/linux/${id}/gpg" -o /etc/apt/keyrings/docker.asc
    ${SUDO} chmod a+r /etc/apt/keyrings/docker.asc
    arch="$(dpkg --print-architecture)"
    echo "deb [arch=${arch} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${id} ${codename} stable" \
        | ${SUDO} tee /etc/apt/sources.list.d/docker.list >/dev/null
    ${SUDO} apt-get update -y
    ${SUDO} apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    ${SUDO} systemctl enable --now docker
}

# Docker there and reachable? Picks plain docker or sudo docker.
ensure_docker() {
    step "Docker"
    if ! has docker; then
        [[ "${INSTALL_DOCKER}" == "1" ]] || die "Docker is not installed (--no-docker)."
        ask "Docker is not installed. Install Docker Engine now?" || die "Docker is required."
        install_docker_apt
    fi
    if docker info >/dev/null 2>&1; then
        DOCKER=(docker)
    elif [[ -n "${SUDO}" ]] && ${SUDO} docker info >/dev/null 2>&1; then
        DOCKER=(sudo docker)
        offer_docker_group
    else
        die "Docker is installed but its daemon is not reachable. Check: sudo systemctl status docker"
    fi
    "${DOCKER[@]}" compose version >/dev/null 2>&1 || die "The Docker compose plugin is missing (package docker-compose-plugin)."
    say "Docker: $("${DOCKER[@]}" --version)"
}

# Without the docker group every start needs sudo
offer_docker_group() {
    local user
    user="$(id -un)"
    if ask "Add '${user}' to the docker group, so dayz-manager runs without sudo?"; then
        ${SUDO} usermod -aG docker "${user}"
        warn "Log out and in again (or run 'newgrp docker') before you start dayz-manager."
    fi
}

# -----------------------------------------------------------------------------
# Manager
# -----------------------------------------------------------------------------

pull_manager() {
    step "Pulling ${IMAGE}"
    "${DOCKER[@]}" pull "${IMAGE}" || die "Could not pull ${IMAGE}. Is the image public, is the network up?"
}

# The launcher and the shell helpers it sources come out of the manager image,
# so they always match it. Written next to each other, then renamed into place.
install_launcher() {
    step "Installing the launcher into ${PREFIX}"
    mkdir -p "${PREFIX}" "${BIN_DIR}"
    local tmp
    tmp="$(mktemp -d "${PREFIX}/.install.XXXXXX")"
    if ! "${DOCKER[@]}" run --rm --entrypoint tar "${IMAGE}" -C /app -cf - dayz-manager lib | tar -xf - -C "${tmp}"; then
        rm -rf "${tmp}"
        die "Could not copy the launcher out of ${IMAGE}."
    fi
    printf 'DAYZ_RELEASE=1\nDAYZ_MANAGER_IMAGE=%s\n' "${IMAGE}" > "${tmp}/release.env"
    rm -rf "${PREFIX}/lib"
    mv "${tmp}/lib" "${PREFIX}/lib"
    mv "${tmp}/dayz-manager" "${PREFIX}/dayz-manager"
    mv "${tmp}/release.env" "${PREFIX}/release.env"
    rm -rf "${tmp}"
    chmod 0755 "${PREFIX}/dayz-manager"
    ln -sfn "${PREFIX}/dayz-manager" "${BIN_DIR}/dayz-manager"
}

next_steps() {
    step "Done"
    case ":${PATH}:" in
        *":${BIN_DIR}:"*) say "Start the manager with: dayz-manager" ;;
        *) say "Start the manager with: ${BIN_DIR}/dayz-manager"
           say "(add ${BIN_DIR} to PATH to type just dayz-manager)" ;;
    esac
    say "The first start creates the volume and the server image; press n there for a new server."
    say "Later updates: dayz-manager update"
}

main() {
    parse_args "$@"
    default_paths
    ensure_docker
    pull_manager
    install_launcher
    next_steps
}

# Sourced by the tests for its functions; run as a file or from a pipe it installs
if [[ -z "${BASH_SOURCE[0]:-}" || "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
