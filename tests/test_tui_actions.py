"""The new UI (tui/) opens classic screens with server-manager.sh --action KEY.
These tests keep both sides in step: every key the UI sends must exist in
run_main_action, and the main menu must offer every action."""
import os
import re
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as fp:
        return fp.read()


def function_body(text, name):
    match = re.search(r"^%s\(\) \{\n(.*?)^\}" % re.escape(name), text, re.S | re.M)
    if not match:
        raise AssertionError("%s() not found" % name)
    return match.group(1)


def bash_action_keys():
    body = function_body(read("server-manager.sh"), "run_main_action")
    return set(re.findall(r"^\s+([a-z-]+)\)", body, re.M))


def bash_mod_action_keys():
    body = function_body(read("server-manager.sh"), "run_mod_action")
    return set(re.findall(r"^\s+([a-z-]+)\)", body, re.M))


def tui_main_menu_ids():
    source = read("tui/src/screens/MainMenu.tsx")
    body = re.search(r"export function mainMenuItems.*?\n}\n", source, re.S).group(0)
    return set(re.findall(r'(?:classic\(|id: )"([a-z-]+)"', body))


def tui_legacy_actions():
    source = read("tui/src/domain/legacy.ts")
    union = re.search(r"export type LegacyAction =(.*?)\n\n", source, re.S).group(1)
    return set(re.findall(r'"([a-z-]+)"', union))


class TuiActionKeysTest(unittest.TestCase):
    def test_every_ui_action_exists_in_bash(self):
        # "install" is handled by run_single_action itself
        missing = tui_legacy_actions() - bash_action_keys() - bash_mod_action_keys() - {"install"}
        self.assertEqual(missing, set())

    def test_every_bash_action_is_in_the_new_main_menu(self):
        self.assertEqual(bash_action_keys() - tui_main_menu_ids(), set())

    def test_main_menu_lists_every_action(self):
        body = function_body(read("server-manager.sh"), "_main_menu_entries")
        menu_keys = set(re.findall(r'"([a-z-]+)\|', body)) - {"back", "-"}
        self.assertEqual(menu_keys, bash_action_keys())

    def test_unknown_action_is_refused(self):
        script = (
            'source lib/colors.sh; source lib/utils.sh; '
            'eval "$(sed -n \'/^run_main_action() {/,/^}/p\' server-manager.sh)"; '
            'run_main_action no-such-action; echo "rc=$?"'
        )
        out = subprocess.run(["bash", "-c", script], cwd=ROOT, capture_output=True, text=True)
        self.assertIn("rc=2", out.stdout)

    def test_mod_action_refuses_bad_ids_and_unknown_actions(self):
        script = (
            'source lib/colors.sh; source lib/utils.sh; SELECTED_DIR=/nonexistent; '
            'eval "$(sed -n \'/^_selected_workshop_path() {/,/^}/p; /^run_mod_action() {/,/^}/p\' server-manager.sh)"; '
            'run_mod_action mod-info "1;rm"; echo "bad_id=$?"; '
            'run_mod_action ce-cleanup ""; echo "empty_id=$?"; '
            'run_mod_action no-such-action 123; echo "unknown=$?"'
        )
        out = subprocess.run(["bash", "-c", script], cwd=ROOT, capture_output=True, text=True)
        self.assertIn("bad_id=2", out.stdout, out.stderr)
        self.assertIn("empty_id=2", out.stdout)
        self.assertIn("unknown=2", out.stdout)


    def test_single_action_reaches_every_mod_action(self):
        # --action KEY tries run_main_action first, then run_mod_action; a key
        # only run_mod_action knows (modular-loot) must not end as "unknown"
        script = (
            'source lib/colors.sh; source lib/utils.sh; '
            'select_instance_by_name() { return 0; }; '
            'run_main_action() { [[ "$1" == start ]] && { echo main:$1; return 0; }; return 2; }; '
            'run_mod_action() { echo mod:$1:$2; [[ "$1" == modular-loot || "$1" == ce-cleanup ]] || return 2; }; '
            'eval "$(sed -n \'/^run_single_action() {/,/^}/p\' server-manager.sh)"; '
            'run_single_action start alpha; echo "rc=$?"; '
            'run_single_action modular-loot alpha; echo "rc=$?"; '
            'run_single_action ce-cleanup alpha 123; echo "rc=$?"; '
            'run_single_action nope alpha; echo "rc=$?"'
        )
        out = subprocess.run(["bash", "-c", script], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(out.stdout.split(), [
            "main:start", "rc=0", "mod:modular-loot:", "rc=0", "mod:ce-cleanup:123", "rc=0", "mod:nope:", "rc=2",
        ], out.stderr)


if __name__ == "__main__":
    unittest.main()
