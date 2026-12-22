# Porting Plan: OpenTUI Manager in Docker

Status: **done** with 2.0.0. The new UI is the only one; the Bash TUI (`server-manager.sh`, `rcon.sh` and
their libraries) was removed. This document is kept as the record of the plan; files it names may be gone.

## 1. Goal

Replace the Bash TUI with a component based, reactive TUI built on
[OpenTUI](https://github.com/anomalyco/opentui) + SolidJS, running in its own
Docker container ("manager") that controls the DayZ server containers.

Why:

- **Real components.** Dialogs, menus, tables and forms are written once and reused.
  Layout (flexbox), width, wrapping and borders are computed by the library instead of
  counting characters by hand.
- **No blocking redraw loop.** Today every screen is "clear screen, draw everything,
  block on `read -rsn1`, repeat". Nothing updates without a key press (the clock in the
  Mod Manager stands still, a crashed server keeps showing `RUNNING`), every key press
  redraws the whole screen, and long actions freeze the menu. OpenTUI keeps state in
  signals and only redraws the cells that changed, while keyboard input, timers and
  child processes run at the same time.
- **One install command, more platforms.** The host only needs Docker. Everything else
  (Bun, OpenTUI, Python, Docker CLI) lives in the manager image. Updates are `docker pull`.

## 2. Decisions

| Topic | Decision |
|---|---|
| UI stack | Bun + OpenTUI + SolidJS (TypeScript) |
| Where the UI runs | In a manager container, started with `docker run -it --rm` (on demand) |
| How it controls servers | Through the mounted Docker socket. Servers are **sibling** containers, not Docker in Docker. Servers keep running when the manager exits. |
| Server data | One Docker volume (`dayz`). Each instance mounts its part with Compose `volume.subpath`. Same on Linux, Windows and macOS. |
| Existing Linux installs | Migrated once, automatically, with a backup of the old folder |
| Parsing (JSON, XML, CFG, Steam) | Stays in the stdlib Python modules in `lib/*.py`, called from TypeScript via argv/stdin |
| Inside the server container | Stays Bash (`run.sh`, `ban_expiry_daemon.sh`), baked into the server image |
| Windows network mode | Bridge mode with published ports as default, not `network_mode: host` |

### Rule change for `CLAUDE.md`

Replace "Pure bash + stdlib Python (no external dependencies)" with:

> The host only needs Docker. Manager: Bun + OpenTUI + SolidJS in a container.
> Server: Bash in a container. Parsing: stdlib Python modules.

This is done in phase 4, when the Bash TUI is removed.

## 3. Target architecture

```
                      Docker on the host
 ┌──────────────────────────────────────────────────────────┐
 │                                                          │
 │  dayz-manager (Bun + OpenTUI + Python + docker CLI)      │
 │       │                                                  │
 │       │ /var/run/docker.sock                             │
 │       ▼                                                  │
 │  dayz-<name1>          dayz-<name2>          ...         │
 │  (DayZServer, run.sh,  (DayZServer, run.sh,              │
 │   ban expiry daemon)    ban expiry daemon)               │
 │                                                          │
 │  volume "dayz":  <name1>/data/{config,profile,...}       │
 │                  <name2>/data/{config,profile,...}       │
 └──────────────────────────────────────────────────────────┘
```

Manager start (what the `dayz-manager` launcher runs, Linux):

```bash
docker run -it --rm --name dayz-manager \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v dayz:/servers \
  --user "$(id -u):$(id -g)" --group-add "$(stat -c %g /var/run/docker.sock)" \
  ghcr.io/maikmetzger/dayz-manager:latest
```

Instance compose file (server side), one mount per data folder:

```yaml
volumes:
  - type: volume
    source: dayz
    target: /dayz/config
    volume:
      subpath: <name>/data/config
```

Later option (not in this plan): run the manager permanently
(`restart: unless-stopped`) and attach the UI with `docker exec -it`. That enables
background jobs such as scheduled restarts, mod update checks and notifications.
Same image, so the switch is cheap.

## 4. Verified so far

A throwaway spike (OpenTUI 0.9.17, SolidJS, Bun 1.4.5, Python 3.12, docker CLI with
Compose plugin, Docker Engine 29.9, Compose 5.7) was run on Linux. Results:

| Check | Result |
|---|---|
| OpenTUI renders inside a container with `-it` (colors, borders, arrow keys) | OK |
| Manager starts a sibling server via `docker compose up` over the socket | OK |
| Server keeps running after the manager exits, terminal is restored | OK |
| Manager runs as UID 1000 (not root), new files are owned by UID 1000 | OK |
| Compose `volume.subpath` | OK |
| Migration with `cp -a` from a host folder into the volume keeps owner, mode (`600`) and relative symlinks | OK |
| Terminal resize reflows the layout | OK |
| Python available for `lib/*.py` | OK |

### Findings that shape the plan

1. **Silent data loss trap.** Today's compose files use relative bind mounts
   (`./data/config:/dayz/config`). Run from inside the manager container, Compose
   resolves them to paths that only exist in the manager, the daemon creates **empty,
   root owned folders on the host**, and the server starts **with an empty config and no
   error**. The compose files must move to volume + `subpath` before (or together with)
   the manager moving into a container.
2. **RCON does not need host networking in the manager.** `rcon_lib.sh` already runs
   the client via `docker exec` inside the server container and talks to `127.0.0.1` there.
3. **Mod symlinks are safe to migrate.** `run.sh` creates `@<id>` links that point to
   container paths (`/dayz/...`). Host side code reads
   `steamapps/workshop/content/221100` directly and never follows those links.
4. **Server image changes.** `run.sh` and `lib/` are bind mounted from the host today
   (`./run.sh:/dayz/run.sh:ro`, `./lib:/dayz/lib:ro`). They move into the server image.
   `build: context: .` per instance still works from inside the manager, but a prebuilt
   image on `ghcr.io` is preferred.
5. **Emoji width differs per terminal.** Emoji with variation selector 16 (`⚒️ ▶️ ⏹️ 🖥️ ⬆️`)
   are drawn one or two cells wide depending on the terminal, which shifts right borders.
   This affects the Bash TUI as well. Follow "ASCII first" and avoid those emoji in layout
   critical places.
6. **Manager image size is about 530 MB** (Bun alone is about 107 MB). Acceptable next to
   multi GB server images, can be reduced later with `bun build --compile` and a slimmer base.
7. **Use async process calls everywhere.** The spike used `Bun.spawnSync`, which blocks the
   UI just like Bash. The real app uses `Bun.spawn` and streams (`docker events`, log tails).

### From documentation only (not tested here)

| Topic | Finding |
|---|---|
| Windows: WSL distro needed? | No. Docker Desktop sets up its own WSL 2 backend. The WSL 2 feature itself is required. |
| Windows: mount `/var/run/docker.sock` | Works. Blocked only by Enhanced Container Isolation (enterprise setting) unless allow listed. |
| Compose `volume.subpath` | Docker Engine 26.0 / Compose 2.26.0 (2024) and newer, included in current Docker Desktop |
| Bind mounts from `C:\` | Officially much slower than the Linux filesystem. Volumes avoid this. |
| `--network host` on Docker Desktop | GA since 4.34, opt in setting. LAN reachability for UDP game ports is **not documented**, so use published ports on Windows. |
| Windows Home | Removed from the official requirements list in 2025, a note says Linux containers still work. |
| Windows Firewall | Unclear whether published UDP ports are opened automatically. Plan an inbound UDP rule. |
| DayZ server on ARM / Apple Silicon | Linux server is x86_64 only. Emulation under Rosetta is unverified and likely too slow. |
| OpenTUI runtime | Bun >= 1.3.14, or Node >= 26.4 with `--experimental-ffi`. `bun build --compile` documented. musl/Alpine supported. |

Platform support target:

| System | Manager UI | DayZ server |
|---|---|---|
| Linux x86_64 | yes | yes (main target) |
| Windows + Docker Desktop | yes | yes, bridge mode |
| macOS Intel | yes | possible, not a focus |
| macOS Apple Silicon / Linux ARM | yes | no (x86_64 only server) |

## 5. Inventory: what happens to each part

| Part | Size | Fate |
|---|---|---|
| Python modules `lib/*.py` + tests in `tests/` | ~3,750 lines | **Keep.** Called from TypeScript. Add JSON output where the TS side needs it. |
| In server container: `run.sh`, `lib/ban_expiry_daemon.sh`, `lib/be_rcon.py` | ~850 lines | **Keep as Bash/Python**, move into the server image |
| Logic without UI: `docker.sh`, `instance.sh`, `mods.sh`, `rcon_lib.sh`, `json_helpers.sh`, `constants.sh` | ~1,450 lines | **Port to TypeScript** domain modules |
| UI primitives: `tui.sh`, `menu.sh`, `dialogs.sh`, `colors.sh` | ~780 lines | **Replace** with a component library |
| Screens mixing UI and logic: `mod_config.sh`, `workshop.sh`, `players.sh`, `config.sh`, `admin_config.sh`, `types.sh`, `file_browser.sh`, `server_control.sh`, `server-manager.sh` | ~6,500 lines | **Split:** logic into TS modules, UI into components and screens |
| Installer `install-dayz-docker.sh` | ~1,000 lines | **Split:** a small `install.sh` (install Docker, pull images, create launcher) stays Bash. Instance creation becomes a wizard screen in the app. |

Component mapping:

| Today (Bash) | Component |
|---|---|
| `run_menu` | `<Menu items onSelect />` |
| Mod Manager table built with `printf` | `<ModTable mods onToggle onMove />` (OpenTUI `TextTable` via `extend()`) |
| `show_message`, confirm prompts | `<Dialog>`, `<Confirm>` with automatic wrapping |
| Header with `[SYNC NEEDED]` | `<Header instance status needsSync />` |
| Footer key hints | `<KeyBar keys />` fed by the active screen |
| Config editor fields | `input`, `select`, categories as `tab_select` |
| Review before save | `diff` (old vs new `serverDZ.cfg`) |
| Logs, RCON console | `scrollbox` with streaming output, optionally `EmbeddedTerminal` |

Own components wrap OpenTUI so that API changes before OpenTUI 1.0 only touch this layer.

## 6. Phases

### Phase 1: Foundation (no new UI yet): done

Important: once data lives in volumes, the Bash TUI on the host can no longer read it
(volumes are under `/var/lib/docker/volumes`, root only). So the **existing Bash TUI moves
unchanged into the manager container first**. The image already has Bash, Python and the
docker CLI.

- [x] Server image contains `run.sh` and `lib/` (`docker/server/Dockerfile`, no more host bind mounts for code)
- [x] Compose template uses volume `dayz-servers` + `subpath` for `serverfiles`, `config`, `profile`, `state`, `backups` (`lib/instance_files.sh`)
- [x] Manager image (`docker/manager/Dockerfile`): Python 3, docker CLI with compose and buildx, curl, nano, Bash TUI. Bun follows in phase 2.
- [x] Launcher script `dayz-manager` (Linux): builds images when their source hash changed, creates the volume, runs the manager
- [x] Instances are found in `/servers` inside the manager (`servers_root` in `lib/stack.sh`)
- [x] Migration (`lib/migrate.sh`): detect old instances in `~/servers`, stop them, copy into the volume
      (`cp -a`), compare file count and size, write the volume compose file and marker, offer to start
      what was running
- [x] Export/import commands as escape hatch for direct file access (SFTP users)
- [x] Regression test for the empty config trap (`tests/test_compose_template.py`)

Changes against the original plan:

- The old folder is **not renamed**. Its marker becomes `.dayz-instance.migrated` and a
  `MIGRATED.txt` explains what happened. The data stays untouched as backup and the old host
  TUI no longer lists it.
- The images live in `docker/server` and `docker/manager` instead of `tui/`; `tui/` is for the
  OpenTUI app in phase 2.
- The server image is built locally with the owner's UID/GID as build arguments, like before.
  A shared image on `ghcr.io` (phase 4) needs the UID handled at run time instead.
- `install-dayz-docker.sh` on the host only installs Docker and hands over to
  `dayz-manager install`. UFW rules are opened on the host with `dayz-manager ufw NAME`.
- Workshop cache and rules moved to `/servers/.manager/` so they survive the `--rm` container.

Found and fixed on the way: the ban expiry daemon in the server container failed with
`ModuleNotFoundError: rowfmt`, because only four of the five helper files were copied
(`tests/test_server_image_files.py`).

Verified end to end in a Linux sandbox (Docker 29.9, Compose 5.7) as a non root user with
UID 30033: old instance running on the host, `./server-manager.sh` forwards to the launcher,
migration with restart, Mod Manager and config editor on the volume (edit visible in the
server), new instance through `./install-dayz-docker.sh` CLI (bridge ports published),
export/import (import refused while running), delete from the installer menu.
Not verified here: the real DayZ server image (steamcmd and Debian mirrors are not reachable
from the sandbox, a stand in image was used) and the `apt-get` line of the manager image.
The sandbox also refuses `nofile` 100000 (same value as before), so the test used a lower
limit through a compose override.

Done when: existing instances run as before, managed by the Bash TUI inside the manager container.

### Phase 2: New app foundation: done

- [x] `tui/` project: Bun + OpenTUI 0.9.17 + SolidJS 1.9.20 (pinned), `tsconfig.json`, `bunfig.toml`
- [x] Component library in `tui/src/ui`: `Menu`, `Dialog`, `Confirm`, `Header`, `KeyBar`, `Table`, plus
      key routing (`keys.tsx`: only the top layer gets a key) and `alert()`/`confirm()` (`overlay.tsx`)
- [x] Domain modules in TS (`tui/src/domain`): docker (async, `docker events` for live status), instances, mods
- [x] Bridge to Python modules (`python.ts`: argv/stdin, JSON); used for the server name through `config_parser.py`
- [x] Screens: instance selector, main menu, start/stop/restart with live status and streamed output
- [x] Tests with `bun test` and `testRender` snapshots (`tui/test`), plus `tests/test_tui_actions.py`
      that keeps the action keys of both UIs in step
- [x] The renderer hands the terminal to the Bash TUI and takes it back: `renderer.suspend()`,
      `server-manager.sh --action KEY --instance NAME`, `renderer.resume()`. Verified in the manager
      container: classic config editor opened from the new UI, value saved, new UI shown again with
      the new value and working keys.

Start it with `./dayz-manager preview`. The Bash TUI stays the default until phase 3 is done.

Verified end to end in the sandbox (manager image with Bun, stand in server image): list,
start with streamed compose output, status changes made outside the app (`docker stop`,
`docker start`) appear without a key press, restart keeps the screen usable while compose waits,
classic screen round trip, quit leaves the servers running.

Learned on the way:

- `<span fg=...>` is ignored in 0.9.17, colors on spans need `style={{ fg }}`.
- Every `useKeyboard` handler sees every key. Without own routing, Enter that closes a dialog
  also triggers the menu below. Hence `keys.tsx`.
- Non keyed `<Match>` with an accessor throws "Stale read" when a handler closes it; use `keyed`.
- A `docker events` stream must report the end of the process, not of the pipe.
- Found a phase 1 bug: the image source hash included `.git`, so every commit rebuilt the manager image.

### Phase 3: Port screens (ordered by value)

1. [x] Mod Manager (toggle, move, add, remove, sync, info, fix mods). Logic in
   `tui/src/domain/modlist.ts` (text edits, parity tested against `lib/mods.sh`), `deps.ts`
   (dependency rules, parity tested), `modfiles.ts`, `steam.ts` and `modservice.ts`; UI in
   `screens/ModManager.tsx`. Mod details are `screens/ModDetails.tsx`; new CE files after a sync
   open the `screens/CeLink.tsx` checklist, removing a mod unlinks/unmerges its CE files per file
   (`domain/ce.ts` over `lib/xml_parser.py` and `lib/merge_tracking.py`).
2. [x] Logs (streaming, scrollable): `screens/Logs.tsx` with tabs for `docker logs -f` and the
   profile folder; `screens/FileBrowser.tsx` (port of `lib/file_browser.sh`, logic in
   `domain/files.ts`) is reused by later screens, `screens/LogPane.tsx` follows a log with a filter
3. [x] RCON console + player list (auto refresh): `screens/RconConsole.tsx` (commands, history) and
   `screens/ServerControl.tsx` (shutdown with warning, lock, unlock, monitor) over `domain/rcon.ts`, which
   runs `lib/be_rcon.py` in the server container with the passwords in the environment. Player list:
   `screens/PlayersPane.tsx` in `screens/AdminTools.tsx` (refreshes every 15 s), logic in `domain/players.ts`
4. [x] Workshop browser: `screens/Workshop.tsx` over `domain/workshop.ts` (`lib/workshop_search.py`):
   search by title or author, sort, pages, STATE from mods.txt and `workshop_rules.json`; Enter adds the
   mod with the dependency chain, frameworks on top when wanted (`ModService.addMany`). `screens/ModDetails.tsx`
   (metadata, paged description) replaces the classic mod-info screen, also in the Mod Manager
5. [x] Server settings and RCON settings: `screens/Settings.tsx` over `domain/settings.ts`
   (field tables in `domain/settingsFields.ts`, kept in step with `lib/config.sh` by
   `test/settings-parity.test.ts`). Each value is checked against its rule and written on its own
   (as the Bash editor), so there is no batch to diff; the first write keeps `<file>.bak`. The files
   are edited in the volume, the server does not have to run.
6. [x] Loot economy, mod configs, admin tools, wipe. Done: wipe (`screens/Wipe.tsx`, `domain/wipe.ts`),
   admin tools (`screens/AdminTools.tsx`: players, ban list, passwords; `domain/players.ts`, `domain/admins.ts`),
   mod configs (`screens/ModConfigs.tsx`: the generic `FileBrowser` on the profile, mod folders only at the
   top, Enter edits in nano with a backup first), loot economy (`screens/Loot.tsx` lists the mission's
   economy files, `screens/TypesEditor.tsx` edits types.xml over `domain/loot.ts` and `lib/xml_parser.py`:
   filters, vanilla values from `<file>.vanilla`, values checked before they are written, only the visible
   rows are drawn). `screens/ModularLoot.tsx` is the Modular Loot dashboard: every CE file of the
   enabled mods with its state; link/unlink, merge/unmerge, ignore, edit, browse the mod folder,
   delete the linked copy, roll it back. Unlike the Bash screen it saves a backup before each edit,
   so the rollback list is no longer always empty
7. [x] Instance install wizard: on the instance list, n opens `screens/NewInstance.tsx` (one form
   instead of the installer's question chain, checked while it is filled in: free name, ports that
   do not overlap other instances, Steam login, passwords that fit the server configs; admin and RCON
   passwords start random and are shown once after the install). The files are still written by
   `install-dayz-docker.sh` in CLI mode (`domain/install.ts`), passwords as `DAYZ_*_PASS` env, output
   streamed. b rebuilds the server image (`--rebuild-image NAME [--recreate]`, new installer flags
   that do not ask), x deletes an instance after its name is typed (only marked folders inside the
   servers root). i still opens the classic installer for containers without an instance folder

Each screen: logic in a TS module (no UI), UI as components, snapshot test,
regression tests ported where they exist.

### Phase 4: Delivery

- [x] GitHub Action builds server and manager images and pushes them to `ghcr.io`
      (`.github/workflows/images.yml`: tests first, `:latest` and `:sha-*` on main, `:<version>` on `v*` tags)
- [x] `install.sh` (Linux): install Docker if missing, pull images, create `dayz-manager` launcher
- [x] `install.ps1` (Windows): check Docker Desktop, create volume, pull images, create launcher,
      default to bridge mode, hint or rule for Windows Firewall UDP ports
- [x] "Update manager" action (`docker pull` + restart)
- [x] Remove the Bash TUI, update `CLAUDE.md` rules and `README.md` requirements. Behavior the UI took
      over from it is pinned in tests (`tui/test/fixtures/modlist.json` was recorded from the Bash functions).
      A real end to end run on Docker with Steam is still to be done

Changes against the plan:

- **The server image UID is not moved to run time.** The published server image is built for
  1000:1000, the most common first user. Every image carries a `dayz.src-hash` label (sources plus
  owner, `docker/image-hash.sh`); `ensure_server_image` pulls the published one only when its label
  matches what the checkout would build for the same owner, and builds locally otherwise. Nothing
  changes for other UIDs, and no entrypoint has to `chown` the game files.
- **Two launcher modes.** A git checkout builds both images like before. `install.sh` installs a
  release: the launcher and `lib/` are copied out of the manager image, `release.env` names the image,
  and the server image is prepared inside the manager (`entrypoint.sh images`), because a release has
  no build context on the host.
- **Docker Desktop runs the manager as root first.** The socket there belongs to root and the host
  cannot see its group, so `dayz-manager.ps1` starts the container as root with
  `DAYZ_RUN_AS=1000:1000`; the entrypoint drops to that owner with the socket's group, or through a
  root owned `socat` relay when the group cannot write (`exec_as_owner` in `lib/stack.sh`).
- **Restart after an update** goes through the launcher: the UI pulls the new manager image and exits
  with code 75; the launcher replaces its own files from the new image and starts again, which also
  prepares the server image from the new sources.
- **The volume keeps the name `dayz-servers`** (not `dayz`): existing installs already use it.

## 7. Risks and open questions

- **OpenTUI is pre 1.0** (0.9.x, frequent releases). Pin versions, keep own component layer.
- **`TextTable` and `EmbeddedTerminal`** are not Solid intrinsics, they need `extend()`. Not tried yet.
- **Handing the terminal back to Bash** works (phase 2). Screens that take over the terminal for a
  long time (RCON console, logs) still run in Bash until they are ported.
- **Windows Firewall and LAN reachability** need a real Windows test. `install.ps1` and
  `dayz-manager.ps1` are tested with PowerShell 7 on Linux against a fake docker only.
- **Docker socket access equals root on the host.** Not new (today the script uses `sudo docker`), but document it.
- **File access for users who edit configs via SFTP** changes; covered by in app editors plus export/import.
- **Image size** (~530 MB manager) may need tuning.
