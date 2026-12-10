# `@skillpass/space-chrome` & Separate Git Repo Architecture

> Last updated: v2.9.0 · Applies to Desktop (macOS/Windows/Linux), Mobile (iOS/Android App Stores), and Web (`app.skillpass.space`).

## 1. Shared Space Chrome Architecture

All SkillPass Space top-level chrome components live in a decoupled module boundary inside `apps/commander-ui/src/space-chrome/`:

- [`SpaceRingGauge.tsx`](../apps/commander-ui/src/space-chrome/SpaceRingGauge.tsx): Compact 28 px SVG radial meters for Local Storage + SkillPass Cloud Quota & Tokens.
- [`SpaceDeckDrawer.tsx`](../apps/commander-ui/src/space-chrome/SpaceDeckDrawer.tsx): Pull-down Desktop Drawer / Swipe-down Mobile Bottom Sheet unifying Apps & Web, Cloud Sync & Git History, Storage & Tokens, and Marketplace Lego.
- [`SpaceSyncCenter.tsx`](../apps/commander-ui/src/space-chrome/SpaceSyncCenter.tsx): SkillPass.ID connect nudge, First-Time Selective Sync Wizard (category checkboxes + estimated MB + Wi-Fi-only toggle), Conflict Diff Resolver, and Dual Human/Developer Git Version Timeline.
- [`WebPassView.tsx`](../apps/commander-ui/src/space-chrome/WebPassView.tsx): Multi-tab keep-alive browser workspace slot with a mandatory HTTPS Trust Bar, Rust header probe (`POST /api/webpass/probe`), native zero-IPC child window pop-out (`open_webpass_window`), and blocked/checkout handoff to the OS system browser.
- [`EarlyAlphaTermsGate.tsx`](../apps/commander-ui/src/space-chrome/EarlyAlphaTermsGate.tsx): First-launch "Use at own risk / Early Alpha" ÁSZF acceptance gate (`v2026.05-alpha`).

### Capability Detection (`SpaceChromeCapabilities`)

By passing `SpaceChromeCapabilities` cleanly at the mount boundary:
- **Desktop (`desktop`)**: Local disks, P2P Sync, OS clipboard, zero-IPC native WebPass windows, auto-updater all enabled.
- **Web (`app.skillpass.space`)**: Sets `localDisk: false, p2pSync: false, osClipboard: false, nativeWebviewPopout: false, appUpdates: false` so modules filtered by `webSupported` (from `src/pass-sdk/manifest.ts`) and `ECOSYSTEM_WEB_APPS` mount cleanly without dead native calls.
- **Mobile Store Builds (`iOS` / `Android`)**: `isMobileStoreBuild()` detects mobile runtimes and enforces store compliance rules.

---

## 2. Repository Split & Store Compliance Rules

### Recommended Multi-Repo Topology

Keep the **core frame + workspaces** tightly controlled while moving modular apps, widgets, and external webshops into independent repositories:

| Layer | Repository Owner | Bundling Strategy |
| :--- | :--- | :--- |
| **Frame (`space-shell`, `space-chrome`, `workspaces`)** | Core repo (`SkillPass`) | Compiled into Desktop, Mobile, and `app.skillpass.space` Web builds |
| **First-Party Web Apps (`app.superskiller.com`, `app.ai2know.it`, `app.aibos.club`)** | Independent Git repos | Loaded via HTTPS inside `WebPassView` (frame-embeddable) or OS browser |
| **Standalone Modules & Widgets (`CopyPass`, `DrivePass`, etc.)** | Independent `@skillpass/pass-*` repos | Consumed as **pinned static npm packages** in iOS/Android builds; optional ESM/federated load in Desktop/Web |
| **Third-Party Webshops** | External repos / merchants | Opened ONLY in OS System Browser (`openExternalBrowserUrl`) |

### Apple App Store & Google Play Compliance Rules (Mandatory)

1. **No Dynamic Executable Code Download on Mobile**:
   - iOS (Guideline 2.5.2) and Google Play (Device and Network Abuse) prohibit downloading and executing unreviewed JS/WASM plugins inside store-distributed binaries.
   - Store builds MUST compile all `@skillpass/pass-*` modules statically at build time (`package.json` lockfile). Marketplace Lego cards show installed modules + "Install via Marketplace" only as static module toggles on mobile store builds.
2. **Digital Goods & External Payments (Apple 3.1.1 / Google Play Billing)**:
   - On `isMobileStoreBuild() === true`, external links that sell cloud quota, storage tokens, or digital upgrades (`app.skillpass.space/tarhely/#vasarlas`, `skillpass.id/hu/account/credits`) MUST remain hidden inside native UI and inside embedded webviews.
3. **WebPass Zero-IPC Isolation**:
   - `capabilities/default.json` MUST keep `"windows": ["main", "app-*", "note-*"]`.
   - `open_webpass_window` spawns windows labeled `web-*` which NEVER match Tauri capability patterns and therefore have zero IPC access to local disks, P2P, or file transfer APIs.
   - Embedded webviews MUST never strip `X-Frame-Options` or `Content-Security-Policy`; sites that block framing trigger `WebPass` fallback buttons to open in a native zero-IPC window (desktop) or system browser (all platforms).
   - Checkout domains (`stripe.com`, `checkout.*`, `billing.*`, `pay.*`, `/vasarlas`, `/checkout`, `/billing`) trigger a visible handoff prompt to open in the trusted system browser.
4. **GDPR & Terms Separation (Apple 5.1.1 / Data Safety)**:
   - `EarlyAlphaTermsGate` covers ONLY Early Alpha Terms of Use (`ÁSZF`) and "use at your own risk" notice (`CURRENT_ALPHA_TERMS_VERSION`). Privacy Policy / GDPR consent happens exclusively during `SkillPass.ID` OIDC login so it is never duplicated.
   - `AccountMenu` exposes a direct self-serve account management & deletion link (`https://app.skillpass.id/account`) per Apple Guideline 5.1.1(v) and Google Play Account Deletion requirements.
