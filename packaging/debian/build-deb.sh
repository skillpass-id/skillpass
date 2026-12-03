#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 5 ]; then
  echo "Usage: $0 <deb_arch: amd64|arm64> <version> <binary_path> <ui_dist_dir> <out_dir>" >&2
  exit 1
fi

DEB_ARCH="$1"
RAW_VERSION="${2#v}"
BINARY_PATH="$3"
UI_DIST_DIR="$4"
OUT_DIR="$5"

# Convert SemVer prerelease dash (2.0.0-alpha.1) to Debian tilde (2.0.0~alpha.1)
DEB_VERSION="${RAW_VERSION//-/\~}"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT

PKG_ROOT="${WORK_DIR}/skillpass_${DEB_VERSION}_${DEB_ARCH}"
mkdir -p \
  "${PKG_ROOT}/DEBIAN" \
  "${PKG_ROOT}/usr/bin" \
  "${PKG_ROOT}/usr/share/skillpass/ui" \
  "${PKG_ROOT}/usr/lib/systemd/user"

install -m 0755 "${BINARY_PATH}" "${PKG_ROOT}/usr/bin/skillpass"
cp -R "${UI_DIST_DIR}/." "${PKG_ROOT}/usr/share/skillpass/ui/"

cat > "${PKG_ROOT}/usr/lib/systemd/user/skillpass.service" <<'EOF'
[Unit]
Description=SkillPass Daemon (FilePass P2P Sync & Web UI)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/skillpass daemon
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
chmod 0644 "${PKG_ROOT}/usr/lib/systemd/user/skillpass.service"

INSTALLED_KB="$(du -sk "${PKG_ROOT}/usr" | awk '{print $1}')"

cat > "${PKG_ROOT}/DEBIAN/control" <<EOF
Package: skillpass
Version: ${DEB_VERSION}
Section: utils
Priority: optional
Architecture: ${DEB_ARCH}
Installed-Size: ${INSTALLED_KB}
Depends: libc6
Maintainer: SuperSkiller.com ZRt. <support@skillpass.id>
Homepage: https://skillpass.space
Description: SkillPass suite — FilePass P2P Sync, Commander & Vault
 Unified Rust daemon and web UI featuring FilePass end-to-end encrypted
 Iroh P2P folder synchronization, dual-pane commander, SafeCopy BLAKE3
 verified transfers, and encrypted 3-2-1 Vault catalog.
EOF

cat > "${PKG_ROOT}/DEBIAN/postinst" <<'EOF'
#!/bin/sh
set -e
echo ""
echo ">>> SkillPass telepítve (/usr/bin/skillpass + /usr/share/skillpass/ui)."
echo ">>> Háttérszolgáltatás indítása: systemctl --user enable --now skillpass"
echo ">>> Aktuális P2P szinkron kulcs : skillpass key"
echo ""
EOF
chmod 0755 "${PKG_ROOT}/DEBIAN/postinst"

mkdir -p "${OUT_DIR}"
OUT_DEB="${OUT_DIR}/skillpass_${DEB_VERSION}_${DEB_ARCH}.deb"
dpkg-deb --build --root-owner-group "${PKG_ROOT}" "${OUT_DEB}"
echo "Built Debian package: ${OUT_DEB}"
