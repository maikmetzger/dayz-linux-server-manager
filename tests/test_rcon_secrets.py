"""rcon.sh must hand the RCON password to docker through the environment:
on the command line `ps` shows it to every user of the machine."""
import os
import stat
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PASSWORD = "Zr8secretRcon"

FAKE_DOCKER = """#!/usr/bin/env bash
case "$1" in
  info|cp) exit 0 ;;
  ps) echo dayz-alpha; exit 0 ;;
  exec)
    printf '%s\\n' "$*" >> "$LOG"
    printf 'ENV:%s\\n' "${RCON_PASSWORD:-}" >> "$LOG"
    exit 0 ;;
esac
exit 0
"""


class RconSecretTest(unittest.TestCase):
    def run_rcon(self):
        tmp = tempfile.mkdtemp()
        bindir = os.path.join(tmp, "bin")
        os.makedirs(bindir)
        docker = os.path.join(bindir, "docker")
        with open(docker, "w") as fp:
            fp.write(FAKE_DOCKER)
        os.chmod(docker, os.stat(docker).st_mode | stat.S_IEXEC)
        inst = os.path.join(tmp, "alpha")
        os.makedirs(os.path.join(inst, "data", "config"))
        with open(os.path.join(inst, ".dayz-instance"), "w") as fp:
            fp.write("INSTANCE_NAME=alpha\nCONTAINER_NAME=dayz-alpha\nDZ_PORT=2302\n")
        with open(os.path.join(inst, "data", "config", "BEServer_x64.cfg"), "w") as fp:
            fp.write("RConPassword %s\n" % PASSWORD)
        log = os.path.join(tmp, "docker.log")
        env = dict(os.environ, PATH=bindir + os.pathsep + os.environ["PATH"], LOG=log, DOCKER="docker")
        result = subprocess.run(["bash", os.path.join(ROOT, "rcon.sh"), inst, "players"],
                                env=env, capture_output=True, text=True, timeout=30)
        with open(log) as fp:
            return result, fp.read().splitlines()

    def test_password_only_in_the_environment(self):
        result, lines = self.run_rcon()
        self.assertEqual(result.returncode, 0, result.stderr)
        argv = [l for l in lines if not l.startswith("ENV:")]
        self.assertTrue(any(l.startswith("exec ") and "--command players" in l for l in argv), lines)
        for line in argv:
            self.assertNotIn(PASSWORD, line)
        self.assertIn("ENV:" + PASSWORD, lines)


if __name__ == "__main__":
    unittest.main()
