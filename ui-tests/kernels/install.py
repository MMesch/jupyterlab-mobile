"""Write kernelspecs for the inlineValues test kernel into DEST/kernels
(put DEST on JUPYTER_PATH):

- python3-inline: inlineValues during a debug session;
- python3-inline-always: also without a debug session (issue #2).
"""
import json
import sys
from pathlib import Path

dest = Path(sys.argv[1]) / "kernels"
kernel = Path(__file__).resolve().parent / "inline_kernel.py"
for name, display, always in [
    ("python3-inline", "Python 3 (inline values)", "0"),
    ("python3-inline-always", "Python 3 (inline values, always)", "1"),
]:
    d = dest / name
    d.mkdir(parents=True, exist_ok=True)
    (d / "kernel.json").write_text(json.dumps({
        "argv": [sys.executable, str(kernel), "-f", "{connection_file}"],
        "display_name": display,
        "language": "python",
        "env": {"INLINE_WITHOUT_SESSION": always},
        "metadata": {"debugger": True},
    }, indent=1))
# XEUS_PREFIX=/path/to/env: also register that environment's xeus-python as
# "xpython1" (e.g. xeus-python 1.0 from conda-forge next to pip's 0.19).
import os
prefix = os.environ.get("XEUS_PREFIX")
if prefix:
    spec = json.loads((Path(prefix) / "share/jupyter/kernels/xpython/kernel.json").read_text())
    exe = Path(prefix) / "bin" / spec["argv"][0]
    spec["argv"][0] = str(exe if exe.exists() else Path(prefix) / "bin/python")
    spec["display_name"] = "XPython (" + Path(prefix).name + ")"
    # xpython embeds Python: without PYTHONHOME it may pick up the system prefix.
    spec["env"] = {**spec.get("env", {}), "PYTHONHOME": str(Path(prefix))}
    d = dest / "xpython1"
    d.mkdir(parents=True, exist_ok=True)
    (d / "kernel.json").write_text(json.dumps(spec, indent=1))
print(dest)
