# SkillPass Space — Változásnapló / Changelog

Minden új verzió külön kiadásként jelenik meg szekvenciális verziószámmal (`v2.0.1`, `v2.0.2`, `v2.0.3`, ...), így a *Beállítások → Frissítések* fülön bármikor áttekinthető a fejlesztési történet és egy kattintással visszaállhatsz egy korábbi verzióra.

---

## [2.0.1] - 2026-12-05

### Verziózás & Támogatás / Clean Versioning & Support
- **Tiszta, növekvő verziószámozás (`v2.0.1` → `v2.0.2`, ...):** az `alpha.x` utótag helyett egyértelmű, sorban növekvő verziószámokkal jelennek meg a kiadások (`v2.0.1`, majd `v2.0.2`, stb.).
- **Fiókalapú támogatás & hibajegy:** bejelentkezett SkillPass.ID felhasználóként közvetlen privát hibajegy nyitható a [skillpass.id/hu/account/tickets/add](https://skillpass.id/hu/account/tickets/add) oldalon (automatikusan vágólapra másolt diagnosztikával); belépés nélkül GitHub visszajelzés / issue érhető el.

### Felületi javítások / UI Fixes
- **Fájlinformációk & Új fájl párbeszédablakok:** pótolva a hiányzó `.modal-card`, `.modal-md`, `.modal-body` és `.btn-xs` stílusokat, így átlátszó dobozok helyett tiszta, olvasható, kártyázott kimenetet kapnak.
- **Súgó & Gyorsbillentyűk ablak:** a fülgombok egységes `.btn-sm` / `.btn-sm.primary` megjelenést kaptak macOS-en és Windows-on is, az ablak alján közvetlen hibajegy/visszajelzés gombbal.

---

## [2.0.0-alpha.2] - 2026-12-05

### Javítások Windows-on / Windows Native Fixes
- **Felugró DOS / PowerShell ablakok teljes megszüntetése:** az automatikus indítás (`autostart`), a Windows Hitelesítőadat-kezelő (`CredReadW` / `CredWriteW` / `CredDeleteW`), valamint a böngészőnyitás (`ShellExecuteW`) közvetlen natív Win32 rendszerhívásokra állt át (`advapi32.dll`, `shell32.dll`), így induláskor és bejelentkezéskor többé egyetlen háttér-parancssori ablak sem villan fel.
- **Meghajtóleltár gyorsítótár:** a DrivePass hardver-lekérdezése 60 másodperces gyorsítótárat és csendes `stdin`-t használ.
- **Automatikus indítás:** minden kiadás már új verziószámmal jelenik meg, és a Registry-bejegyzés közvetlenül, segédprogram indítása nélkül frissül.

### Verziókövetés, Kiadási Jegyzetek & Visszaállás / Versioning & Rollback
- **Szekvenciális verziózás és `CHANGELOG.md`:** a korábbi `v2.0.0-alpha.1` kiadás érintetlen marad visszaállási célpontként.
- **Formázott kiadási jegyzetek:** a *Beállítások → Frissítések* fül tisztán formázott Markdown nézetet jelenít meg széteső nyers táblázatok és hosszú linkek nélkül, dátummal és állapottal (`Jelenlegi` / `Új kiadás` / `Korábbi verzió`).
- **Egykattintásos frissítés és visszaállás:** minden kiadásnál közvetlen, az aktuális operációs rendszerhez illesztett telepítő letöltés / **Visszaállás erre a verzióra** gomb érhető el (`.exe`, `.dmg`, `.apk`, `.AppImage`, `.deb`).

### Felület, Súgó & Ablakméretek / UI, Help & Responsive Layouts
- **Újratervezett Súgó & Gyorsbillentyűk ablak:** külön fülek a *Gyakori kérdések (FAQ)* és a *Gyorsbillentyűk* között, egységes görgetéssel (dupla belső görgetősáv nélkül), kétoszlopos elrendezéssel és frissített billentyűkombinációkkal (`F1`–`F8`, `⌘`/`Ctrl` felismerés).
- **Reszponzív ablakkezelés:** finomhangolt modálmagasságok (`dvh`) és panel-töréspontok kisebb kijelzőkhöz (`900px`–`1366px`, `720px` magasság és mobil).

---

## [2.0.0-alpha.1] - 2026-12-04

### Újdonságok / Initial Unified Release
- **FilePass kétpaneles fájlkezelő:** másolás és áthelyezés átnevezéssel, tab másolása a másik panelbe, Lista / Kompakt / Rács előnézeti nézetek, fájlnév és méret vágólapra másolása, OS-függő `⌘`/`Ctrl` gyorsbillentyűk.
- **DocPass Pro IDE & Előnézetek:** natív kép-, PDF-, videó- és hangelőnézet (HTTP `Range` streameléssel), GitHub-stílusú Markdown táblázat/feladatlista szerkesztő eszköztárral, CSV szivárványszínezés, IDE sorszámozás, keresés, automatikus piszkozatmentés, nem mentett kilépési védelem, Git verziókövetés és Markdown Tudásbázis panel.
- **SafeCopy, Mappa-összehasonlítás & 2-irányú szinkron:** folytatható SQLite átviteli sor 4 MiB ellenőrzőpontokkal, átviteli napló és rugalmas mappa-szinkron.
- **DrivePass Meghajtóleltár:** hardveres azonosítás külső és belső meghajtókhoz, Top 50 legnagyobb fájl/mappa statisztika, változásnapló, megosztási jogosultságok és opcionális felhős leltármentés.
- **SkillPass.ID & Többprofilos bejelentkezés:** Chrome-stílusú fejléc fiókváltó, értesítések, több helyi profil gyors váltással és felhős app-konfig szinkronnal.
- **Egykattintásos telepítők & Android mobil UI:** aláírt `.apk` + Android App Links (`app.skillpass.space`), Windows `.exe` NSIS telepítő, macOS `.dmg` (Apple Silicon & Intel) és Linux `.AppImage`/`.deb`.
