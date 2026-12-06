# Adatvédelmi tájékoztató (Privacy Policy) — SuperSkiller.com ZRt. / SkillPass Space

**Hatályos:** 2026. december 6-tól · **Publikációs URL:** `https://superskiller.com/privacy`

---

## 1. Adatkezelő adatai
- **Cégnév:** SuperSkiller.com ZRt.
- **Székhely:** 1054 Budapest, Szabadság tér 7., Magyarország
- **Cégjegyzékszám:** 01-10-048848
- **Adószám:** 25561942-2-41
- **Képviselő:** Kerek István
- **Kapcsolat / Adatvédelem:** `support@skillpass.id` · https://superskiller.com/support
- **Kapcsolódó ökoszisztéma-szabályzatok:** [skillpass.id/hu/adatvedelem](https://skillpass.id/hu/adatvedelem) · [skillpass.id/hu/impresszum](https://skillpass.id/hu/impresszum)

## 2. Milyen adatokat kezel a SkillPass Space alkalmazás?
A SkillPass Space „**local-first**” szemléletű: a készülékeden vagy külső USB/SD meghajtóidon tárolt fájlok tartalmához alapértelmezés szerint **nem** férünk hozzá központi szervereinken.

1. **SkillPass.ID fiók- és hitelesítési adatok (csak opcionális bejelentkezés esetén):**
   - Név, e-mail cím, felhasználói azonosító (`sub`), OIDC/PKCE munkamenet-tokenek (az eszköz biztonságos kulcstartójában tárolva: Android Keystore, Apple Keychain, Windows PasswordVault).
2. **Helyi fájlok és P2P szinkron (`FilePass`, `P2P Sync`, `EditPass`):**
   - A fájlok a helyi eszközön maradnak, vagy közvetlen, végponttól végpontig titkosított (`Iroh QUIC`) csatornán mozognak a saját eszközeid/meghívott partnereid között. Opcionális felhőtárhely (`SkillPass.space` / S3) kizárólag kifejezett felhasználói bekapcsolás esetén használatos.
3. **Készülék-engedélyek indoklása (Android / mobil):**
   - **`MANAGE_EXTERNAL_STORAGE` / Tárhely-hozzáférés:** kétpaneles fájlkezelőhöz, BLAKE3 SafeCopy másoláshoz/áthelyezéshez és külső USB-OTG / SD meghajtók eléréséhez szükséges.
   - **`RECORD_AUDIO` és `MODIFY_AUDIO_SETTINGS`:** kizárólag a TalkPass WebRTC hívásokhoz és a teljes egészében **eszközön (helyi CPU-n) futó** Whisper hangdiktáláshoz használatos; a diktálási hanganyagot nem küldjük harmadik fél AI-felhőjébe.
   - **`CAMERA`:** kizárólag a TalkPass videóhívások során, felhasználói engedéllyel aktív.
4. **Támogatási hibajegyek és e-mailek:**
   - A `support@skillpass.id` címre vagy a hibajegy-rendszeren (`https://skillpass.id/hu/account/tickets/add`) beküldött adatok kizárólag a hibaelhárítás céljából kerülnek feldolgozásra.
5. **Nincs reklám- vagy viselkedéskövető SDK:**
   - Az alkalmazás **nem** tartalmaz hirdetési SDK-t, nem értékesít személyes adatot, és nem végez harmadik feles profilozást.

## 3. Adatfeldolgozók
- **Képes Art Stúdió Kft.** (infrastruktúra, üzemeltetés, fejlesztés)
- **Everengine Kft.** (rendszerüzemeltetés, szoftverfejlesztés)

## 4. Adatmegőrzési idő és biztonság
- Fiókadatok a fiók fennállásáig vagy törlési kérelemig kerülnek megőrzésre.
- A hálózati kommunikáció TLS 1.3 és végponttól végpontig titkosított QUIC csatornán zajlik; a Vault kulcstartó Argon2id + ChaCha20-Poly1305 titkosítást használ.

## 5. Fiók- és adattörlés kérelmezése {#account-deletion}
A felhasználó bármikor kérheti SkillPass.ID fiókja és kapcsolódó szerveroldali adatai végleges törlését:
1. **Online:** bejelentkezve a [skillpass.id/hu/account](https://skillpass.id/hu/account) fiókkezelő felületén vagy hibajegyben: [skillpass.id/hu/account/tickets/add](https://skillpass.id/hu/account/tickets/add).
2. **E-mailben:** küldj „*Fióktörlési kérelem / Account Deletion*” tárgyú levelet a regisztrált e-mail címedről a `support@skillpass.id` címre.
3. **Határidő:** a kérelmet legfeljebb **30 napon belül** teljesítjük; a helyi készülékeden tárolt fájlokat az alkalmazás eltávolításával (`uninstall`) vagy a lokális tároló törlésével tudod megszüntetni.

## 6. Érintetti jogok és jogorvoslat (GDPR)
Az EU 2016/679 rendelete (GDPR) alapján kérelmezheted személyes adataidhoz való hozzáférést, helyesbítését, törlését, kezelésük korlátozását, az adathordozhatóságot, illetve tiltakozhatsz az adatkezelés ellen a `support@skillpass.id` címen.
- **Felügyeleti hatóság:** Nemzeti Adatvédelmi és Információszabadság Hatóság (NAIH), 1055 Budapest, Falk Miksa utca 9-11., [naih.hu](https://naih.hu), `ugyfelszolgalat@naih.hu`.

---

## English Summary — Privacy Policy (`SkillPass Space`)
- **Data Controller:** SuperSkiller.com ZRt., 1054 Budapest, Szabadság tér 7., Hungary (Tax ID: `25561942-2-41`, Reg: `01-10-048848`, Representative: Kerek István). Contact: `support@skillpass.id`.
- **Processors:** Képes Art Stúdió Kft., Everengine Kft.
- **Local-First & Zero Ad SDKs:** SkillPass Space contains **no advertising or third-party tracking SDKs**. Files managed in FilePass, DrivePass, EditPass, and offline CPU Whisper dictation stay on your device or your explicitly chosen encrypted P2P/S3 peers.
- **Account Data:** Only name, email, and OIDC/PKCE authentication tokens are processed when signing in via SkillPass.ID. All network traffic is encrypted in transit (TLS 1.3 / QUIC E2E).
- **Account & Data Deletion:** Request full account deletion anytime via [skillpass.id/hu/account](https://skillpass.id/hu/account) or by emailing `support@skillpass.id` (processed within 30 days).
