#!/usr/bin/env bash
# Prints the source hash label of an image as lib/stack.sh computes it, so the
# GitHub Action labels published images the same way a local build would.
# Usage: docker/image-hash.sh server [PUID PGID] | manager
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
for lib in colors utils docker stack; do
    # shellcheck source=/dev/null
    source "${SCRIPT_DIR}/lib/${lib}.sh"
done

case "${1:-}" in
    server)
        ids="${DAYZ_DEFAULT_IDS}"
        [[ $# -ge 3 ]] && ids="$2:$3"
        server_image_hash "${ids%%:*}" "${ids##*:}"
        ;;
    manager)
        manager_image_hash
        ;;
    *) echo "Usage: $0 server [PUID PGID] | manager" >&2; exit 2 ;;
esac
