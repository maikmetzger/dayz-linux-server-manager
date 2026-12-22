# Changelog

## 2.0.0

The manager is a new app. The old Bash menu is gone, everything runs in Docker, and servers live in a Docker volume.

### Breaking changes
- `server-manager.sh` and `rcon.sh` are removed. Start the manager with `dayz-manager` (git checkout: `./dayz-manager`)
- Servers live in the Docker volume `dayz-servers` instead of `~/servers`. The first start offers to move old servers; the copy is checked and the old folders stay as backup. `export` and `import` give direct file access
- `install-dayz-docker.sh` asks no questions anymore: without options it opens the manager, with options it creates a server. `--dir` is gone, `--no-ufw` has no effect (the installer never touches the firewall)
- RCON of new servers can only be reached by the manager. External tools (BattleMetrics, CFTools, ...) have to be allowed. Existing and migrated servers keep their open port

### Added
- New UI (Bun, OpenTUI, SolidJS) with live status, mouse support and a dashboard with CPU, memory, uptime and mods
  - Servers: create (one form with checks and free ports), rebuild, delete, start, stop, restart, update, shell
  - Mod Manager with load order, dependency checks, sync, fix and update check; Steam Workshop browser with details and automatic dependencies
  - Loot economy: `types.xml` table with filters and vanilla values, modular loot dashboard to link, merge, ignore and roll back CE files of mods
  - Server settings, RCON settings and mod configs, with value checks and backups
  - Admin tools: live player list, kick, ban with duration, messages, ban list, admin IDs of VPPAdminTools, Community Online Tools, ZomBerry and DayZ Expansion, passwords
  - Server control, wipe by category, RCON console, container log and log files with filter and follow
- RCON access: choose "manager only" (default) or "external tools" when creating a server, or later in RCON settings. The bind address, the published port (bridge networking) and the `ufw`/`firewall` commands follow the choice. Without the UI: `--rcon-external`, `--rcon-access NAME internal|external`
- One command installers: `install.sh` (Linux, installs Docker on Ubuntu and Debian) and `install.ps1` (Windows with Docker Desktop, bridge networking)
- Images for the server and the manager on `ghcr.io`, built and tested by a GitHub Action. A published server image is used only when it matches the sources and the owner (1000:1000), otherwise it is built locally
- `dayz-manager update`, or key u in the app: new manager image, launcher and server image; servers keep running
- `dayz-manager` commands `migrate`, `export`, `import`, `ufw`, `firewall` (Windows), `build`, `shell`
- README as a guide with screenshots, MIT license

### Security
- Default RCON and admin passwords were guessable (`rcon` plus three digits); they are random now and shown once
- Passwords no longer appear on command lines (`ps`) or in `docker inspect`; the installer reads `DAYZ_STEAM_PASS`, `DAYZ_ADMIN_PASS` and `DAYZ_RCON_PASS`

### Changed
- `run.sh` and the ban expiry daemon are part of the server image (Debian 12) instead of being mounted from the checkout
- Workshop cache and rules are kept in the volume (`.manager/`)

### Fixed
- Audit fixes, see `docs/AUDIT.md`: the config editor no longer writes broken `serverDZ.cfg`/`BEServer_x64.cfg`; the server image builds for root and existing IDs; the healthcheck sees a stopped server; wipe targets the active map; a failed mod sync keeps SYNC NEEDED; import keeps the target server's identity; ban and session files are written atomically and locked; shutdown waits as long as the warning says
- Ban expiry daemon failed with `ModuleNotFoundError: rowfmt` (the file was never copied into the container)
- Mod names were looked up again on every start

## 1.0.0

### Added
- Server Control menu (shutdown, lock, unlock, monitor)
- Ban expiry daemon runs inside the container
- Hidden password input in all prompts
- Read-only view mode for the file browser
- Unit tests for the Python modules (131 tests)

### Changed
- Steam credentials are read from `data/config/.steam.env` instead of `.env` and the compose environment
- Passwords no longer appear on command lines or in the container environment
- All menus split into small refresh/draw/handler functions; screens look the same
- Far fewer processes per key press in the player, ban, loot, config and file screens
- CE merges for presets and event groups go to the mission root instead of `db/`
- Removed the host-side ban expiry scripts, debug scripts and ~950 lines of dead code

### Fixed
- Unban could wipe the whole `bans.txt`
- Ban durations were not validated and failures were reported as success
- Multipart RCON replies were cut off; lobby players were missing from the player list
- Mod Manager: Remove/Info buttons, unreachable Back button, FixMods running sync, crash with a pending sync
- Workshop rules never loaded, so conflicts and frameworks were not marked
- Server Settings showed "(not set)" after opening Admin Tools
- Installer ignored the entered admin password
- Command execution through crafted player names, file names and workshop ids
- Menus looped forever when input ended
