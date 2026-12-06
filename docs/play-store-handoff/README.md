# SkillPass Space — Google Play Console & Fejlesztői Átadási Csomag

Ez a mappa mindent tartalmaz, ami a **SuperSkiller.com ZRt.** Google Play Console fiókjának véglegesítéséhez, a Kereskedői / Jogi nyilatkozatokhoz, valamint a **SkillPass Space** Android alkalmazás (`APK` / `AAB`) publikálásához szükséges.

---

## 1. Weboldalra feltöltendő jogi és támogatási oldalak (`https://superskiller.com`)

A mappa `legal/` alkönyvtárában Markdown (`.md`) és önálló, reszponzív, azonnal kirakható HTML (`.html`) formátumban is megtalálhatók:

| Google Play Console mező | Elvárt publikus URL | Forrásfájl a csomagban |
|---|---|---|
| **Adatvédelmi tájékoztató (Privacy Policy)** | `https://superskiller.com/privacy` | `legal/privacy.html` · `legal/privacy.md` |
| **ÁSZF / Felhasználási feltételek (Terms of Service / EULA)** | `https://superskiller.com/terms` | `legal/terms.html` · `legal/terms.md` |
| **Támogatás / Kapcsolat (Support)** | `https://superskiller.com/support` | `legal/support.html` · `legal/support.md` |
| **Fiók- és adattörlési kérelem (Account Deletion URL)** | `https://superskiller.com/privacy#account-deletion` *(vagy `https://skillpass.id/hu/account`)* | Részletezve a `legal/privacy.html` fájlban |

### Ellenőrzött hivatalos cégadatok (a dokumentumok már tartalmazzák)
- **Kiadó / Adatkezelő / Szolgáltató:** SuperSkiller.com ZRt.
- **Székhely:** 1054 Budapest, Szabadság tér 7.
- **Cégjegyzékszám:** `01-10-048848`
- **Adószám:** `25561942-2-41`
- **Képviselő:** Kerek István
- **Támogatási e-mail:** `support@skillpass.id`
- **Adatfeldolgozók:** Képes Art Stúdió Kft., Everengine Kft.
- **Hibajegy portál:** https://skillpass.id/hu/account/tickets/add

> **Tipp:** Ha a `superskiller.com` egy Next.js / statikus / reverse proxy alatti oldal, elég a `legal/*.html` fájlokat kiszolgálni `/privacy`, `/terms` és `/support` útvonalakon, vagy átmásolni a szöveget a `legal/*.md` fájlokból. Keresztlinkek az ökoszisztéma meglévő oldalaira (`skillpass.id/hu/adatvedelem`, `skillpass.id/hu/aszf`, `skillpass.id/hu/impresszum`) már benne vannak.

---

## 2. KRITIKUS: Android Package Name (`applicationId`) véglegesítése feltöltés előtt!

> **FONTOS FIGYELMEZTETÉS:** A Google Play Console az **első APK/AAB feltöltésekor véglegesen zárolja** a `package name` (`applicationId`) értéket — utólag **nem módosítható** új alkalmazás létrehozása nélkül!

Jelenleg a kódbázis több ponton még `space.skillpass.desktop` (desktop/alpha Tauri azonosító) és `space.skillpass.app` értékeket használ. **Ha a `com.superskiller.skillpass` nevet választjátok**, az első Play Console build feltöltése **előtt** az alábbi helyeket egységesíteni kell `com.superskiller.skillpass`-ra:

1. **`SkillPass` Tauri konfiguráció & Android projekt:**
   - `apps/commander-ui/src-tauri/tauri.conf.json` (vagy Android-specifikus `tauri.android.conf.json`): `identifier` → `"com.superskiller.skillpass"` *(ha a desktop macOS/Windows `space.skillpass.desktop` maradjon, akkor külön `--config apps/commander-ui/src-tauri/tauri.android.conf.json`-nal célszerű buildelni)*
   - `apps/commander-ui/src-tauri/gen/android/app/build.gradle.kts`: `applicationId = "com.superskiller.skillpass"`
   - `.github/workflows/release.yml` (`build-android-apk` job):
     - OAuth `intent-filter` custom URL scheme frissítése (`com.superskiller.skillpass`)
     - Feltöltéshez átállás **`npx tauri android build --aab`** parancsra (a Google Play Console éles publikáláshoz aláírt **`.aab` (Android App Bundle)** fájlt kér, nem `.apk`-t!)
     - **Állandó Play Upload Keystore** (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASS`, `ANDROID_KEY_PASS`) beállítása GitHub Secrets-ben — **tilos elveszíteni**, vagy érdemes bekapcsolni a **Play App Signing**-ot!
2. **`skillpass.space` (`app.skillpass.space`) mobil OAuth híd:**
   - `docker/docker-compose.space.yml` & `.env`: `ANDROID_APP_PACKAGE=com.superskiller.skillpass`
   - `ANDROID_SHA256_CERT_FINGERPRINTS`: a Google Play Console *App Integrity / App Signing* oldalán megjelenő éles SHA-256 ujjlenyomat beírása, hogy az `https://app.skillpass.space/.well-known/assetlinks.json` App Link automatikusan visszaadja a belépést.
   - `apps/app/src/app/auth/mobile-callback/page.tsx`: ha a mobil deep link sémája is `com.superskiller.skillpass:/callback` lesz, azt itt kell szinkronban tartani.
3. **`SkillPass.ID` OIDC kliens (ha új redirect URI kell):**
   - `com.superskiller.skillpass:/callback` engedélyezése a `skillpass.id` OAuth kliensnél (a `https://app.skillpass.space/auth/mobile-callback` már működik).

---

## 3. Google Play Kereskedői nyilatkozat (Merchant / Developer Account)

Amikor a Google a Play Console **Kifizetési profil / Kereskedői nyilatkozat** részben vagy alkalmazás-regisztrációnál kéri:
- **ÁSZF / Terms URL:** `https://superskiller.com/terms`
- **Adatvédelmi tájékoztató URL:** `https://superskiller.com/privacy`
- **Ügyfélszolgálati URL:** `https://superskiller.com/support`
- **Ügyfélszolgálati e-mail:** `support@skillpass.id`
- **Üzleti modell megjegyzés:** A SkillPass Space kliensalkalmazás **ingyenesen letölthető**, opcionális felhő-előfizetés (`SkillPass.space` / Kvantum S3 tárhely) kapcsolódhat hozzá fiókszinten.

---

## 4. Google Play Store Listing (Áruházi adatlap) és Grafikai elemek

- **Szövegek (HU + EN karakterhatárral ellenőrizve):** [store-listing.md](./store-listing.md)
- **Grafikák és képernyőképek (`assets/`):**
  - `assets/app-icon-512x512.png` — `512 × 512 px` (opák PNG, nincs előre lekerekített sarok)
  - `assets/feature-graphic-1024x500.png` — `1024 × 500 px` (kiemelt grafika / Feature Graphic)
  - `assets/screenshot-phone-1-filepass.png` — `1080 × 1920 px` (telefon)
  - `assets/screenshot-phone-2-sync-vault.png` — `1080 × 1920 px` (telefon)
  - `assets/screenshot-phone-3-editpass-projectpass.png` — `1080 × 1920 px` (telefon)
  - `assets/screenshot-phone-4-talkpass-remote.png` — `1080 × 1920 px` (telefon)
  - `assets/screenshot-tablet-1-commander.png` — `1920 × 1080 px` (tablet 7"/10")
  - `assets/screenshot-tablet-2-workspace.png` — `1920 × 1080 px` (tablet 7"/10")

---

## 5. Google Play Console — Adatbiztonság (Data Safety) válaszok

| Kérdés a Play Console-ban | Válasz / Beállítás |
|---|---|
| Gyűjt vagy oszt meg felhasználói adatokat az app? | **Igen** *(csak opcionális SkillPass.ID fiók belépéshez: e-mail, név)* |
| Átvitel közben titkosítottak az adatok? | **Igen** *(TLS 1.3 / HTTPS + Iroh QUIC végponttól végpontig titkosítás)* |
| Biztosít adattörlési lehetőséget? | **Igen** — URL: `https://superskiller.com/privacy#account-deletion` |
| Személyes adatok kategóriái | **Személyes adatok → Név, E-mail cím** *(csak fiók-hitelesítés, alkalmazásfunkciókhoz; NEM reklámra, NEM továbbadva harmadik félnek)* |
| Helyi fájlok / USB / felvételek | A készüléken tárolt fájlok és az offline CPU hangdiktálás (Whisper) lokálisan maradnak a felhasználó eszközén vagy általa választott P2P/S3 célponton. |
| Hirdetési SDK / Analytics | **Nincs** (`AdMob`, `Firebase Analytics`, tracking SDK nincs az alkalmazásban) |

---

## 6. Érzékeny Android engedélyek indoklása (App Content → Permissions Declaration)

A `AndroidManifest.xml` alábbi engedélyeit kérheti felülvizsgálatra a Google Play csapata:

1. **`MANAGE_EXTERNAL_STORAGE` (All Files Access)**
   - **Kategória:** *Core file management app (Alapvető fájlkezelő alkalmazás)*
   - **Indoklás (EN a Play Console űrlaphoz):** *"SkillPass Space is a dual-pane file manager, encrypted P2P folder synchronization client, and IDE. Its core functionality requires browsing, copying (BLAKE3 verified SafeCopy), moving, renaming, and synchronizing user-selected folders across internal storage and external USB-OTG/SD drives without MediaStore file-type restrictions."*
   - **Videó-demó tipp reviewhoz:** rövid 20 mp-es képernyővideó az app megnyitásáról, a belső tárhely + USB meghajtó tallózásáról és két mappa közti másolásról.
2. **`RECORD_AUDIO` & `MODIFY_AUDIO_SETTINGS`**
   - **Indoklás:** TalkPass WebRTC hang-/videohívások és az opcionális, teljesen helyi CPU-n futó hangdiktálás (`Whisper` ONNX) használja kizárólag felhasználói indításra.
3. **`CAMERA`**
   - **Indoklás:** TalkPass videóhívások közben használja kizárólag a felhasználó beleegyezésével.
