<h1 align="center">DayZ Server Manager</h1>

<p align="center">
  Run and manage DayZ servers in Docker from one terminal app.<br>
  Mods, Steam Workshop, loot economy, admin tools, RCON and logs, for as many servers as you like.
</p>

<p align="center">
  <a href="https://github.com/maikmetzger/dayz-linux-server-manager/actions/workflows/images.yml"><img alt="Build" src="https://github.com/maikmetzger/dayz-linux-server-manager/actions/workflows/images.yml/badge.svg"></a>
  <img alt="Linux" src="https://img.shields.io/badge/Linux-Docker-2496ED?logo=docker&logoColor=white">
  <img alt="Windows" src="https://img.shields.io/badge/Windows-Docker%20Desktop-0078D4?logo=windows&logoColor=white">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-e5484d"></a>
</p>

<p align="center">
  <img src="docs/images/dashboard.png" alt="Server dashboard with live CPU, memory, uptime and mods" width="860">
</p>

```bash
curl -fsSL https://raw.githubusercontent.com/maikmetzger/dayz-linux-server-manager/main/install.sh | bash
dayz-manager
```

The host only needs Docker. The manager, the game servers and everything they use (SteamCMD, Python, Bun) live in containers, so nothing else gets installed on your machine and an update is one `docker pull`.

## Contents

- [Highlights](#highlights)
- [Tour](#tour)
  - [Instances](#instances) · [Dashboard](#dashboard) · [Mod Manager](#mod-manager) · [Steam Workshop](#steam-workshop)
  - [Loot economy](#loot-economy) · [Modular loot](#modular-loot) · [Server settings](#server-settings)
  - [Admin tools](#admin-tools) · [RCON console](#rcon-console) · [Logs](#logs) · [Server control and wipes](#server-control-and-wipes)
  - [New servers](#new-servers) · [Updates](#updates)
- [Installation](#installation)
- [Your first server](#your-first-server)
- [Ports and firewall](#ports-and-firewall)
- [Files and backups](#files-and-backups)
- [Commands](#commands)
- [How it works](#how-it-works)
- [Upgrading from the folder layout](#upgrading-from-the-folder-layout)
- [Development](#development)
- [FAQ](#faq)
- [License](#license)

## Highlights

- **One command to install, one key to update.** Linux and Windows (Docker Desktop). Images are built and published by GitHub Actions.
- **Many servers, one place.** Every server is its own container with its own ports, config and mods. Servers keep running when you close the manager.
- **A real terminal app.** Live status from Docker events, live CPU and memory graphs, mouse support, key hints on every screen. Works over SSH.
- **Mods without the pain.** Steam Workshop search, dependency resolution, load order checks, client and server mods, key and casing fixes, update checks.
- **Loot under control.** A table editor for `types.xml`, and modular loot: mod CE files are linked or merged into your mission instead of copied into one giant file.
- **Admin from the terminal.** Players with ping and session time, kick, ban with expiry, messages, ban list, admin IDs for VPPAdminTools, Community Online Tools, ZomBerry and DayZ Expansion.
- **Safe by default.** Passwords never go on a command line, shared files are written atomically, edits keep backups, and a wipe refuses to run on a live server.

## Tour

### Instances

<img src="docs/images/instances.png" alt="Instance list" width="760">

The start screen lists every server with its live status, ports and network mode. `n` creates a new server, `b` rebuilds its image, `x` deletes it (after you type its name), `u` updates the manager. Enter opens a server.

### Dashboard

The screen at the top of this page. Start, stop and restart, with the Docker output streamed into the panel. The cards show CPU and memory with a history graph, uptime and the mod count. `SYNC NEEDED` in the header means the mod list changed and the server does not have the new mods yet.

### Mod Manager

<img src="docs/images/mod-manager.png" alt="Mod Manager" width="760">

Your mod list in load order. Enter switches a mod between client, server and both, `U`/`D` move it, `a` adds a mod by its Workshop ID, `r` removes it (with a check for mods that depend on it). `s` syncs: downloads through SteamCMD, fixes the casing, copies the `.bikey` files and links the mods into the server. `f` does only the fixes, without Steam. The columns show the Workshop update date next to your last sync, so outdated mods stand out, and broken folders or links are marked in red.

### Steam Workshop

<img src="docs/images/workshop.png" alt="Steam Workshop browser" width="760">

Search the DayZ Workshop by title or author, sort by trend, subscribers, newest, last updated or relevance, and page through the results. `o` opens the details (description, size, dates, dependencies). Enter adds the mod together with every mod it needs, in the right order. Known frameworks and incompatible mods are flagged from a shipped rule list.

### Loot economy

<img src="docs/images/loot-types.png" alt="types.xml editor" width="760">

The economy files of the active mission, with `types.xml` in a fast table (thousands of rows stay smooth). Filter by name, category, usage or tier and edit nominal, min, lifetime and restock right in the table, with the vanilla value next to yours. Every save keeps a backup.

### Modular loot

<img src="docs/images/modular-loot.png" alt="Modular loot dashboard" width="760">

Many mods ship their own `types.xml`, `events.xml` or spawn files. After a sync the manager finds them and offers to link them into your mission (`cfgeconomycore.xml` includes) or to merge them. The dashboard shows every CE file of every mod with its state. You can unlink, ignore, edit, browse the mod folder and roll back to an earlier backup.

### Server settings

<img src="docs/images/server-settings.png" alt="Server settings" width="760">

`serverDZ.cfg` as a form, grouped into categories, with the default and an example for every field and checks before anything is written. The RCON settings (`BEServer_x64.cfg`) have their own screen, where you also decide who can reach RCON ([RCON access](#rcon-access)), and mod config files in the profile folder open in a file browser.

### Admin tools

<img src="docs/images/admin-players.png" alt="Player list" width="760">

The live player list with join time, session length, ping and GUID. Kick, ban (minutes or permanent, with a reason) and message players. The ban list shows expiry dates and unbans with one key; expired bans are lifted by a small daemon in the server container. A third tab sets the admin and RCON passwords and the admin Steam IDs of the admin mods you have installed, with Steam names next to the IDs.

<img src="docs/images/admin-bans.png" alt="Ban list" width="760">

### RCON console

<img src="docs/images/rcon-console.png" alt="RCON console" width="760">

A BattlEye RCON console with command history and a command list. It runs inside the server container, so it works without opening the RCON port to the outside.

### Logs

<img src="docs/images/logs.png" alt="Container log" width="760">

The container log with filter and follow mode, errors and warnings in color. A second tab browses the profile folder: RPT, ADM and crash logs, open them with follow, edit with backup, create, delete and restore.

### Server control and wipes

Graceful shutdown with a warning to the players, lock and unlock, and a performance monitor. The wipe screen resets players, vehicles, bases or loot of the active map separately and refuses while the server is running.

### New servers

<img src="docs/images/new-instance.png" alt="New instance form" width="760">

Name, network mode and ports are filled in with free values next to your other servers. Admin and RCON passwords are generated. RCON is for the manager only unless you open it for external tools here. The install output streams into the screen, and the Steam login is stored only in a file the server can read.

### Updates

<img src="docs/images/update.png" alt="Update manager" width="760">

`u` on the instance list pulls the newest manager. If there is a new version, the manager restarts into it; your servers keep running. The server image is updated on that start, and each server switches to it on its next restart.

## Installation

### Linux

```bash
curl -fsSL https://raw.githubusercontent.com/maikmetzger/dayz-linux-server-manager/main/install.sh | bash
```

The installer installs Docker on Ubuntu and Debian when it is missing (other distributions: install [Docker Engine](https://docs.docker.com/engine/install/) first), pulls the manager image and puts a `dayz-manager` command into your PATH. Run it as root for a system wide install (`/opt/dayz-manager`, `/usr/local/bin`), or as a normal user for one in your home folder.

Options: `--yes` (no questions), `--prefix DIR`, `--bin DIR`, `--image IMAGE`, `--no-docker`. Pass them after `bash -s --`:

```bash
curl -fsSL https://raw.githubusercontent.com/maikmetzger/dayz-linux-server-manager/main/install.sh | bash -s -- --yes
```

### Windows

Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) (WSL 2, Linux containers) and start it once. Then in PowerShell:

```powershell
irm https://raw.githubusercontent.com/maikmetzger/dayz-linux-server-manager/main/install.ps1 | iex
```

Open a new terminal and run `dayz-manager`. Servers on Windows use bridge networking with published ports.

### From source

```bash
git clone https://github.com/maikmetzger/dayz-linux-server-manager.git
cd dayz-linux-server-manager
./dayz-manager
```

A checkout builds both images itself on the first start and after every change. Update with `git pull`, then `./dayz-manager build`.

### Requirements

- Linux with Docker, or Windows 10/11 with Docker Desktop
- About 30 GB of disk space per server with mods
- A terminal with at least 80 × 24 characters (more looks better)
- A Steam account that owns DayZ (SteamCMD uses it for the server files and Workshop mods)

## Your first server

1. Run `dayz-manager` and press `n`.
2. Check the name and ports, enter your Steam user and password, press `c` to create.
3. The installer downloads the server files (a few GB) and starts the server if you chose so.
4. Open the server with Enter, go to **Mod Manager** or **Workshop** to add mods, sync with `s`, restart.
5. Open the ports (next section) so players can join.

## Ports and firewall

Each server uses a UDP range starting at its game port, plus a query port:

| Port | Default | Use |
|---|---|---|
| Game port to game port + 2 | 2302 to 2304 UDP | Game traffic |
| Game port + 3 | 2305 UDP | RCON, only when you open it for external tools |
| Query port | 27016 UDP | Steam server browser |

- **Linux** (host networking): `dayz-manager ufw <name>` opens the ports in UFW.
- **Windows** (bridge networking): `dayz-manager firewall <name>` in an administrator PowerShell adds a Windows Firewall rule.
- Behind a router, forward the same UDP ports to the machine.

### RCON access

Everything in the manager (console, players, bans, shutdown) uses RCON from inside the server container, so new servers keep RCON closed to the outside. If you want to connect tools like BattleMetrics or CFTools:

<img src="docs/images/rcon-access.png" alt="RCON settings with the access row" width="760">

1. Set **RCON access** to `external tools` when you create the server, or later in **RCON settings**, row **Access**.
2. Restart the server.
3. Run `dayz-manager ufw <name>` (Windows: `firewall <name>`) again; it now includes the RCON port. Forward that port on your router too.

Anyone who has the RCON password can then control the server, so keep the generated one or use a long one. Switching back to `manager only` closes it again after a restart; delete the firewall rule yourself. Servers from older versions keep RCON open as before until you switch them.

## Files and backups

All servers live in one Docker volume, `dayz-servers`, one folder per server:

```
server1/
├── .dayz-instance        marker: name, ports, network mode
├── .env                  container settings (no secrets)
├── docker-compose.yml    generated
└── data/
    ├── config/           serverDZ.cfg, mods.txt, BattlEye config, Steam login
    ├── profile/          logs, mod configs, admin tool files
    ├── serverfiles/      game files, missions, Workshop mods
    ├── state/            bans, sessions, merge history
    └── backups/
```

Most files can be edited in the app. To work on them with your own tools, export and import them:

```bash
dayz-manager export server1 ~/server1-files    # settings, profile, state, missions (--all adds the game files)
dayz-manager import server1 ~/server1-files    # the server must be stopped
```

Import keeps the server's own `.env`, `.dayz-instance` and `docker-compose.yml`, so an export of one server can be imported into another one.

## Commands

| Command | What it does |
|---|---|
| `dayz-manager` | Open the manager |
| `dayz-manager update` | Pull the new manager, update the launcher and the server image |
| `dayz-manager install --help` | Create a server without the UI (scripts, automation) |
| `dayz-manager export NAME DIR [--all]` | Copy a server's files to a folder |
| `dayz-manager import NAME DIR` | Copy a folder into a server |
| `dayz-manager ufw NAME` | Open a server's ports in UFW (Linux) |
| `dayz-manager firewall NAME` | Open a server's ports in Windows Firewall |
| `dayz-manager migrate` | Move servers from the old `~/servers` folders into the volume (Linux) |
| `dayz-manager build` | Rebuild the images |
| `dayz-manager shell` | Shell in the manager container |

In the app, every screen lists its keys at the bottom and `?` explains them. Arrow keys move, Enter opens, Esc goes back, `q` quits. The mouse works as well: hover selects, click opens, key hints and buttons are clickable.

## How it works

```
                      Docker on the host
 ┌──────────────────────────────────────────────────────────┐
 │  dayz-manager      Bun + OpenTUI + SolidJS, Python,      │
 │  (on demand)       docker CLI                            │
 │       │                                                  │
 │       │ /var/run/docker.sock                             │
 │       ▼                                                  │
 │  dayz-server1          dayz-server2          ...         │
 │  DayZServer, run.sh,   DayZServer, run.sh,               │
 │  ban expiry daemon     ban expiry daemon                 │
 │                                                          │
 │  volume dayz-servers:  server1/data/...                  │
 │                        server2/data/...                  │
 └──────────────────────────────────────────────────────────┘
```

The `dayz-manager` launcher starts the manager container with the Docker socket mounted. The manager controls the servers as sibling containers through that socket (no Docker in Docker), so servers keep running when the manager exits. Each server container mounts only its own folders of the volume.

### Tech stack

| Part | Built with |
|---|---|
| Manager UI | [Bun](https://bun.sh), [OpenTUI](https://github.com/sst/opentui), [SolidJS](https://www.solidjs.com), TypeScript |
| Parsing (CFG, XML, JSON, Steam pages) | Python 3 standard library modules in `lib/` |
| Server container | Debian, SteamCMD, Bash (`run.sh`), tini |
| Orchestration | Docker, Docker Compose, one named volume |
| Installers | Bash (`install.sh`), PowerShell 5.1+ (`install.ps1`) |
| Delivery | GitHub Actions, images on `ghcr.io` |

### Security notes

- Access to the Docker socket is equivalent to root on the host. Only people who may administer the machine should run the manager.
- Steam, admin and RCON passwords never appear on a command line or in `docker inspect`; the Steam login lives in a file only the server reads.
- RCON of new servers listens on `127.0.0.1` only (`RConIP`), and its port is neither published nor opened in the firewall until you allow external tools.

## Upgrading from the folder layout

Version 1 was a Bash menu (`server-manager.sh`) that ran on the host. Version 2 replaces it: after `git pull` start `./dayz-manager`. Older versions kept each server in a folder under `~/servers`. On the first start `dayz-manager` finds them and offers to move them into the volume (or run `dayz-manager migrate`). Running servers are stopped for the copy and can be started again right after. The copy needs as much free space as the old servers use. The old folders are not deleted: they stay as a backup with a `MIGRATED.txt` note.

## Development

```bash
./dayz-manager                                   # builds both images from the checkout
python3 -m pytest tests/                         # launcher, installers, Bash and Python modules
(cd tui && bun install && bun run test && bunx tsc --noEmit)   # UI: domain tests and screen snapshots
```

- `tui/` is the app: `src/domain` (no UI, fully testable with fakes), `src/screens`, `src/ui` (own components on top of OpenTUI).
- `lib/` holds the Python parsers and the shell helpers the launcher and the containers use.
- `docker/` has the manager and server images; `.github/workflows/images.yml` tests and publishes them.
- [`CLAUDE.md`](CLAUDE.md) describes the architecture and conventions, [`docs/PORTING.md`](docs/PORTING.md) how the app replaced the old Bash menu, [`docs/AUDIT.md`](docs/AUDIT.md) the security and reliability audit.

Issues and pull requests are welcome. Please add a test for every bug fix.

## FAQ

**Do I need to keep the manager open?**
No. Servers are normal Docker containers with a restart policy. Open the manager when you want to change something.

**Can I run several servers on one machine?**
Yes. New servers get the next free ports automatically; each needs its own CPU and memory headroom.

**Where do I edit `serverDZ.cfg` by hand?**
Use **Server settings** in the app, or export the files, edit them and import them back.

**Does it work over SSH?**
Yes. It is a terminal app; any terminal with 256 colors works, and the mouse works where the terminal passes it through.

**How do I get rid of it?**
Delete the containers of your servers (`x` in the app), then the volume (`docker volume rm dayz-servers`, this deletes all server data), the images (`docker image rm` for the `dayz-manager` and `dayz-server` images) and the launcher folder.

## License

[MIT](LICENSE). Built to make hosting DayZ less of a chore.
