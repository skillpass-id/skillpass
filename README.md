# SkillPass — Unified Desktop Suite (FilePass Commander, P2P Sync & Vault)

- **Official Website & Download Portal:** https://skillpass.space/
- **Account, Vault & Cloud Data Backend:** https://skillpass.id/

Open-source (`MIT OR Apache-2.0`) Rust + Tauri 2 + React/TypeScript suite combining **FilePass** (dual-pane commander, SafeCopy fault-tolerant transfer engine, and encrypted Iroh QUIC P2P folder synchronization) with encrypted credential & 3-2-1 backup cataloging.

## Workspace Crates
- `crates/filepass-core` — Unified `VfsUri`, volume/entry models, transfer DTOs
- `crates/filepass-vfs` — Async VFS router (`local://`, `archive://` for `.zip` / `.tar` / `.tar.gz`)
- `crates/filepass-transfer` — FilePass SafeCopy pipelined copy/move engine with adaptive buffers, per-volume scheduling, on-the-fly + read-back BLAKE3 verification, and selective failed-item retry
- `crates/filepass-sync` — Wire-compatible Iroh QUIC P2P folder sync engine (`~/.config/filepass/` compatible) + v0.5.6 live bridge
- `crates/filepass-vault` — Encrypted Secrets Vault + SQLite WAL/FTS5 3-2-1 Catalog + SkillPass.ID binding
- `crates/filepass-daemon` — Persistent HTTP + WebSocket API daemon (`skillpass-daemon`)
- `crates/filepass-cli` — `skillpass` CLI (`daemon`, `key`, `sync-status`, `ls`, `cp`, `hash`)
- `apps/commander-ui` — Tauri 2 + React + TypeScript SkillPass Shell UI (`FilePass`, `P2P Sync`, `Vault & 3-2-1`, `TalkPass`, `NodePass`)

## Installation (macOS, Windows, Android, Linux & Raspberry Pi)

Download installers from **https://skillpass.space/** or [GitHub Releases](https://github.com/skillpass-id/skillpass/releases):

- **macOS (Apple Silicon & Intel):** Open `SkillPass_*.dmg` and drag **SkillPass** to *Applications*.
- **Windows (x64):** Run `SkillPass_*_x64-setup.exe` (NSIS installer with Hungarian & English support).
- **Android (ARM64):** Install `SkillPass_*_android-arm64.apk`.
- **Linux Desktop:** Run `SkillPass_*.AppImage` or install `skillpass-desktop_*_amd64.deb`.
- **Raspberry Pi & Debian/Ubuntu (`apt`):**
  ```sh
  curl -fsSL https://skillpass-id.github.io/skillpass/apt/install-apt.sh | sh
  systemctl --user enable --now skillpass
  ```

## Development Quick Start

```sh
# 1. Run all Rust workspace tests
cargo test

# 2. Build & preview React UI
cd apps/commander-ui
npm install
npm run build

# 3. Check Tauri 2 native wrapper
cargo check --manifest-path apps/commander-ui/src-tauri/Cargo.toml
```
