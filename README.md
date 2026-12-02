# FilePass 2.0 — Cross-Platform Dual-Pane Commander & Data Asset Manager

Open-source (`MIT OR Apache-2.0`) Rust + Tauri 2 + React/TypeScript dual-pane file manager, fault-tolerant copy engine, archive VFS, and future P2P virtual drive & encrypted data vault.

## Workspace Crates
- `crates/filepass-core` — Unified `VfsUri`, volume/entry models, transfer DTOs
- `crates/filepass-vfs` — Async VFS router (`local://`, `archive://` for `.zip` / `.tar` / `.tar.gz`)
- `crates/filepass-transfer` — FilePass SafeCopy pipelined copy/move engine with adaptive buffers, per-volume scheduling, on-the-fly + read-back BLAKE3 verification, and selective failed-item retry
- `crates/filepass-daemon` — Persistent HTTP + WebSocket API daemon (embedded in Tauri 2 or standalone headless)
- `crates/filepass-cli` — `filepass2` CLI (`daemon`, `ls`, `cp`, `hash`)
- `apps/commander-ui` — Tauri 2 + React + TypeScript dual-pane Commander UI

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
