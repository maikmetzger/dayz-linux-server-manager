# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

DayZ Docker Hub - a manager for DayZ servers in Docker (Linux, Windows with Docker Desktop).

The host only needs Docker. Manager: Bun + OpenTUI + SolidJS in a container (`docker/manager`) that controls the server containers (`docker/server`) through the Docker socket. Server: Bash in a container. Parsing: stdlib Python modules. All instances live in one Docker volume. The classic Bash TUI is being retired (`docs/PORTING.md`, phase 4). Audit findings and their fixes: `docs/AUDIT.md`.

## Commands

```bash
# Start the manager (builds images from the checkout, offers migration, runs the UI in its container)
./dayz-manager                 # ./server-manager.sh on the host does the same
./dayz-manager classic         # old Bash TUI
./dayz-manager help            # update, install, migrate, export, import, ufw, build, shell

# Releases (no checkout): install.sh / install.ps1 copy the launcher out of the published manager image
docker/image-hash.sh server|manager   # source hash label, as the GitHub Action sets it

# Old host mode (instances not migrated yet)
DAYZ_HOST_MODE=1 bash server-manager.sh

# Installation wizard (installs Docker on the host, then runs inside the manager)
./install-dayz-docker.sh
./install-dayz-docker.sh --rebuild-image NAME [--recreate]   # no questions (new UI)

# Run tests
python3 -m pytest tests/
python3 tests/test_merge_tracking.py
(cd tui && bun install && bun run test && bunx tsc --noEmit)

# Syntax validation
bash -n lib/*.sh
python3 -m py_compile lib/*.py
```

## Architecture

### Entry Points
- `dayz-manager` - Host launcher: builds images (checkout) or pulls them (release, `release.env` next to it), creates the volume, migration, export/import, `update`, runs the manager container; exit code 75 of the UI = update the launcher and start again
- `dayz-manager.ps1` - Same for Docker Desktop on Windows (PowerShell 5.1 compatible: no `??`, no ternary); starts the manager as root with `DAYZ_RUN_AS`, bridge mode default, `firewall NAME`
- `install.sh` / `install.ps1` - Self-contained installers (Docker check, pull, launcher out of the image); tested in `tests/test_install_sh.py`, `tests/test_windows_scripts.py` (pwsh with a fake docker)
- `.github/workflows/images.yml` - Tests, then builds and pushes both images to ghcr.io with the `dayz.src-hash` label
- `docker/manager/entrypoint.sh` - Commands inside the manager container (app, classic, images, install, migrate, export, import, ports, shell); drops to `DAYZ_RUN_AS` first when started as root
- `server-manager.sh` - Main TUI menu (instance selector, mod manager, config editor); on the host it forwards to `dayz-manager`. `--action KEY --instance NAME` opens one screen (keys: `run_main_action`)
- `tui/src/main.tsx` - New UI (Bun + OpenTUI + SolidJS), see "New UI" below
- `run.sh` - Server container script (mod sync, server startup), baked into the server image
- `rcon.sh` - BattlEye RCON wrapper
- `install-dayz-docker.sh` - Setup wizard: Docker on the host, instance creation inside the manager

### Library Structure (lib/)
Libraries are sourced at startup via a loop. Each has double-source guards.

**Core Infrastructure:**
- `colors.sh` - ANSI color codes, cursor control
- `tui.sh` - Terminal UI primitives
- `menu.sh` - Menu rendering (arrow keys, selection)
- `dialogs.sh` - User prompts/confirmations
- `utils.sh` - Logging, file helpers

**Feature Modules:**
- `mods.sh` + `mod_config.sh` + `workshop.sh` - Mod management, Steam API, load order
- `mod_status.py` - Date/update columns of the Mod Manager (one process for all mods)
- `ce_scanner.py` - Scans enabled mods for CE files, link/merge/ignore state, post-sync candidates
- `workshop_search.py` - Steam Workshop HTML scraping
- `players.sh` + `admin_config.sh` - Player list, ban system, admin IDs
- `be_rcon.py` - BattlEye UDP RCON protocol (CRC32 packets)
- `types.sh` + `xml_parser.py` - Central Economy loot editor
- `config.sh` + `config_parser.py` - Server config editor (CFG/JSON/XML)
- `rowfmt.py` - Row output for bash readers (0x1F separated: bash `read` collapses empty tab fields)
- `instance.sh` + `docker.sh` - Instance discovery, Docker commands
- `stack.sh` - Volume, image names and builds (source hash label), pull of the published server image when the hash matches (owner 1000:1000), `exec_as_owner` (Docker Desktop), `servers_root`, `manager_data_dir`
- `instance_files.sh` - Compose file and marker of an instance (volume subpaths, never relative bind mounts)
- `migrate.sh` - Old `~/servers` folders into the volume (runs as root in the manager)
- `transfer.sh` - Export/import of instance files (runs as root in the manager)

### New UI (tui/)
Port of the Bash TUI, phase 2 of `docs/PORTING.md`. Pinned versions in `tui/package.json` (OpenTUI is pre 1.0).
- `src/domain/` - No UI: `process.ts` (async spawn, `ProcessRunner` for fakes), `docker.ts`, `stats.ts` (`docker stats` lines, uptime), `files.ts` (file browser), `instances.ts`, `mods.ts`, `python.ts` (lib/*.py bridge), `rcon.ts` (`lib/be_rcon.py` via `docker exec`, passwords only as env), `players.ts` (sessions, bans, kick/ban/unban), `admins.ts` (admin tool IDs, passwords, atomic writes), `settings.ts` + `settingsFields.ts` (settings editor; field tables parity tested against `lib/config.sh`), `loot.ts` (economy files, types.xml through `lib/xml_parser.py`), `workshop.ts` (Steam search, details, dependency chain via `lib/workshop_search.py`), `ce.ts` (link/merge CE files of mods, ignore list, backups), `install.ts` (new instance form checks, installer CLI with passwords in env, rebuild, delete; `DAYZ_NETWORK_DEFAULT=bridge` makes bridge the form default), `update.ts` (Update manager: pull, `RESTART_EXIT_CODE`), `wipe.ts`, `legacy.ts` (hands the terminal to `server-manager.sh --action`)
- Mod Manager domain: `modlist.ts` (mods.txt edits) and `deps.ts` (dependency rules) are parity tested against `lib/mods.sh` (`test/*-parity.test.ts`, `test/deps.test.ts`); keep both sides in step. `modservice.ts` combines them with files, lib/*.py, Steam and `docker exec`
- `src/state/store.ts` - Solid signals; `docker events` keep the status live
- `src/ui/` - Own components over OpenTUI (`Panel`, `Badge`, `Edge`, `Menu`, `Table`, `Dialog`, `Confirm`, `Prompt`, `Header`, `KeyBar`, `Logo`, `StatCard`, `BigText`, `Sparkline`, `Tabs`, `LogView`, `Choice`); `keys.tsx` routes keys to the top layer only, a handler returns `PASS` to hand a key to the layer below (tabs inside a screen; `usePressKey` lets a click on a key chip act like the key), `size.ts` shares one terminal size signal (do not call `useTerminalDimensions` per component), `overlay.tsx` gives screens `alert()`/`confirm()` (optional default Yes)/`prompt()` (`secret` shows dots)/`choose()` and `toast()` for success feedback
- Look (own DayZ style, not a copy of another app): neutral near black surfaces, light grey labels, red accent. `Panel` is a filled box with a title strip (red `■`, title in capitals, hint on the right); `Header` is a HUD strip with a red DAYZ badge; `KeyBar` shows keys as chips; selection is a red tinted row with the `›` marker; dialogs float on a dimmed backdrop with a strip in their kind color; toasts sit bottom right. `Edge` adds half row blocks (`▄`/`▀`) above and below surfaces when the terminal has at least 32 rows. The mouse works everywhere: menus select on hover and run on click, table rows select on click, buttons and key chips click, a click beside a dialog dismisses it. Colors only from `ui/theme.ts`. Use block glyphs (`█▀▄■`) next to fills, never line glyphs (`│─╮`): a line sits mid cell and a fill shows half a cell past it
- `src/screens/` - `InstanceSelect` (n new instance via `NewInstance`, b rebuild image, x delete, u update manager in release mode), `MainMenu` (with `ServerCards`: live CPU/memory from `docker stats` while running, uptime, mods), `ModManager`, `Logs` (tabs: `LogPane` for `docker logs`, `FileBrowser` for the profile folder; `FileBrowser` is generic), `ServerControl`, `Wipe`, `RconConsole`, `AdminTools` (tabs `PlayersPane`, `BansPane`, `PasswordsPane`), `Settings` (Server and RCON settings), `ModConfigs` (FileBrowser on the profile), `Loot` + `TypesEditor` (windowed table: only visible rows are rendered), `Workshop` + `ModDetails` (also used by the Mod Manager), `CeLink` (new CE files after a sync), `ModularLoot` (CE files of all mods, from Loot); `AppDeps` carries `runner`, `docker`, `python`, `paths`, `rcon(inst)`, `steamName(id)`, `release` (image or null), `quit(code)` and `openTerminal(cmd)` (nano, shells); every main menu entry is native; the only Bash screen still opened is the classic installer (`LegacyAction` `install`, key i on the instance list, for containers without an instance folder). A view that replaces a list (details, editor) uses a keyed `<Show>`: a non keyed fallback that reads `signal()!` crashes while it closes
- Span colors: `<span style={{ fg }}>` (a plain `fg` prop is ignored in 0.9.17)
- Never block: no `spawnSync`, long actions stream their output

### Layer Dependencies
```
UI (tui, menu, dialogs) → Domain (mods, players, types) → State + Integration
Integration (workshop, docker, steamcmd) never calls UI
```

### Data Locations
- `data/workshop_rules.json` - Shipped core mod list, framework priorities, incompatibilities (seed)
- `$(manager_data_dir)/workshop_rules.json`, `workshop_cache_v3.json` - Working copies: `/servers/.manager/` in the volume, `data/` in host mode
- `<instance>/data/state/players/bans.json` - Active bans with expiry timestamps
- `<instance>/data/state/ce_merge_tracking/*.json` - Merge history for CE files

### Instance Directory
Volume `dayz-servers`, mounted at `/servers` in the manager. Each `data/<dir>` is mounted
into the server at `/dayz/<dir>` as a volume subpath (`lib/instance_files.sh`).
```
/servers/server1/
├── .dayz-instance        # marker (LAYOUT=volume)
├── .env                  # PUID/PGID, ports, flags (no secrets)
├── docker-compose.yml    # generated, never relative bind mounts
└── data/
    ├── config/           # serverDZ.cfg, mods.txt, .steam.env
    ├── profile/          # Server profiles
    ├── serverfiles/      # Game files, mpmissions/, steamapps/workshop/
    ├── state/            # Runtime state (bans, tracking)
    └── backups/
```

## Code Conventions

### SOLID for Bash/Python
- **Single responsibility:** One function = one job. Don't mix UI + parsing + file writes.
- **Open/closed:** Extend by adding handlers, not rewriting existing logic.
- **Interface segregation:** Pass only what a function needs (avoid 17-arg functions).
- **Dependency inversion:** Wrap external commands (steamcmd, curl, docker) for testability.

### Naming
- `snake_case` everywhere
- `is_*` for booleans (`is_dirty`, `is_installed`)
- Prefix by domain: `ui_*`, `state_*`, `mod_*`, `ws_*`

### Functions
- Bash: aim < 60 lines
- Python: aim < 80 lines
- No magic numbers without comments
- No duplicated 3+ line blocks - extract a function

### Error Handling
- Guard filesystem ops with `-d`, `-f`
- With `set -e`, avoid `((x++))` and careful with `grep`/`head` pipelines
- Handle empty/partial data with defaults
- Never silently swallow errors - log them
- Debug mode: `DEBUG=1 ./tool.sh` with `log_debug`, `log_info`, `log_warn`, `log_error`

### Bash TUI structure
- A menu function is a short loop: rebuild data when needed, draw, read one key, dispatch to `_<menu>_key_*` / `_<menu>_*` helpers
- Helpers work on the menu's locals through bash dynamic scoping; document the names they use at the top of the helper group
- `read -rsn1 key || return 0` so a closed stdin leaves the menu instead of looping
- Anything that needs parsing (JSON, XML, Steam API answers) goes into a `lib/*.py` module called with argv/stdin, never into interpolated `python3 -c` or unquoted heredocs

### TUI Guidelines
- ASCII-first; unicode optional
- Every action gives feedback (success message or visible state change)
- Dirty/sync state must be obvious (`[SYNC NEEDED]` in header)
- Keybinds discoverable via help screen/footer

## Testing

- Fixtures in `tests/fixtures/`
- Write regression test for every bug fix
- Make code mockable: wrap steamcmd, curl, docker
- Python CLI tools should be runnable standalone with `--test-*` flags
- `tui/test/`: `bun run test`, fakes in `test/fakes.ts` (wait with `waitFrame`/`settledFrame`, never with fixed ticks before an assertion), screen snapshots via `testRender` (update with `bun test --update-snapshots`)
