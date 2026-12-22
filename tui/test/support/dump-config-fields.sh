#!/usr/bin/env bash
# Prints the settings tables of lib/config.sh (SERVERDZ_* or BESERVER_*) as
# 0x1F separated rows for test/settings-parity.test.ts.
# Usage: dump-config-fields.sh REPO_ROOT SERVERDZ|BESERVER
set -euo pipefail
SCRIPT_DIR="$1"
source "$SCRIPT_DIR/lib/config.sh"
dump() {
    local prefix="$1"
    local -n order="${prefix}_CATEGORY_ORDER" cats="${prefix}_CATEGORIES" disp="${prefix}_CATEGORY_DISPLAY"
    local -n defs="${prefix}_DEFAULTS" memos="${prefix}_MEMOS" val="${prefix}_VALIDATION"
    local c k
    for c in "${order[@]}"; do printf 'C\x1f%s\x1f%s\x1f%s\n' "$c" "${disp[$c]#*|}" "${cats[$c]}"; done
    for k in "${!defs[@]}"; do printf 'D\x1f%s\x1f%s\n' "$k" "${defs[$k]}"; done
    for k in "${!memos[@]}"; do printf 'M\x1f%s\x1f%s\n' "$k" "${memos[$k]}"; done
    for k in "${!val[@]}"; do printf 'V\x1f%s\x1f%s\n' "$k" "${val[$k]}"; done
}
dump "$2"
