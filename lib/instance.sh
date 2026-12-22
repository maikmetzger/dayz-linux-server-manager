#!/usr/bin/env bash
# =============================================================================
# DayZ Server Scripts - Instance Management
# =============================================================================
# Instance discovery
# =============================================================================

# Prevent double-sourcing
[[ -n "${_DAYZ_INSTANCE_LOADED:-}" ]] && return 0
_DAYZ_INSTANCE_LOADED=1

# -----------------------------------------------------------------------------
# Instance Discovery
# -----------------------------------------------------------------------------

# Discover instances by scanning for .dayz-instance markers
# Usage: discover_instances_under "/home/user/servers"
# Returns: paths to marker files, one per line
discover_instances_under() {
    local root="$1"
    [[ -d "${root}" ]] || return 0
    find "${root}" -maxdepth 3 -type f -name ".dayz-instance" -print 2>/dev/null || true
}
