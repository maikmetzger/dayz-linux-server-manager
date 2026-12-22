# Changelog

## Unreleased

### Added
- README rewritten as a guide: tour of every screen with screenshots, install for Linux and Windows, ports, files, commands, architecture and tech stack, FAQ
- `install.sh` (Linux): installs Docker when missing (Ubuntu, Debian), pulls the manager image and puts a `dayz-manager` command into PATH; works with `curl ... | bash`
- `install.ps1` and `dayz-manager.ps1` (Windows, Docker Desktop): same install, bridge networking as default for new servers, `dayz-manager firewall NAME` opens the UDP ports in Windows Firewall
- GitHub Action builds and tests the server and manager images and publishes them on `ghcr.io`
- `dayz-manager update` and "Update manager" (key u on the instance list): pull the new manager image, update the launcher, restart
- The published server image is pulled instead of built when it matches the sources and the owner (1000:1000); other owners still build their own
- `./dayz-manager`: the manager runs in its own Docker container; the host only needs Docker
- All instances live in one Docker volume (`dayz-servers`), each data folder mounted as a volume subpath
- Server image with `run.sh` and the ban expiry daemon built in (`docker/server/Dockerfile`)
- Migration of old `~/servers` instances into the volume, with copy check and the old folder kept as backup
- `export` / `import` commands for direct file access, `ufw` command to open an instance's ports
- `./dayz-manager preview`: first part of the new UI (OpenTUI + SolidJS in `tui/`): instance list and start/stop/restart with live status from Docker events; screens not ported yet open the classic TUI
- `server-manager.sh --action KEY --instance NAME` opens a single screen of the classic TUI
- New UI: native Mod Manager (load order, client/server type, add, remove with dependency check, sync and fix with streamed output, update check, scrolling for long lists)
- `server-manager.sh --action mod-info|ce-link|ce-cleanup --mod ID` for the mod screens the new UI still borrows
- New UI look in an own DayZ style: neutral dark surfaces with a red accent, title strips instead of frames, HUD header with a DAYZ badge, key chips at the bottom, stencil DAYZ logo on the start screen, server info next to the actions, dialogs on a dimmed screen, toasts for success messages
- New UI: dashboard cards in the main menu (live CPU and memory with history graphs, uptime, mods), mouse support (hover, click, key chips, buttons), half row edges that make panels and buttons look like blocks
- New UI: native Logs screen (live container log with filter, server log file browser with follow, edit via nano with backup, new, delete, restore)
- New UI: Enter shell (terminal hand-off to `docker exec -it`) and Update server (streamed into the output panel) run natively
- New UI: native Server control (shutdown with player warning, lock, unlock, performance monitor), Wipe server data (players, vehicles, bases, loot; refused while running) and RCON console (command history, command list)
- New UI: native Admin tools: live player list (refreshes itself, kick, ban with duration and reason, message), ban list with unban, admin IDs of VPPAdminTools / Community Online Tools / ZomBerry / DayZ Expansion with Steam names, DayZ admin and RCON passwords typed hidden
- New UI fixes from a review: local CustomCE files are linked under their own name (a `LOCAL_` copy hid them from the scan and made mod files of the same name look linked), the installer output loses its color codes, the form also checks query ports against other instances' game ports, rebuild names the instance folder
- New UI: instances are created, rebuilt and deleted on the instance list (n, b, x): one form with live checks (free name and ports, Steam login, passwords that fit serverDZ.cfg and BEServer_x64.cfg), random admin and RCON passwords shown once afterwards, the installer's output streamed; delete asks for the instance name. The installer gained `--rebuild-image NAME [--recreate]` for rebuilding without its menu
- New UI: native Modular Loot dashboard (Loot economy > Modular loot): every loot/event file of the enabled mods with its state (linked, merged, ignored, changed), link/unlink, merge/unmerge, ignore, edit, browse the mod folder, delete the linked copy and roll it back. Each edit of a linked copy saves a backup first, so rollback has something to restore (in the Bash screen the list stayed empty). The installer is the last Bash screen the new UI opens
- New UI: native CE file steps in the Mod Manager: after a sync the new loot/event files of mods come as a checklist (link or merge the checked ones, collisions are asked about); removing a mod asks to unlink or unmerge each of its active CE files
- New UI: native Workshop browser: search Steam by title or author, sort, page, see which mods are in the list, frameworks or known conflicts; Enter adds the mod together with the mods it needs (frameworks on top of the load order when wanted). The mod details (metadata and the paged description) are native too, also behind "add" and "info" in the Mod Manager. Every main menu entry now has a native screen
- New UI: native Loot economy: the mission's economy files, a types.xml editor with name/category/usage/tier filters and the vanilla value next to every number (changed ones in yellow); nominal, min, lifetime and restock are checked (whole numbers, min not above nominal) before they are written. Long files stay fast, only the visible rows are drawn
- New UI: native Mod configs: the mod folders of the server profile (no storage, cache or user folders), Enter edits a file in nano after a backup, l shows it
- New UI: native Server settings (serverDZ.cfg by category) and RCON settings (BEServer_x64.cfg): values checked against their range before they are written, passwords masked, a backup on the first change; works while the server is stopped

### Security
- `rcon.sh` showed the RCON password on the docker command line (visible in `ps`); it now travels in the environment only
- The installer's default RCON and admin passwords were guessable (`rcon` plus three digits); they are random now and shown once
- Installer passwords can come from `DAYZ_STEAM_PASS`, `DAYZ_ADMIN_PASS`, `DAYZ_RCON_PASS` instead of options visible in `ps`

### Changed
- `./dayz-manager` opens the new UI; the Bash menu stays reachable as `dayz-manager classic` for now
- `install-dayz-docker.sh` only installs Docker on the host, then creates instances inside the manager container
- "Update run.sh" in the installer became "Rebuild Server Image"; running servers are recreated on the new image
- Workshop cache and rules are kept in the volume (`.manager/`) instead of the checkout

### Fixed
- Tests that needed root (run.sh profile folder) or reached the real docker through sudo now pass on the CI runner
- Server image on Debian 12 (bookworm): Debian 11 no longer builds, its security packages are gone (`libtbb2` becomes `libtbb12`)
- UI tests wait for what the screen shows instead of fixed times, so a slow CI runner no longer fails them (`bun run test` sets a 20 s limit per test)
- Audit fixes, see `docs/AUDIT.md`: config editor no longer writes broken `serverDZ.cfg`/`BEServer_x64.cfg`; server image builds for root and existing IDs; healthcheck sees a stopped server; migrated instances keep their Steam login; wipe targets the active map; a failed mod sync keeps [SYNC NEEDED]; import keeps the target instance's identity; ban and session files are written atomically and locked; shutdown waits as long as the warning says; errors in the new UI no longer break the terminal
- Ban expiry daemon failed with `ModuleNotFoundError: rowfmt` (the file was never copied into the container)
- The manager image was rebuilt after every commit or fetch: the source hash included `.git`
- Mod names were looked up again on every start of the manager container (cache was in the temporary home folder)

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
