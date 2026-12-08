# Apple Developer & App Store Connect — Teljes Regisztrációs, Aláírási és Beküldési Útmutató

Ez az útmutató végigvezet az **Apple Developer Program** (céges/szervezeti fiók) beállításán, a macOS asztali alkalmazás hivatalos aláírásán és notarizálásán (`Developer ID Application`), valamint az **iOS / Mac App Store** (`Apple Distribution` + TestFlight + App Store Connect) beküldésén.

> [!IMPORTANT]
> Céges terjesztésnél két külön Apple tanúsítványtípus létezik:
> - **`Developer ID Application`**: Közvetlen webes / GitHub Release `.dmg` és `.app` letöltéshez (ez tünteti el a Gatekeeper tiltást és őrzi meg a macOS TCC engedélyeket frissítéskor).
> - **`Apple Distribution`**: Kizárólag az **App Store Connect** (iPhone / iPad / TestFlight és Mac App Store) feltöltésekhez.

---

## 1. Apple Developer Fiók (Céges / Szervezeti Alapok)

1. Regisztrálj szervezeti (*Organization*) fiókként a `developer.apple.com` oldalon (D-U-N-S szám + cégadatok hitelesítése).
2. A fiók jóváhagyása után az [Apple Developer Account](https://developer.apple.com/account) főoldalon megjelenik a céged neve és a **Team ID** (pl. `NQG7CKDZK9`), alatta pedig két fő terület:
   - **App Store Connect** — alkalmazások létrehozása, metaadatok, TestFlight és áruházi beküldés.
   - **Certificates, Identifiers & Profiles** — kódaláíró tanúsítványok, Bundle ID-k és profilok kezelése.
3. **Megújítási bankkártya:** A felső figyelmeztetésnél (*Add card*) érdemes bankkártyát társítani az automatikus éves megújításhoz, hogy a tanúsítványok ne járjanak le.

![Apple Developer Account főoldal](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796759028728_bb0c0f4b.jpg)

---

## 2. Tanúsítványkérő Fájl (CSR) Létrehozása a Mac-en

Mielőtt bármilyen tanúsítványt kiállítasz az Apple portálon, létre kell hoznod egy CSR (*Certificate Signing Request*) fájlt a saját Mac-eden, hogy a privát kulcs biztonságban a gépeden maradjon.

1. Nyisd meg a **Kulcskarika-elérés** (*Keychain Access*) alkalmazást, és bal oldalt válaszd a **bejelentkezési** (*login*) kulcskarikát.
2. A képernyő legtetején lévő menüsorban kattints:
   `Kulcskarika-elérés` → `Tanúsítványasszisztens` → `Tanúsítvány igénylése tanúsítvány-hatóságtól…`
3. Töltsd ki az adatokat pontosan az alábbiak szerint:
   - **Felhasználói e-mail-cím:** a fejlesztői Apple fiókod e-mailje (pl. `developer@superskiller.com`)
   - **Általános név:** felismerhető név (pl. `SuperSkiller MacBook`)
   - **CA e-mail-cím:** **hagyd üresen!**
   - **A kérés:** válaszd a **`Mentve lemezre`** (*Saved to disk*) opciót!
4. Kattints a **Folytatás** gombra, és mentsd el a `.certSigningRequest` fájlt (őrizd meg, mert ugyanazzal a CSR-rel több tanúsítványt is kiállíthatsz!).

![macOS Tanúsítványasszisztens CSR generálás](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796759861217_2cfae9c6.jpg)

---

## 3. `Developer ID Application` Tanúsítvány Kiállítása (Asztali macOS `.dmg` / `.app`)

1. Lépj be a **Certificates, Identifiers & Profiles → Certificates** menübe, és kattints a **`Create a certificate`** (vagy `+`) gombra.

![Apple Developer Certificates oldal](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796759371454_cf72f636.jpg)

2. A listából válaszd a **`Developer ID Application`** opciót (a *Software* szakasz alján), majd kattints a kék **`Continue`** gombra.
   - *(A `Services` szakaszban lévő Push/Wallet/Apple Pay opciókra ehhez nincs szükség.)*

![Create a New Certificate — Developer ID Application kiválasztása](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796759961688_0f66ce11.jpg)

3. Töltsd fel az imént mentett `.certSigningRequest` fájlt → **`Continue`** → **`Download`** (`developerID_application.cer`).
4. **Telepítés a Mac-re:** Kattints duplán a letöltött `.cer` fájlra, és válaszd a **`bejelentkezési`** (*login*) kulcskarikát!
   - **Köztes tanúsítvány (`Developer ID - G2`):** Ha a gépen nincs teljes Xcode telepítve, a `security find-identity -v -p codesigning` csak akkor fogja érvényesnek látni a kulcsot, ha az Apple köztes **`Developer ID - G2`** tanúsítványa (`DeveloperIDG2CA.cer` az Apple *Intermediate Certificates* listájából) is bekerül a `login` kulcskarikába.

### Helyi aláírás és ellenőrzés
```bash
SIGN_ID="Developer ID Application: Cégnév (TEAMID)"
codesign --force --deep --options runtime --timestamp --sign "$SIGN_ID" "/Applications/SkillPass Space.app"
codesign --verify --deep --strict --verbose=2 "/Applications/SkillPass Space.app"
```

---

## 4. `.p12` Export és Automatizált CI Aláírás + Notarizálás (GitHub Actions)

Hogy a GitHub Actions (`.github/workflows/release.yml`) is automatikusan aláírja és **notarizálja** a macOS `.dmg` csomagokat:

1. A **Kulcskarika-elérés** appban nyisd meg a **bejelentkezési** → **Saját tanúsítványok** fület.
2. Jobb klikk a `Developer ID Application: ...` sorra → **Exportálás…** → formátum: **`.p12`** → adj meg egy erős export jelszót.
3. Az `account.apple.com` oldalon (*Sign-In and Security → App-Specific Passwords*) hozz létre egy alkalmazásspecifikus jelszót a notarizáláshoz (`xcrun notarytool`).
4. A GitHub repó **Settings → Secrets and variables → Actions** felületén vedd fel ezt a 6 titkot:
   - `APPLE_CERTIFICATE`: a `.p12` fájl `base64` tartalma (`base64 -i cert.p12 | tr -d '\n'`)
   - `APPLE_CERTIFICATE_PASSWORD`: a `.p12` jelszó
   - `APPLE_SIGNING_IDENTITY`: pl. `Developer ID Application: SuperSkiller.com ... (NQG7CKDZK9)`
   - `APPLE_TEAM_ID`: a 10 karakteres Team ID (pl. `NQG7CKDZK9`)
   - `APPLE_ID`: az Apple Developer belépő e-mail cím
   - `APPLE_PASSWORD`: az App-Specific Password

---

## 5. App Store Connect: iOS (iPhone/iPad) & Mac App Store Beküldés

Ha az **App Store**-ba (TestFlight vagy nyilvános iOS / macOS Store) is beküldöd az alkalmazást:

1. **Bundle Identifier regisztrálása (`Identifiers`):**
   - `Identifiers` → `+` → **App IDs** → **App** → add meg pontosan az alkalmazás azonosítóját (`space.skillpass.desktop`), és pipáld be a szükséges képességeket (pl. *Associated Domains*, ha univerzális deep linket használsz).
2. **`Apple Distribution` tanúsítvány (`Certificates`):**
   - Készíts egy **`Apple Distribution`** tanúsítványt ugyanazzal a CSR fájllal (ez érvényes iOS-re és Mac App Store-ra is; Mac App Store `.pkg` csomaghoz mellé egy `Mac Installer Distribution` is szükséges).
3. **Provisioning Profile (`Profiles`):**
   - Készíts egy **App Store Connect** terjesztési profilt a kiválasztott App ID-hoz és `Apple Distribution` tanúsítványhoz.
4. **App létrehozása az App Store Connectben (`appstoreconnect.apple.com`):**
   - **Apps → `+` → New App**:
     - Platform: iOS / macOS
     - Név: `SkillPass Space`
     - Bundle ID: `space.skillpass.desktop`
     - SKU: pl. `skillpass-space-01`
5. **Kötelező App Store adatok:**
   - **App Privacy (Adatvédelem):** hasonlít a Google Play Data Safety-re (bejelentkezési adatoknál csak név/e-mail a SkillPass.ID-hez, nincs nyomkövetés/reklám).
   - **App Review Information:** **Sign-In Required** bepipálása + teszt `SkillPass.ID` fiókadatok megadása az Apple ellenőreinek!
   - **Privacy Policy URL**, **Support URL**, képernyőképek (iPhone 6.7", iPad 12.9", illetve Mac 1280×800 / 2880×1800) és verzió-információk.
6. **Build feltöltése:**
   - Xcode Organizerrel vagy `xcrun altool` / `xcrun notarytool` / **Transporter** appal töltsd fel a `.ipa` (iOS) vagy `.pkg` (Mac App Store) csomagot.
   - Ha megjelent a build az App Store Connectben, előbb futtathatod **TestFlight**-ban, majd az **App Store** fülön rákattinthatsz az **Add for Review → Submit to App Store Review** gombra.
