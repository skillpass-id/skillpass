# app.skillpass.space — Felhős Adatleltár & Mobil App Link Portál

Statikus/CDN webes felület az **opt-in** S3 adatleltár csomagok (`cloud-inventory-bundle.json.gz`), a **100 MB ingyenes** kezdő kvóta, a `skillpass.id` kredit főkönyvi bővítés, valamint a mobil OIDC HTTPS App Links / Universal Links kiszolgálására.

## Mit tartalmaz?

- `public/.well-known/assetlinks.json` — Android App Links (`https://app.skillpass.space/auth/mobile-callback` → `space.skillpass.desktop`). Cseréld le a `sha256_cert_fingerprints` értéket a publikált Android kiadási kulcs ujjlenyomatára!
- `public/.well-known/apple-app-site-association` — iOS Universal Links sablon (`Content-Type: application/json` fejléc kötelező HTTPS-en).
- `public/auth/mobile-callback/index.html` & `public/auth/logged-out/index.html` — böngészős PKCE és kijelentkezés utáni visszairányító oldalak.
- `index.html`, `styles.css`, `app.js` — böngészőben futó DrivePass leltár-nézegető helyi `.json.gz` csomaghoz vagy presigned S3 GET URL-hez.

## Telepítés (Cloudflare Pages / Nginx / S3)

1. Állítsd a webroot-ot erre a mappára (`apps/cloud-portal`) és másold/szolgáld ki a `public/.well-known/*` és `public/auth/*` fájlokat a gyökérből (`/.well-known/*`, `/auth/*`).
2. A `/.well-known/apple-app-site-association` és `/.well-known/assetlinks.json` fájloknál `Content-Type: application/json` válaszfejlécet adj vissza átirányítás (`3xx`) nélkül.
