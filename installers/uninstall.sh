#!/usr/bin/env sh
set -eu

PURGE=0
if [ "${1:-}" = "--purge" ]; then
  PURGE=1
fi

BIN_DIR="${HOME}/.local/bin"
CONFIG_DIR="${HOME}/.config/skillpass"
LEGACY_CONFIG_DIR="${HOME}/.config/filepass2"

pkill -x skillpass >/dev/null 2>&1 || pkill -x filepass2 >/dev/null 2>&1 || true
rm -f "${BIN_DIR}/skillpass" "${BIN_DIR}/filepass2"

if [ "${PURGE}" = "1" ]; then
  [ -d "${CONFIG_DIR}" ] && rm -rf "${CONFIG_DIR}"
  [ -d "${LEGACY_CONFIG_DIR}" ] && rm -rf "${LEGACY_CONFIG_DIR}"
fi

echo ">>> SkillPass eltávolítva (a fájljai érintetlenül megmaradtak)."
