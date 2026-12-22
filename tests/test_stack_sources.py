"""stack_manager_sources decides when the manager image is rebuilt (lib/stack.sh).
Regression: a "-type f" in front of the prune group made find descend into
.git and tui/node_modules, so every commit or fetch forced a rebuild."""
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIBS = ("colors", "utils", "docker", "stack")


def write(path, text=""):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fp:
        fp.write(text)


def manager_sources(script_dir):
    sources = "; ".join('source "%s/lib/%s.sh"' % (ROOT, lib) for lib in LIBS)
    script = 'SCRIPT_DIR="%s"; %s; stack_manager_sources' % (script_dir, sources)
    out = subprocess.run(["bash", "-c", script], capture_output=True, text=True, check=True)
    return out.stdout.split()


class ManagerSourcesTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        for path in ("server-manager.sh", "lib/mods.sh", "tui/src/main.tsx", "tui/package.json",
                     ".git/HEAD", ".git/objects/ab/cdef", "tui/node_modules/x/index.js",
                     "tui/test/a.test.ts", "tests/test_x.py", "docs/PORTING.md", "README.md",
                     "lib/__pycache__/mods.cpython-312.pyc", "data/workshop_cache_v3.json"):
            write(os.path.join(self.dir, path))

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_only_shipped_files_count(self):
        self.assertEqual(manager_sources(self.dir),
                         ["lib/mods.sh", "server-manager.sh", "tui/package.json", "tui/src/main.tsx"])

    def test_git_activity_does_not_change_the_list(self):
        before = manager_sources(self.dir)
        write(os.path.join(self.dir, ".git/FETCH_HEAD"), "new")
        self.assertEqual(manager_sources(self.dir), before)


if __name__ == "__main__":
    unittest.main()
