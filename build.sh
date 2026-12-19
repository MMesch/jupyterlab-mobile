#!/bin/sh
# Build using the installed JupyterLab's core metadata (works offline).
set -e
cd "$(dirname "$0")"
CORE=$(python3 -c "import jupyterlab,os;print(os.path.join(os.path.dirname(jupyterlab.__file__),'staging','package.json'))")
npx tsc --sourceMap
jupyter labextension build . --core-package-file="$CORE"
