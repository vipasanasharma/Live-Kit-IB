#!/usr/bin/env bash
# macOS/Linux launcher: LiveKit (Docker) + voice agent + FastAPI + Vite.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
RUNTIME="$ROOT/.runtime"; mkdir -p "$RUNTIME"
PY="$ROOT/venv/bin/python"
[ -x "$PY" ] || { echo "venv not found. Run: python3 -m venv venv && venv/bin/pip install -r requirements.txt"; exit 1; }
[ -d "$ROOT/frontend/node_modules" ] || { echo "Run 'npm install' in frontend/ first."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is not running. Start Docker Desktop and retry."; exit 1; }

# python.org builds on macOS ship without CA certs; use certifi's bundle.
export SSL_CERT_FILE="$("$PY" -c 'import certifi; print(certifi.where())')"

owner="$(docker ps --filter publish=7880 --format '{{.Names}}')"
if [ -n "$owner" ] && [ "$owner" != "livekit-dev" ]; then
  echo "Port 7880 is used by container '$owner'. Stop it with: docker stop $owner"; exit 1
fi
if [ -z "$owner" ]; then
  docker rm -f livekit-dev >/dev/null 2>&1 || true
  echo "Starting LiveKit..."
  docker run -d --name livekit-dev -p 7880:7880 -p 7881:7881 -p 7882:7882/udp \
    livekit/livekit-server --dev --bind 0.0.0.0 --node-ip 127.0.0.1 >/dev/null
fi

echo "Checking credentials..."
"$PY" -W ignore "$ROOT/check_setup.py"

start() { # name, workdir, command...
  local name="$1" dir="$2"; shift 2
  (cd "$dir" && nohup "$@" </dev/null >"$RUNTIME/$name.log" 2>&1 & echo $! >"$RUNTIME/$name.pid")
}
start agent "$ROOT" "$PY" agent.py start
start api "$ROOT" "$PY" -m uvicorn app:app --host 127.0.0.1 --port 8000
start web "$ROOT/frontend" npm run dev -- --host 127.0.0.1 --port 5173 --strictPort

echo "Pitchroom is starting at http://127.0.0.1:5173 (logs in .runtime/). Run ./stop.sh to stop."
