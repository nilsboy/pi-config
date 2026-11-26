#!/usr/bin/env bash

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SYNC_SOURCE="${REPO_ROOT}/pi"
DEFAULT_TARGET="${HOME}/.pi/agent"
TRACKED_FILES=(
  settings.json
  models.json
  keybindings.json
  extensions/plan-mode.ts
  extensions/quiet-tools.ts
  extensions/tmux-focus-cursor.ts
  extensions/vi-editor.ts
  extensions/done-sound.ts
  extensions/leader-keys.ts
  extensions/lib/leader-keys.ts
  extensions/lib/plan-mode-security.ts
  extensions/lib/plan-mode-context.ts
  extensions/lib/done-sound.ts
  extensions/lib/system-clipboard.ts
  extensions/lib/tmux-focus-cursor.ts
  extensions/lib/run-timer.ts
  extensions/sounds/ui-hover-glass-ping.mp3
  npm/package.json
  npm/package-lock.json
  bin/fd
)

print_usage() {
  echo "usage: scripts/sync.sh [-n] [-y] [-t <dir>]"
  echo ""
  echo "merges the tracked pi config files into a target config directory"
  echo ""
  echo "options:"
  echo "  -n, --dry-run       show the planned copies only (default)"
  echo "  -y, --apply         copy the tracked files for real"
  echo "  -t, --target <dir>  destination config directory"
  echo "                      (default: ${DEFAULT_TARGET})"
  echo "  -h, --help          show this help"
}

mode="dry"
target="${DEFAULT_TARGET}"
missing_source=false

while [ "$#" -gt 0 ]; do
  case "$1" in
    -n | --dry-run)
      mode="dry"
      shift
      ;;
    -y | --apply)
      mode="apply"
      shift
      ;;
    -t | --target)
      target="${2:?--target requires a directory}"
      shift 2
      ;;
    -h | --help)
      print_usage
      exit 0
      ;;
    *)
      echo "unknown option: $1" >&2
      print_usage >&2
      exit 1
      ;;
  esac
done

if [ -z "${target}" ] || [ "${target}" = "/" ] || [ "${target}" = "${HOME}" ]; then
  echo "refusing unsafe target directory: ${target}" >&2
  exit 1
fi

if [ "${mode}" = "dry" ]; then
  echo "dry run - no files will be copied, add --apply to copy"
fi

if [ -d "${target}" ]; then
  echo "target directory: ${target}"
else
  echo "note: target directory will be created: ${target}"
fi

for relative_path in "${TRACKED_FILES[@]}"; do
  if [ ! -f "${SYNC_SOURCE}/${relative_path}" ]; then
    echo "missing source file in repository: ${relative_path}" >&2
    missing_source=true
  fi
done
if [ "${missing_source}" = "true" ]; then
  echo "aborting: every tracked file must exist before merging" >&2
  exit 1
fi

for relative_path in "${TRACKED_FILES[@]}"; do
  source_file="${SYNC_SOURCE}/${relative_path}"
  destination_file="${target}/${relative_path}"
  if [ "${mode}" = "apply" ]; then
    mkdir -p "$(dirname "${destination_file}")"
    cp -v -- "${source_file}" "${destination_file}"
  else
    echo "would copy: ${relative_path} -> ${destination_file}"
  fi
done

if [ "${mode}" = "dry" ]; then
  echo "dry run finished, nothing was changed"
fi
