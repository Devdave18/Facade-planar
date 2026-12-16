#!/usr/bin/env bash
# Starts the local ComfyUI engine used by Facade Planner (http://127.0.0.1:8188).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
models="${COMFY_MODELS:-$HOME/ComfyUI-Shared/models}"
mkdir -p "$here/work/temp"
cd "$here/ComfyUI"
# --offline keeps paid/remote nodes off; temp files are wiped on every start.
exec "$here/.venv/bin/python" main.py \
  --listen 127.0.0.1 --port "${COMFY_PORT:-8188}" \
  --models-directory "$models" \
  --temp-directory "$here/work" \
  --disable-auto-launch --offline --disable-metadata
