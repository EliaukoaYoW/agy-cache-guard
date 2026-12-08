#!/usr/bin/env sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
TARGET_DIR="${HOME}/.gemini/config/plugins/agy-cache-guard"
DATA_DIR="${HOME}/.gemini/antigravity/plugin_data/agy-cache-guard"
LANG_OPT=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --lang)
      LANG_OPT="${2:-}"
      shift 2
      ;;
    --lang=*)
      LANG_OPT="${1#*=}"
      shift
      ;;
    *)
      echo "Unknown option: $1" >&2
      echo "Usage: sh ./install.sh [--lang en|zh|auto]" >&2
      exit 1
      ;;
  esac
done

mkdir -p "${TARGET_DIR}/scripts" "${TARGET_DIR}/assets"
cp "${SCRIPT_DIR}/plugin.json" "${TARGET_DIR}/plugin.json"
cp "${SCRIPT_DIR}/hooks.json" "${TARGET_DIR}/hooks.json"
cp "${SCRIPT_DIR}/config.json" "${TARGET_DIR}/config.json"
cp "${SCRIPT_DIR}/README.md" "${TARGET_DIR}/README.md"
cp "${SCRIPT_DIR}/README_ZH.md" "${TARGET_DIR}/README_ZH.md"
cp "${SCRIPT_DIR}/LICENSE" "${TARGET_DIR}/LICENSE"
cp "${SCRIPT_DIR}/assets/logo.png" "${TARGET_DIR}/assets/logo.png"
cp "${SCRIPT_DIR}/assets/logo.svg" "${TARGET_DIR}/assets/logo.svg"
cp "${SCRIPT_DIR}/scripts/cache-guard.mjs" "${TARGET_DIR}/scripts/cache-guard.mjs"
chmod +x "${TARGET_DIR}/scripts/cache-guard.mjs"

if [ -n "${LANG_OPT}" ]; then
  mkdir -p "${DATA_DIR}"
  if [ ! -f "${DATA_DIR}/config.json" ]; then
    printf '{\n  "language": "%s"\n}\n' "${LANG_OPT}" > "${DATA_DIR}/config.json"
  fi
fi

echo "Installed agy-cache-guard to: ${TARGET_DIR}"
echo "Default thresholds: context >= 180K tokens and idle >= 10 minutes."
echo "Custom overrides (preserved across updates): ${DATA_DIR}/config.json"
