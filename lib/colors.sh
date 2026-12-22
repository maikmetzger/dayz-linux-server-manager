#!/usr/bin/env bash
# =============================================================================
# DayZ Server Scripts - Terminal Colors
# =============================================================================
# Colors for the output of the launcher and the installer.
# Source this file: source "${SCRIPT_DIR}/lib/colors.sh"
# =============================================================================

# Prevent double-sourcing
[[ -n "${_DAYZ_COLORS_LOADED:-}" ]] && return 0
_DAYZ_COLORS_LOADED=1

ESC=$'\033'
RESET="${ESC}[0m"
BOLD="${ESC}[1m"
DIM="${ESC}[2m"

RED="${ESC}[38;2;178;0;0m"          # #b20000 DayZ blood red (24-bit)
GREEN="${ESC}[32m"
YELLOW="${ESC}[38;2;255;255;0m"
WHITE="${ESC}[37m"
