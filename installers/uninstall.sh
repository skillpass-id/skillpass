#!/usr/bin/env sh
set -eu

PURGE=0
if [ "${1:-}" = "--purge" ]; then
  PURGE=1
fi

BIN_DIR="${HOME}/.local/bin"
CONFIG_DIR="${HOME}/.config/filepass2"

pkill -x filepass2 >/dev/null 2>&1 || true
rm -f "${BIN_DIR}/filepass2"

if [ "${PURGE}" = "1" ] && [ -d "${CONFIG_DIR}" ]; then
  rm -rf "${CONFIG_DIR}"
fi

echo ">>> FilePass 2.0 eltávolítva (a fájljai érintetlenül megmaradtak)."
