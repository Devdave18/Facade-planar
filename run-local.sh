#!/usr/bin/env bash
# Starts Facade Planner, and the image engine too if it is not already running.
set -euo pipefail

project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
engine="$project_dir/../image-engine/run-engine.sh"
engine_url="${COMFY_URL:-http://127.0.0.1:8188}"
cd "$project_dir"

export HF_HOME="$project_dir/.model-cache/huggingface"
export HF_HUB_DISABLE_TELEMETRY=1

engine_pid=""
if ! curl -s -m 2 -o /dev/null "$engine_url/queue"; then
  if [ -x "$engine" ]; then
    echo "Starting the image engine (log: image-engine/engine.log)"
    "$engine" >"$(dirname "$engine")/engine.log" 2>&1 &
    engine_pid=$!
    trap 'kill "$engine_pid" 2>/dev/null || true' EXIT
  else
    echo "Image engine not found; surface mapping works, picture creation will not."
  fi
fi

"$project_dir/.venv-sam3/bin/uvicorn" local_service.app:app \
  --host 127.0.0.1 \
  --port "${PORT:-4173}"
