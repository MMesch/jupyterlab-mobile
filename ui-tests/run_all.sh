#!/usr/bin/env bash
# Run the UI test suites against a fresh, throwaway JupyterLab server.
#
#   ui-tests/run_all.sh                     # all suites
#   SUITES="t_cells.py" ui-tests/run_all.sh # some suites
#
# Needs: jupyterlab 4, ipykernel, playwright (+ `python -m playwright install
# chromium`, or CHROME_PATH), and this extension installed. The JupyterGIS
# suite runs only if jupytergis is installed.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
PORT=${PORT:-8899}
WORK=$(mktemp -d)
mkdir -p "$WORK/root" "$WORK/settings/@jupyterlab/apputils-extension" "$WORK/workspaces"
cp -r "$HERE/fixtures/." "$WORK/root/"
# No news or update pop-ups during tests.
echo '{"fetchNews": "false", "checkForUpdates": false}' \
  > "$WORK/settings/@jupyterlab/apputils-extension/notification.jupyterlab-settings"

export JUPYTERLAB_SETTINGS_DIR="$WORK/settings"
export JUPYTERLAB_WORKSPACES_DIR="$WORK/workspaces"
export JUPYTER_BASE="http://localhost:$PORT"
# Test kernels (inlineValues) on JUPYTER_PATH.
python3 "$HERE/kernels/install.py" "$WORK/jpath" > /dev/null
export JUPYTER_PATH="$WORK/jpath${JUPYTER_PATH:+:$JUPYTER_PATH}"
export SHOTS_DIR="${SHOTS_DIR:-$HERE/screenshots}"
mkdir -p "$SHOTS_DIR"

ROOT_FLAG=""
[ "$(id -u)" = "0" ] && ROOT_FLAG="--allow-root"
jupyter lab --no-browser --port "$PORT" --IdentityProvider.token='' \
  --ServerApp.password='' --LabApp.expose_app_in_browser=True --ServerApp.root_dir="$WORK/root" $ROOT_FLAG \
  > "$WORK/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; wait $SERVER 2>/dev/null; [ -n "${KEEP_LOG:-}" ] && cp "$WORK/server.log" "$KEEP_LOG"' EXIT

for _ in $(seq 1 60); do
  curl -s -o /dev/null "$JUPYTER_BASE/lab" && break
  sleep 1
done
if ! curl -s -o /dev/null "$JUPYTER_BASE/lab"; then
  echo "JupyterLab did not start:"; tail -30 "$WORK/server.log"; exit 1
fi

DEFAULT="t_regress.py t_cells.py t_autorun.py t_editing.py t_extras.py t_touch.py t_multi.py t_inspect.py t_debugger.py t_stability.py t_screens.py t_console.py t_press.py t_motion.py t_how.py"
python3 -c "import jupytergis" 2>/dev/null && DEFAULT="$DEFAULT t_gis_mobile.py"
SUITES=${SUITES:-$DEFAULT}

status=0
for s in $SUITES; do
  echo "=== $s"
  if python3 "$HERE/$s" > "$WORK/$s.log" 2>&1; then
    grep -E "^FAIL|passed$" "$WORK/$s.log"
  else
    status=1
    grep -E "^(PASS|FAIL)|^   |passed$" "$WORK/$s.log"
    echo "--- last lines of $s output:"; tail -15 "$WORK/$s.log"
  fi
  # KEEP_LOGS=dir: keep each suite's whole output.
  [ -n "${KEEP_LOGS:-}" ] && mkdir -p "$KEEP_LOGS" && cp "$WORK/$s.log" "$KEEP_LOGS/"
done
echo
[ $status = 0 ] && echo "All suites passed." || echo "Some suites failed. Screenshots: $SHOTS_DIR"
exit $status
