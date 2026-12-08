#!/usr/bin/env sh
set -eu

TARGET_DIR="${HOME}/.gemini/config/plugins/agy-cache-guard"
DATA_DIR="${HOME}/.gemini/antigravity/plugin_data/agy-cache-guard"
KEEP_CONFIG=0

for arg in "$@"; do
  if [ "$arg" = "--keep-config" ]; then
    KEEP_CONFIG=1
  fi
done

if [ -d "${TARGET_DIR}" ]; then
  rm -rf "${TARGET_DIR}"
  echo "Removed plugin directory: ${TARGET_DIR}"
else
  echo "Plugin directory not found: ${TARGET_DIR}"
fi

if [ "${KEEP_CONFIG}" -eq 0 ] && [ -d "${DATA_DIR}" ]; then
  rm -rf "${DATA_DIR}"
  echo "Removed plugin data: ${DATA_DIR}"
fi
