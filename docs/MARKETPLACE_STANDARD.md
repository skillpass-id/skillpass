# SuperSkiller & SkillPass Space Marketplace — Rendszerleírás, Minőségbiztosítási (QA) és Zero-Trust Biztonsági Standard (v1.0)

Ez a dokumentum rögzíti a **`github.com/superskiller`** szervezet alá szervezett moduláris **SkillPass Space Marketplace** ökoszisztéma felépítését, az on-demand csomagbetöltés szabályait, a **5 kapus Minőségbiztosítási (QA) Standardot**, valamint az **adatlopás-elleni (Anti-Exfiltration) és jogosultsági (RBAC) Biztonsági Standardot**.

---

## 1. Ökoszisztéma-architektúra (`github.com/superskiller`)

Az alap alkalmazás (*host shell*) könnyű és gyors marad: **egyetlen Marketplace-alkalmazást sem töltünk le előre** a binárisba. Minden alapp, widget, munkatér-sablon, adatforrás-csatlakozó, AI modell és adatbázis **önálló GitHub repóból** (vagy aláírt csomagtárból), igény szerint (*on-demand*) töltődik be:

| Réteg / Repó | Szerepkör |
| :--- | :--- |
| `superskiller/skillpass-id` | OIDC / PKCE hitelesítés, szervezeti identitás, eszközlisták és jogosultsági jogcímek. |
| `superskiller/skillpass-space` | A vékony központi munkatér-shell (Felső sáv, Munkatér-sáv, Gyorsvezérlő, Tárhely, P2P & Vault). |
| `superskiller/filepass` | Végponttól végpontig titkosított Iroh QUIC P2P fájlszinkron és SafeCopy BLAKE3 motor. |
| `superskiller/marketplace-registry` | Aláírt index (`index.json`) az ellenőrzött belső és külső partner csomagokról. |
| `superskiller/app-*` / Külső partner repók | Külön karbantartható alappok és widgetek (pl. `screenpass`, `clippass`, `notespass`, partner CRM/ERP modulok). |

### Marketplace Kategóriák (6 egységes típus)
1. **Appok (`app`)**: Teljes képernyős vagy külön ablakba kiemelhető alkalmazások (pl. ScreenPass, ClipPass, ProjectPass, külső partner modulok).
2. **Widgetek (`widget`)**: A felső munkatér-sávban vagy a ClipPass gyorsvezérlőben futó kompakt állapot- és műveleti elemek.
3. **Munkaterek (`workspace`)**: Megosztható és publikálható munkatér-csomagok — tartalmazzák a munkatér beállításait, telepített appjait/widgeteit, szerepköreit, **és opcionálisan a csatolt védett adatforrás- és adatbázis-sémákat** (titkos kulcsok nélkül!).
4. **Adatforrások (`datasource`)**: Csatlakoztatható vállalati vagy tanuló adatforrások (helyi mappa, REST API, vállalati tudásbázis, webhook).
5. **Modellek (`model`)**: Helyben vagy fürtön futtatható AI modellek (MLX, Ollama, GGUF, Diffusers, Whisper).
6. **Adatbázisok (`database`)**: Előre strukturált SQLite, PostgreSQL vagy Vektor/RAG adatbázis-sémák és indexek.

---

## 2. Csomagformátum és Manifest Szabvány (`skillpass-plugin.json`)

Minden Marketplace elem kötelezően tartalmazza a gyökérkönyvtárban a `skillpass-plugin.json` fájlt (formális séma: `docs/MARKETPLACE_MANIFEST_SCHEMA.json`):

- **`id` + `kind` + `version`**: Egyedi azonosító (`reverse-dns` vagy kebab-case), kategória és SemVer verzió (`MAJOR.MINOR.PATCH`).
- **`repository`**: A forrás GitHub repó URL-je (`https://github.com/superskiller/...` vagy külső partner repó).
- **`permissions[]` (Least Privilege)**: Minden kért jogosultságot előre deklarálni kell (pl. `vfs:read`, `clipboard:read`, `screen:capture`, `workspace:read`, `datasource:ai_only`). Nem deklarált API-hívás a futtatókörnyezetben blokkolva van.
- **`data_protection` (Adatvédelmi profil)**: Kötelező deklarálni, ha az elem adatforrással vagy adatbázissal dolgozik (`prevent_raw_export`, `encrypted_at_rest`, `ai_inference_only`, `audit_reads`).
- **`integrity`**: `sha256` tartalomlenyomat + Ed25519 kiadói aláírás + `sbom_url`.

---

## 3. Minőségbiztosítási (QA) Standard — Az 5 Kötelező Kapu

Egy külső partner vagy belső csomag csak mind az 5 QA kapu teljesítése után jelenhet meg a Marketplace-ben:

| Kapu | Követelmény | Automatikus / Kézi Ellenőrzés |
| :--- | :--- | :--- |
| **Q1. Funkcionális Stabilitás** | Üres állapotok, hálózati hiba, offline mód és érvénytelen bemenet elegáns kezelése; összeomlás (`panic` / kezeletlen Promise) tilos. | Automatizált egység- és integrációs tesztek (`cargo test` / UI smoke teszt). |
| **Q2. Homogén Desktop & Mobil UI** | Kötelező igazodás a SkillPass Space témaváltozóihoz (Antigravity/Claude Light & VS Code Dark); mobil szélességen (`390px`) nulla vízszintes túlcsordulás vagy gomb-átfedés. | `verify:ui` / mobil layout ellenőrző szkript + billentyűzet és kontraszt (WCAG AA) audit. |
| **Q3. Teljesítmény & Méretkorlát** | Widgetek első betöltése `< 150 ms`, alapértelmezett csomagméretek tömörítve `< 5 MB` (kivéve AI súlyok); memóriaszivárgás és blokkoló főszál-műveletek tiltottak. | Bundle analyzer + teljesítmény-benchmark jelentés. |
| **Q4. Offline-first & Determinisztikus Szinkron** | Helyi elsőbbségű működés; minden tartalmi változás LWW (`updated_at_ms`) vagy CRDT időbélyeggel szinkronizálható, és tiszta `.json` / `.md` exportot támogat (kivéve `prevent_raw_export` zárolt adatok). | Offline körülmények közötti roundtrip teszt és séma visszafelé kompatibilitási ellenőrzés. |
| **Q5. Dokumentáció & Változásnapló** | Magyar és/vagy angol `README.md`, pontos jogosultság-indoklás (*miért kéri az adott engedélyt*) és SemVer `CHANGELOG.md`. | Registry lint és emberi jóváhagyás. |

---

## 4. Zero-Trust Biztonsági & Adatvédelmi Standard (Privacy & Safety First)

### 4.1 Munkatér Jogosultságkezelés (Workspace RBAC)
A munkaterületeken belül a kollégák hozzáférése pontosan testreszabható — akár **egyedi lebutított mini-alkalmazásként**:
- **Szerepkörök**:
  - `owner` (Tulajdonos): Teljes jogosultság, Marketplace publikálás, kulcsok és adatforrások kezelése.
  - `admin` (Adminisztrátor): Tagok és munkatér appok kezelése.
  - `editor` (Szerkesztő): Tartalom létrehozása/módosítása az engedélyezett appokon belül.
  - `viewer` (Megtekintő): Csak olvasás; nincs export vagy megosztás.
  - `restricted_app` (Korlátozott App-mód): A felhasználó kizárólag a számára kijelölt `allowed_apps[]` és `allowed_widgets[]` listát látja és használhatja ebben a munkatérben (minden más app rejtve van és tiltott).
- **Műveleti kapcsolók tagonként**: `can_export`, `can_share`, `can_manage_data_sources`.

### 4.2 Védett Adatforrások & Adatlopás-Elleni Védelem (Anti-Exfiltration)
A munkaterekhez csatolt adatforrások és tanuló/vállalati adatbázisok adatait a rendszer alapértelmezésben **ellopás elleni védelemmel** látja el:
1. **`prevent_raw_export` (Nyers export és tömeges letöltés tiltása)**: A csatolt adatforrás nyers táblázatai/fájljai nem másolhatók ki tömegesen külső vágólapra, `.csv`-be vagy Marketplace csomagba.
2. **`encrypted_at_rest` (Argon2id + ChaCha20Poly1305)**: Minden érzékeny hitelesítő adat és helyi adatbázis kizárólag a SkillPass Vault DEK kulcsával titkosítva tárolódik.
3. **`ai_inference_only` (Csak AI / RAG feldolgozás)**: A tanuló adatbázist az agentek és modellek használhatják kontextusnak vagy válaszadáshoz, de a nyers rekordok nem jeleníthetők meg listában vagy külső partner API felé.
4. **`watermark_queries` (Vízjelezés)**: Minden lekérdezett kimenet vagy riport tartalmazza a felhasználó (`SkillPass.ID sub`), munkatér és időbélyeg nyomát.
5. **`audit_reads` (Olvasási audit napló)**: Minden adatforrás-hozzáférés, export-kísérlet és jogosultságváltás visszakereshetően naplózódik.
6. **Marketplace Munkatér Publikálás Szabálya**: Amikor egy munkateret publikálunk vagy megosztunk a Marketplace-ben, a rendszer **automatikusan eltávolít minden titkos kulcsot, hozzáférési tokent és felhasználói PII adatot**, és kizárólag a munkatér szerkezetét, engedélyezett moduljait, valamint az adatforrások anonimizált sémáját exportálja.

### 4.3 Supply-Chain & Futásidejű Biztonság
- **Nincs dinamikus `eval()` / távoli nem aláírt kódvégrehajtás**: Külső partner UI modulok csak szigorú CSP + Origin + jogosultsági hídon (*Capability Proxy*) keresztül kommunikálhatnak a helyi `skillpass-daemon`-nal.
- **Útvonal-bejárás (Path Traversal / Zip-Slip) tilalma**: Minden fájlrendszeri mentés és kicsomagolás kanonikus útvonal-ellenőrzéssel védett.
- **Tanúsítási szintek (Trust Tiers)**:
  - **Tier 2 — `Core Certified`**: A `github.com/superskiller` csapat által karbantartott, teljes kriptográfiai aláírással és regressziós CI-vel ellátott alapmodulok.
  - **Tier 1 — `Verified Partner`**: Auditált külső partner appok/widgetek/munkaterek, Ed25519 aláírással és ellenőrzött jogosultsági profillal.
  - **Tier 0 — `Community`**: Nyílt közösségi repók; telepítés előtt kötelező figyelmeztetés és szigorú sandbox (`prevent_raw_export` kényszerítve).

## 5. `<Domain>Pass` Moduláris App-elnevezési és Újrafelhasználhatósági Szabvány (`CopyPass`, `ScreenPass`, `ClipPass`)
- **Névformátum**: Minden önálló, más projektekbe is beágyazható modul neve egységesen **`<Funkció>Pass`** alakú (pl. `CopyPass`, `EditPass`, `ScreenPass`, `ClipPass`, `NotesPass`, `AutoPass`, `CloudPass`, `QueuePass`, `ModellPass`, `TalkPass`, `RemotePass`, `DrivePass`).
- **3 megjelenési mód (`presentation`)**: Minden új `*Pass` komponens kötelezően támogatja a `app` (beágyazott SkillPass fül), `modal` (gyors dialógus F5/F6/parancsokhoz, „Külön ablak” és „Letétel alulra” gombokkal) és `popout` (`?app=<id>` külön asztali ablak / független belépési pont) módot.
- **`@skillpass/pass-sdk` réteg (`apps/commander-ui/src/pass-sdk/`)**:
  - **Deklaratív manifeszt regiszter (`manifest.ts` — `PASS_MODULE_REGISTRY`)**: Központi `SpaceAppId` metaadat-leírók (név, mobil címke, jogosultságok, popout/intent támogatás).
  - **Absztrakt Host Bridge (`hostBridge.ts` — `PassHostBridge`, `<PassHostProvider>`)**: Leválasztja a `*Pass` UI-t a közvetlen daemon/HTTP hívásokról, így külső alkalmazásokba, önálló ablakokba vagy tesztkörnyezetekbe is beilleszthető.
  - **Újrahasználható UI primitívek**: `PassWindowShell` (fejléc, fülek, popout/dock/bezárás), `CapacityPlannerList` (kumulatív zöld/piros kapacitás-tervező) és `TransferPresetBar` (menthető műveleti sablonok).
- **Generikus OS Intent & Önálló CLI**:
  - Az OS URL-séma és jobbklikk-továbbító (`dispatch_pass_intent` + `/api/pass/inbox/{app_id}`) minden `PASS_MODULE_REGISTRY` modult elér `space.skillpass.desktop://<modul>?action=...&source=...&dest=...` formátumban.
  - Az önálló `copypass` CLI bináris (`crates/copypass-cli`) közvetlenül a `filepass-transfer` motoron futtat `plan`, `copy` és `move` műveleteket terminálból, scriptekből vagy AI agentekből.
