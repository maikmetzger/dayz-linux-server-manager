# Audit (December 2026)

A review of the Bash manager, the server image, the installer and the new
UI in `tui/`. Every finding was checked in the code, most were reproduced.
Each fix has a regression test; the test file is named in the table.

Status: **fixed** (in this branch), **open** (needs a decision, see below).

## High

| ID | Finding | Status | Test |
|----|---------|--------|------|
| H1 | Installer defaults: RCON password `rcon` plus three digits of the clock (1000 values), admin password `changeme<epoch>`. Enter on the hidden prompt kept them silently. Anyone reaching the RCON port could guess the password, then kick, ban and read player IPs. | fixed: 20 random letters and digits, shown once at the end of the install | `tests/test_install_secrets.py` |
| H2 | The server image did not build for root or for IDs the image already has (GID 100 `users`): `groupadd`/`useradd` refused, every start failed. | fixed: `-o` on both | checked by hand (`groupadd -o -g 0`) |
| H3 | Migration copied `.env` with `STEAM_USER`/`STEAM_PASS`, but the volume compose file does not pass them: run.sh fell back to anonymous and every mod download failed. | fixed: moved into `data/config/.steam.env` (0600); instances migrated earlier are fixed at manager start | `tests/test_migrate.py` |
| H4 | The config editor wrote files DayZ cannot read: a `;` inside quotes cut the value and left the rest behind, a `"` was written unescaped, a key appended to a BEServer file without a final newline joined the previous line (wrong RCON password). | fixed: quote aware parsing, `"` and line breaks refused, BEServer values without spaces, newline before appending | `tests/test_config_parser.py` |

## Medium

| ID | Finding | Status | Test |
|----|---------|--------|------|
| M1 | Wipe took the first `storage_1` under any mission: after a map change it wiped the old map and kept the active one. | fixed in both UIs: mission from `serverDZ.cfg` | `tui/test/wipe.test.ts`, `tui/test/rcon-screens.test.tsx` |
| M2 | An unhandled promise rejection ended the new UI and left the terminal in raw mode (file browser: new file named like a folder, log rotated away while editing). | fixed: file actions report errors, unhandled rejections become an alert, a crash restores the terminal | `tui/test/logs.test.tsx`, `tui/test/errors.test.ts` |
| M3 | A failed mod sync (wrong Steam password, failed download) was reported as "Sync done" and cleared [SYNC NEEDED]. | fixed: run.sh reads the steamcmd output and checks the folders, both UIs keep the marker and show the failure | `tests/test_mod_sync.py`, `tui/test/modservice.test.ts`, `tui/test/modmanager.test.tsx` |
| M4 | Secrets in argv: `rcon.sh` passed the RCON password as `-e NAME=value` (visible in `ps`), the installer took passwords as options (shell history, `docker inspect`). | fixed: `rcon.sh` passes the name only; installer reads `DAYZ_STEAM_PASS`, `DAYZ_ADMIN_PASS`, `DAYZ_RCON_PASS`, the options warn | `tests/test_rcon_secrets.py`, `tests/test_install_secrets.py` |
| M5 | `dayz-manager import` copied `.env`, `.dayz-instance` and `docker-compose.yml` of the exported instance: importing server1 into server2 made both run server1. | fixed: import keeps the target's own files | `tests/test_transfer.py` |
| M6 | The healthcheck `pgrep -f DayZServer` matched its own `sh -c` line: always healthy, STARTING/UNHEALTHY never showed. | fixed: exact process name, `start_period` for installs; old compose files are updated at manager start | `tests/test_compose_template.py` |
| M7 | `bans.json`, `sessions.json`, the workshop cache and rules were written in place without a lock: a crash truncated them (a truncated `bans.json` blocked every later ban), the ban daemon and the manager could undo each other. | fixed: atomic writes, `ban_manager.py` holds a lock, `fileutil.py` is in the server image | `tests/test_shared_state_files.py` |

## Low

| ID | Finding | Status | Test |
|----|---------|--------|------|
| L1 | Bash config editor: an empty answer kept the value, a join password could never be removed. | fixed: `""` clears | manual (interactive prompt) |
| L2 | A marker without `INSTANCE_NAME` ended the Bash TUI silently (pipefail with `set -e`). | fixed | manual |
| L3 | Long running streams (`docker events`, `docker stats`, `docker logs -f`) kept their whole output in memory. | fixed | `tui/test/process.test.ts` |
| L4 | Shutdown: the warning said 30 seconds, the code waited 5; the texts said the container keeps running (it stops with DayZ). | fixed: 30 s countdown, texts corrected | `tui/test/rcon-screens.test.tsx` |
| L5 | Ban expiry daemon: ignored `RConPort`, emptied `bans.txt` when grep failed, removed every line starting with the GUID. | fixed | `tests/test_shared_state_files.py` |
| L6 | A raw RCON command without any reply printed nothing and exited 0. | fixed: message and exit code 2 | `tests/test_be_rcon.py` |
| L7 | Shell values inside `python3 -c` source (`mods.sh`, `workshop.sh`, `admin_config.sh`). | fixed: passed as arguments | covered by existing tests |
| L8 | `set -e` does not apply inside the menus (`run_main_action ... \|\| true` turns errexit off for the whole call tree). | open, informational | none |

## Open decisions

- **RCON port exposure (part of H1).** `BEServer_x64.cfg` gets no `RConIP`,
  bridge mode publishes game port + 3, and the UFW rules open it. The
  manager itself only needs RCON on 127.0.0.1 inside the container. Writing
  `RConIP 127.0.0.1` and closing the port would break external RCON tools
  (BattleMetrics, CFTools, DZSA), so it was left as is; the random password
  removes the brute force risk. Decide whether new installs should bind
  RCON to localhost by default.
- **`#login` for restricted commands (L6).** With `RestrictRCon 1` the raw
  console never sends `#login`, so `#lock`, `#shutdown` and `#monitor` typed
  in the console may be rejected. The menu actions log in first. Not
  verified against a live server.
- **L8** is a property of Bash: errors inside menus do not end the TUI, but
  they are also not reported unless the code checks them. New code checks
  exit codes explicitly.

## How to check

```bash
python3 -m pytest tests/
(cd tui && bun test && bunx tsc --noEmit)
bash -n lib/*.sh *.sh dayz-manager
python3 -m py_compile lib/*.py
```
