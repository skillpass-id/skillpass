import React, { useMemo, useState } from "react";
import { HelpCircle, Keyboard, LifeBuoy, X } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";

interface HelpFaqModalProps {
  onOpenSupport: () => void;
  onClose: () => void;
}

const SHORTCUTS = [
  { key: "F3", hu: "Fájl megtekintése (MD, JSON, kép, kód — ablakos / teljes képernyő)", en: "View file (MD, JSON, image, code — windowed / fullscreen)" },
  { key: "F4", hu: "Szöveg / Markdown / JSON szerkesztése (Ctrl/Cmd+S mentés)", en: "Edit text / Markdown / JSON (Ctrl/Cmd+S to save)" },
  { key: "F5", hu: "Másolás az átellenes panelbe (FilePass SafeCopy motor)", en: "Copy to opposite pane (FilePass SafeCopy engine)" },
  { key: "F6", hu: "Áthelyezés az átellenes panelbe", en: "Move to opposite pane" },
  { key: "F7", hu: "Új mappa létrehozása az aktív panelben", en: "Create new folder in active pane" },
  { key: "F8", hu: "Kijelölt fájlok / mappák törlése", en: "Delete selected files / folders" },
  { key: "Alt+F5", hu: "Becsomagolás ZIP archívumba", en: "Pack selection into ZIP archive" },
  { key: "Alt+F9", hu: "Kiválasztott ZIP / TAR.GZ archívum kicsomagolása", en: "Unpack selected ZIP / TAR.GZ archive" },
  { key: "Tab", hu: "Váltás a bal és jobb panel között", en: "Switch between left and right pane" },
  { key: "Space", hu: "Fájl / mappa kijelölése és lépés lefelé", en: "Select / toggle item and advance cursor" },
  { key: "Enter", hu: "Belépés mappába/archívumba vagy fájl megnyitása", en: "Open directory / archive or view file" },
  { key: "Backspace", hu: "Visszalépés a szülő mappába", en: "Go to parent directory" },
  { key: "Ctrl/Cmd + R", hu: "Aktív panel frissítése", en: "Refresh active pane" },
  { key: "Esc", hu: "Aktív párbeszédablak / néző bezárása", en: "Close active modal or viewer" },
];

const FAQ_ITEMS = [
  {
    qHu: "Mi az az „Utólagos BLAKE3 visszaolvasásos ellenőrzés” és miért lassabb vele a másolás?",
    aHu: "Normál (gyors) másoláskor a FilePass egy lépésben számolja a BLAKE3 ellenőrzőösszeget olvasás közben. Ha bekapcsolod a visszaolvasásos ellenőrzést, írás után újra beolvassa a célfájlt a teljes lemezfelületről — ez dupla I/O időbe telik, ezért csak külső USB/hálózati adathordozónál érdemes bekapcsolni.",
    qEn: "What is Post-Copy BLAKE3 Read-Back Verification?",
    aEn: "During normal fast copy, FilePass computes BLAKE3 hashes on-the-fly while reading. Enabling read-back re-reads the entire written file from the destination volume afterwards to verify byte-level storage integrity (2x disk I/O; recommended mainly for external USB drives).",
  },
  {
    qHu: "Hogyan tudok becsomagolni vagy kicsomagolni egy ZIP fájlt?",
    aHu: "Jelöld ki a fájlokat (vagy állj rá a kurzorral), majd nyomd meg az Alt+F5 gombot (vagy kattints lent a Becsomagol gombra) ZIP létrehozásához. Kicsomagoláshoz válassz ki egy .zip / .tar.gz / .tgz fájlt és nyomd meg az Alt+F9 (Kicsomagol) gombot!",
    qEn: "How do I pack or extract a ZIP archive?",
    aEn: "Select files/folders and press Alt+F5 (or click Pack ZIP) to compress into the opposite pane. Select any .zip / .tar.gz / .tgz file and press Alt+F9 (or click Unpack) to extract safely.",
  },
  {
    qHu: "Hol találom a rejtett fájlokat (.git, .env, .DS_Store)?",
    aHu: "Nyisd meg a Beállítások → Általános fület, és kapcsold be a „Rejtett fájlok (.dotfiles) megjelenítése” kapcsolót. Munkaterületenként automatikusan elmentődik.",
    qEn: "How do I toggle hidden dotfiles (.git, .env)?",
    aEn: "Open Settings → General and toggle 'Show hidden files (.dotfiles)'. The setting persists automatically per workspace.",
  },
  {
    qHu: "Mire jók a Munkaterületek (Workspaces) és a Store?",
    aHu: "Az app.skillpass.id mintájára minden feladathoz külön munkaterületet hozhatsz létre (saját nyitott mappákkal, témával, nyelvvel és Store appokkal/widgetekkel). Az Alkalmazás Store-ban ingyenes bővítményeket és widgeteket tűzhetsz ki.",
    qEn: "How do Workspaces and the App & Widget Store work?",
    aEn: "Following the app.skillpass.id model, each workspace stores its own left/right folder paths, theme, language, and installed Store apps or pinned dashboard widgets.",
  },
  {
    qHu: "Van központi szerver, ami tárolja a fájljaimat?",
    aHu: "Nem! A FilePass kizárólag a saját gépeden futó helyi daemonnal kommunikál 127.0.0.1-en (egyszeri munkamenet-tokennel), és a későbbi eszközök közti szinkron is közvetlen végponttól végpontig titkosított.",
    qEn: "Is any central server storing my files?",
    aEn: "No. FilePass communicates solely with its local daemon on your machine over 127.0.0.1 using a local session token.",
  },
];

export const HelpFaqModal: React.FC<HelpFaqModalProps> = ({
  onOpenSupport,
  onClose,
}) => {
  const { lang, t } = useI18n();
  const isHu = lang === "hu";
  const [query, setQuery] = useState("");

  const filteredFaq = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return FAQ_ITEMS;
    return FAQ_ITEMS.filter((it) => {
      const title = (isHu ? it.qHu : it.qEn).toLowerCase();
      const body = (isHu ? it.aHu : it.aEn).toLowerCase();
      return title.includes(q) || body.includes(q);
    });
  }, [isHu, query]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <HelpCircle size={18} />
            <h3>{t("help.title")}</h3>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="settings-body">
          <input
            type="search"
            className="filter-input"
            style={{ width: "100%" }}
            placeholder={t("help.search_ph")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          <div className="faq-list">
            {filteredFaq.map((it, idx) => (
              <div key={idx} className="faq-card">
                <strong>{isHu ? it.qHu : it.qEn}</strong>
                <p>{isHu ? it.aHu : it.aEn}</p>
              </div>
            ))}
          </div>

          <div className="shortcut-section">
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
              <Keyboard size={15} />
              <strong>{isHu ? "Gyorsbillentyűk" : "Keyboard Shortcuts"}</strong>
            </div>
            <div className="shortcut-grid">
              {SHORTCUTS.map((s) => (
                <div key={s.key} className="shortcut-row">
                  <kbd>{s.key}</kbd>
                  <span>{isHu ? s.hu : s.en}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="modal-actions" style={{ justifyContent: "space-between", marginTop: 6 }}>
            <button className="btn-sm" onClick={onOpenSupport}>
              <LifeBuoy size={13} /> {t("help.need_more")}
            </button>
            <button className="btn-sm primary" onClick={onClose}>
              {t("about.close")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
