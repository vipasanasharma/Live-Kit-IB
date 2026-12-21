#!/usr/bin/env bash
# Stops the services started by start.sh.
ROOT="$(cd "$(dirname "$0")" && pwd)"
for name in web api agent; do
  pidfile="$ROOT/.runtime/$name.pid"
  if [ -f "$pidfile" ]; then
    pid="$(cat "$pidfile")"
    pkill -P "$pid" 2>/dev/null; kill "$pid" 2>/dev/null
    rm -f "$pidfile"; echo "Stopped $name"
  fi
done
# On macOS the venv python hands off to Python.app, so the saved pid can miss the real
# process. Also stop this project's listeners on the agent, API and web ports.
for port in 8081 8000 5173; do
  for pid in $(lsof -tiTCP:$port -sTCP:LISTEN 2>/dev/null); do
    if ps -o command= -p "$pid" | grep -qE "agent.py start|uvicorn app:app|vite"; then
      kill "$pid" 2>/dev/null && echo "Stopped process on port $port"
    fi
  done
done
docker rm -f livekit-dev >/dev/null 2>&1 && echo "Stopped LiveKit"
