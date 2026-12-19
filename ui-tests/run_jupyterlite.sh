#!/usr/bin/env bash
# Build a JupyterLite site with this extension (from an installed wheel or,
# if WHEEL is set, straight from that file), serve it, and run its tests.
#
#   pip install jupyterlite-core jupyterlite-pyodide-kernel jupyter_server playwright
#   ui-tests/run_jupyterlite.sh                    # extension pip-installed
#   WHEEL=dist/jupyterlab_mobile-*.whl ui-tests/run_jupyterlite.sh
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
PORT=${PORT:-8766}
WORK=$(mktemp -d)
cp -r "$HERE/fixtures" "$WORK/content"
cd "$WORK"
if [ -n "${WHEEL:-}" ]; then
  cp $WHEEL "$WORK/"
  printf '{"LiteBuildConfig": {"federated_extensions": ["%s"]}}\n' "$(basename $WHEEL)" > jupyter_lite_config.json
fi
jupyter lite build --contents content --output-dir site > build.log 2>&1 || { tail -30 build.log; exit 1; }
if [ ! -d site/extensions/jupyterlab-mobile ]; then
  echo "jupyterlab-mobile is not in the JupyterLite build"; exit 1
fi
python3 -m http.server "$PORT" --directory site > http.log 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1
LITE_BASE="http://localhost:$PORT" python3 "$HERE/t_jupyterlite.py"
