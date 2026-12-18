"""Install on one Mac after preparing Node, pnpm and a ChatGPT login."""
import os
import plistlib
import shutil
import subprocess
from pathlib import Path

from sync import HOME, STATE, check_remotes

os.umask(0o077)
label = "com.yo.yo-workbench-sync"
domain = f"gui/{os.getuid()}"
plist = HOME / "Library/LaunchAgents" / (label + ".plist")
logs = HOME / "Library/Logs/yo-workbench-sync"
dest = STATE / "sync.py"
env = {"HOME": str(HOME), "USER": os.environ["USER"], "PATH": "/usr/bin:/bin"}
check_remotes()
if subprocess.run(["launchctl", "print", domain + "/" + label],
                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
    raise SystemExit("Already loaded. Stop the existing idle job before replacing it.")
STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
logs.mkdir(mode=0o700, parents=True, exist_ok=True)
plist.parent.mkdir(parents=True, exist_ok=True)
source = Path(__file__).with_name("sync.py")
subprocess.run(["/usr/bin/python3", "-u", source, "--preview"], env=env, check=True)
shutil.copyfile(source, dest)
with plist.open("wb") as f:
    plistlib.dump({
        "Label": label,
        "ProgramArguments": ["/usr/bin/python3", "-u", str(dest)],
        "StartCalendarInterval": {"Hour": 4, "Minute": 30},
        "ProcessType": "Background",
        "Umask": 0o077,
        "StandardOutPath": str(logs / "sync.log"),
        "StandardErrorPath": str(logs / "sync.log"),
    }, f)
subprocess.run(["plutil", "-lint", plist], check=True)
subprocess.run(["launchctl", "bootstrap", domain, plist], check=True)
print("Installed", label)
