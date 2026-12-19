"""Generate a single-file, dependency-free installer for the prebuilt extension."""
import os, sys
src = sys.argv[1]; out = sys.argv[2]; version = sys.argv[3]
files = {}
for root, _, names in os.walk(src):
    for n in sorted(names):
        p = os.path.join(root, n); rel = os.path.relpath(p, src).replace(os.sep, "/")
        files[rel] = open(p, encoding="utf-8").read()
body = ",\n".join(f"    {rel!r}: {txt!r}" for rel, txt in sorted(files.items()))
open(out, "w", encoding="utf-8").write(f'''#!/usr/bin/env python3
"""
jupyterlab-mobile {version}: a touch-friendly mobile layout for JupyterLab 4.

Installs the prebuilt extension by writing its files into a Jupyter
labextensions folder. Needs only Python; no pip, Node or network.

    python3 install_jupyterlab_mobile.py              # install for this user
    python3 install_jupyterlab_mobile.py --sys-prefix # install into the current Python environment
    python3 install_jupyterlab_mobile.py --uninstall  # remove it (add --sys-prefix if installed there)

Then restart the Jupyter server and reload JupyterLab (no rebuild needed).
Check with: jupyter labextension list
"""
import os, shutil, sys

NAME = "jupyterlab-mobile"
FILES = {{
{body}
}}


def target_dir(sys_prefix):
    if sys_prefix:
        base = os.path.join(sys.prefix, "share", "jupyter")
    else:
        try:
            from jupyter_core.paths import jupyter_data_dir
            base = jupyter_data_dir()
        except ImportError:
            base = os.path.join(os.path.expanduser("~"), ".local", "share", "jupyter")
    return os.path.join(base, "labextensions", NAME)


def main(argv):
    dest = target_dir("--sys-prefix" in argv)
    if "--uninstall" in argv:
        if os.path.isdir(dest):
            shutil.rmtree(dest)
            print("Removed", dest)
        else:
            print("Not installed at", dest)
        return
    if os.path.isdir(dest):
        shutil.rmtree(dest)  # replace an older version cleanly
    for rel, text in FILES.items():
        path = os.path.join(dest, *rel.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
    print(f"Installed {{NAME}} {version} ({{len(FILES)}} files) into {{dest}}")
    print("Restart the Jupyter server, then reload JupyterLab in the browser. Check with: jupyter labextension list")


if __name__ == "__main__":
    main(sys.argv[1:])
''')
print(out, os.path.getsize(out))
