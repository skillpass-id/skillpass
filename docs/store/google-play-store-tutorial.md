# Google Play Console (Android) — Teljes Beállítási és Beküldési Útmutató

Ez a kézikönyv lépésről lépésre bemutatja a **Google Play Console** céges/szervezeti fiók beállítását, az állandó aláíró kulcs és `.aab` CI build előkészítését, valamint az összes nyilatkozat és az éles kiadás beküldését a teljes felület képernyőképeivel.

---

## 1. Szervezeti Fiók és Állandó Upload Keystore (`.p12` / `.jks`)

1. Regisztrálj **Szervezeti (*Organization*)** fiókként a Google Play Console-ban (céges D-U-N-S ellenőrzéssel). Előnye, hogy **nincs 12 teszteres / 14 napos zárt teszt kötelezettség** éles publikálás előtt!

![Google Play Console nyitóoldal](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796759054608_1839f259.jpg)

2. **Állandó Android Upload Keystore létrehozása:**
   - A Google Play Store megköveteli, hogy minden frissítés **ugyanazzal az Upload Keystore-ral** legyen aláírva.
   - Hozz létre egy 2048 bites RSA kulcspárt PKCS12 formátumban (pl. `~/.config/skillpass/android-upload-keystore.p12`), és **mentse el a céges trezorba a fájlt és a jelszót is**.
3. **GitHub Actions CI Secrets + `.aab` fordítás (`.github/workflows/release.yml`):**
   - Állítsd be a repódban a 4 secretet:
     - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASS`, `ANDROID_KEY_PASS`
   - A workflow `npx tauri android build --aab --target aarch64` paranccsal előállítja az `.aab` csomagot, majd `jarsigner`-rel aláírja az állandó kulccsal.

---

## 2. Új Alkalmazás Létrehozása

Kattints a **`+ Alkalmazás létrehozása`** gombra:
- **Alkalmazás neve:** `SkillPass Space` *(max. 30 karakter)*
- **Csomagnév (*Package name*):** **`space.skillpass.desktop`**
  > [!CAUTION]
  > A Csomagnévnek karakterre pontosan meg kell egyeznie a `tauri.conf.json` `identifier` mezőjével (`space.skillpass.desktop`), különben a Play Console elutasítja a `.aab` fájlt!
- **Alapértelmezett nyelv:** `magyar – hu-HU`
- **Típus:** `Alkalmazás` · **Ingyenes**

![Alkalmazás létrehozása — Név és Csomagnév](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796761516227_3874adcb.jpg)

Görgess le, pipáld be mindhárom nyilatkozatot (**Fejlesztői programszabályzat**, **Play App Signing**, **USA exporttörvények**), majd kattints az **`Alkalmazás létrehozása`** gombra.

![Alkalmazás létrehozása — Nyilatkozatok](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796761568731_f1bcaa76.jpg)

Ezután megjelenik az alkalmazás **Irányítópultja**, ahol az **Az alkalmazás beállítása** blokkban kell végigmenni az összes kötelező nyilatkozaton.

![Alkalmazás Irányítópult](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796761609229_54795361.jpg)

---

## 3. Alkalmazástartalom (*App Content*) Nyilatkozatok

### 3.1 Adatvédelmi irányelvek
- Adj meg egy nyilvánosan elérhető HTTPS URL-t (pl. `https://superskiller.com/privacy`).

### 3.2 Bejelentkezési adatok (*App access*)
- Ha az appban van fiókbejelentkezés (pl. `SkillPass.ID` OAuth), válaszd az **`Igen`** opciót, és adj meg egy **működő tesztfiókot** (e-mail + jelszó + rövid angol utasítás), hogy a Google ellenőre beléphessen.

![Bejelentkezési adatok nyilatkozat](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796761741749_7ceaa63a.jpg)

### 3.3 Hirdetések
- Ha az aktuális verzióban nincs reklám SDK, válaszd: **`Nem, az alkalmazásom nem tartalmaz hirdetéseket`** (később bármikor átállítható).

![Hirdetések nyilatkozat](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796762089873_3459b560.jpg)

### 3.4 Tartalombesorolások (IARC kérdőív)
1. **Kategória:** Válaszd a **`Minden egyéb alkalmazástípus`** opciót (segédprogramok, fájlkezelők, eszközök).

![Tartalombesorolás — Kategória](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796762152996_7a56d287.jpg)

2. **Kérdőív — Felhasználói tartalommegosztás:** Ha van csapatkommunikáció/fájlmegosztás (TalkPass/SharePass), jelöld az `Igen`-t az interakcióra, de hangsúlyozd, hogy **nem elsődleges közösségi média feed (`Nem`)**, van jelentési lehetőség (`Igen`), és **csak meghívott ismerősökre korlátozható (`Igen`)**.

![Tartalombesorolás — Felhasználói tartalommegosztás](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796762208371_cb4dcfe6.jpg)

3. **Online tartalom, Korhatáros termékek, Vegyes:** Minden egyéb kérdésre **`Nem`**.

![Tartalombesorolás — Vegyes kérdések](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796762340930_2a784b40.jpg)

4. **Összegzés:** Eredmény: **PEGI 3 / Korhatár nélküli / USK 0** → **Mentés**.

![Tartalombesorolás — Összegzés](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796762466917_dc19ad7a.jpg)

### 3.5 Célközönség és tartalom
- Jelöld be: **`18 éves vagy idősebb`** (a kiskorú-korlátozást hagyd üresen), majd a gyermekek érdeklődésére vonatkozó kérdésnél válaszd a **`Nem`**-et.

![Célközönség és tartalom](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796762540181_58ee001a.jpg)

### 3.6 Adatbiztonság (*Data Safety*)
1. **Adatgyűjtés és biztonság:** `Igen` (gyűjt adatot), `Igen` (titkosított átvitel), **`OAuth`** fióklétrehozás, és **`Igen`** az adattörlési URL-re (`https://superskiller.com/privacy#account-deletion`).

![Adatbiztonság — Fióklétrehozás és titkosítás](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796762685655_c1d41697.jpg)

2. **Adattípusok:** Csak a **Személyes adatok → `Név` és `E-mail-cím`** jelölendő (a helyi/P2P fájlok a felhasználó eszközén maradnak, nem a fejlesztői szerveren gyűjtött adatok).
   - Mindkettőnél: csak **`Gyűjtött`** (NEM *Megosztott*), opcionális (*a felhasználó dönthet róla*), cél: *Alkalmazásfunkciók* + *Fiókkezelés*.

![Adatbiztonság — Adattípusok](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796762759661_daa5cdc7.jpg)

### 3.7 További nyilatkozatok (*App Content* áttekintő)
Töltsd ki sorban az alábbi nyilatkozatokat (**Nem / Nem biztosít ilyen funkciót** — illetve Kereskedői állapotnál **Igen**):
- **Hirdetésazonosító:** `Nem`
- **Egészséggel kapcsolatos alkalmazások:** `Nem nyújt egészségügyi funkciót`
- **Pénzügyi funkciók:** `Nem biztosít pénzügyi funkciót`
- **Kormányzati alkalmazások:** `Nem`
- **Kereskedői állapot és ÁSZF:** `Igen` (céges fióknál) + ÁSZF URL (`https://superskiller.com/terms`)

![Alkalmazástartalom áttekintő](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796763934889_e475513e.jpg)

---

## 4. Áruház Beállításai & Alapértelmezett Áruházi Adatlap

1. **Áruház beállításai (`store-settings`):**
   - **Kategória:** **`Irodai alkalmazások`** (*Productivity*)
   - **Címkék:** pl. `Fájlkezelő`, `Felhőtárhely`, `Csapatmunka`, `Projektkezelés`, `Kódszerkesztő`
   - **Kapcsolattartás:** E-mail (`support@superskiller.com`), Telefonszám, Webhely (`https://skillpass.space`)

![Áruház beállításai](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796764167315_9a6d05eb.jpg)

2. **Alapértelmezett áruházi adatlap (`store-listings/default`):**
   - Másold be a rövid (`max. 80 kar.`) és teljes (`max. 4000 kar.`) leírást magyarul (`hu-HU`) és angolul (`en-US`).
   - Töltsd fel az ikont (`512×512 px`), a kiemelt grafikát (`1024×500 px`), valamint a telefon és tablet képernyőképeket.

![Alapértelmezett áruházi adatlap](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796764643428_c487a617.jpg)

3. **Felülvizsgálat → AI tartalom nyilatkozat:** Valódi képernyőképeknél válaszd a **`Ne címkézd meg a tartalmi elemeket`** opciót → **`Mentés`**.

![AI tartalom nyilatkozat](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796765029976_aaff021a.jpg)

---

## 5. Éles Kiadás Létrehozása, `.aab` Feltöltés & Beküldés

1. Az Irányítópulton (minden beállítás teljesítése után feloldódik) vagy a bal oldali **Tesztelés és kiadás → Éles verzió** menüben kattints az **`Új kiadás létrehozása`** gombra.
2. Fogadd el a **Play App Signing**-ot (*Folytatás*), majd töltsd fel a GitHub Release-ből letöltött **`SkillPass-Space-Android-arm64.aab`** fájlt, és add meg a `<hu-HU>` / `<en-US>` kibocsátási megjegyzéseket.
3. **Országok/régiók hozzáadása** + **Bizalmas alkalmazásengedélyek (`MANAGE_EXTERNAL_STORAGE`):**

![Éles kiadás ellenőrzési lépés](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796765428936_2515c21e.jpg)

4. **„Hozzáférés minden fájlhoz” engedély indoklása (`MANAGE_EXTERNAL_STORAGE`):**
   - Jelöld be: ✅ **`Alapvető funkciók`**
   - Írd le világosan angolul a fő fájlkezelő/szinkron funkciót, és a **Műszaki ok** mezőben indokold meg, miért nem elégséges a `MediaStore` és a `Storage Access Framework (SAF)` (pl. tetszőleges fejlesztői mappák, rejtett fájlok, USB-OTG/SD meghajtók és háttér-P2P szinkron miatt).

![Hozzáférés minden fájlhoz engedély nyilatkozat](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796765592569_7e5190e1.jpg)

5. **Végső beküldés:** Visszalépve az Éles kiadásnál aktív lesz a **`Mentés`** gomb, ami átvisz a **Közzétételi áttekintő** oldalra — itt kattints a **`Módosítások elküldése felülvizsgálatra`** gombra!

![Közzétételi áttekintő — elküldés](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796765750975_bdd6d0d0.jpg)

6. A beküldés után a módosítások átkerülnek a **`Felülvizsgálat alatt álló módosítások`** listába — sikeres ellenőrzés után automatikusan vagy az általad választott ütemezéssel megjelenik az alkalmazás a Google Play Áruházban.

![Felülvizsgálat alatt álló módosítások](/Users/everengine/.gemini/antigravity/brain/d2a77d68-e459-4146-b355-e64dfcafa617/.user_uploaded/media_1796765793002_38469efc.jpg)
