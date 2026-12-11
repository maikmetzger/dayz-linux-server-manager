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


def tui_legacy_actions():
    source = read("tui/src/domain/legacy.ts")
    union = re.search(r"export type LegacyAction =(.*?)\n\n", source, re.S).group(1)
    return set(re.findall(r'"([a-z-]+)"', union))


class TuiActionKeysTest(unittest.TestCase):
    def test_every_ui_action_exists_in_bash(self):
        # "install" is handled by run_single_action, not by run_main_action
        missing = tui_legacy_actions() - bash_action_keys() - {"install"}
        self.assertEqual(missing, set())

    def test_every_bash_action_is_reachable_from_the_ui(self):
        compose_actions = {"start", "stop", "restart"}
        self.assertEqual(bash_action_keys() - compose_actions - tui_legacy_actions(), set())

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


if __name__ == "__main__":
    unittest.main()
