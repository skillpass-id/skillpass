import React, { useEffect, useMemo, useState } from "react";
import { Download, Plus, Save, Trash2, Upload, X } from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { BUILTIN_LOCALES, type TranslationKey } from "../i18n/locales";
import type { ConflictPolicy, DiagnosticsPayload } from "../types/api";

interface SettingsModalProps {
  initialTab?: "general" | "i18n" | "support";
  theme: "dark" | "light";
  onChangeTheme: (t: "dark" | "light") => void;
  defaultVerify: boolean;
  onChangeDefaultVerify: (v: boolean) => void;
  defaultConflict: ConflictPolicy;
  onChangeDefaultConflict: (c: ConflictPolicy) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  initialTab = "general",
  theme,
  onChangeTheme,
  defaultVerify,
  onChangeDefaultVerify,
  defaultConflict,
  onChangeDefaultConflict,
  onClose,
}) => {
  const { lang, setLang, languages, customLocales, t, saveCustomLocale, deleteCustomLocale } =
    useI18n();
  const [tab, setTab] = useState<"general" | "i18n" | "support">(initialTab);

  // Dictionary Editor state
  const [editingCode, setEditingCode] = useState<string>(
    customLocales[0]?.code || "hu"
  );
  const [dictDraft, setDictDraft] = useState<Record<string, string>>({});
  const [dictName, setDictName] = useState<string>("");
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [search, setSearch] = useState("");
  const [dictStatus, setDictStatus] = useState<string | null>(null);

  // Diagnostics state
  const [diag, setDiag] = useState<DiagnosticsPayload | null>(null);

  useEffect(() => {
    if (tab === "support") {
      api
        .diagnostics()
        .then(setDiag)
        .catch(() => setDiag(null));
    }
  }, [tab]);

  useEffect(() => {
    if (editingCode === "hu" || editingCode === "en") {
      setDictName(editingCode === "hu" ? "Magyar" : "English");
      setDictDraft({ ...BUILTIN_LOCALES[editingCode] });
    } else {
      const found = customLocales.find((l) => l.code === editingCode);
      if (found) {
        setDictName(found.name);
        setDictDraft({ ...BUILTIN_LOCALES.en, ...found.strings });
      }
    }
  }, [customLocales, editingCode]);

  const allKeys = useMemo(
    () => Object.keys(BUILTIN_LOCALES.hu) as TranslationKey[],
    []
  );

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allKeys;
    return allKeys.filter(
      (k) =>
        k.toLowerCase().includes(q) ||
        BUILTIN_LOCALES.hu[k].toLowerCase().includes(q) ||
        BUILTIN_LOCALES.en[k].toLowerCase().includes(q) ||
        (dictDraft[k] || "").toLowerCase().includes(q)
    );
  }, [allKeys, dictDraft, search]);

  const isCustomEditing = editingCode !== "hu" && editingCode !== "en";

  const handleCreateLanguage = async () => {
    const clean = newCode.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (clean.length < 2) {
      setDictStatus("Adj meg legalább 2 karakteres nyelvi kódot (pl. de, sk)!");
      return;
    }
    const name = newName.trim() || clean.toUpperCase();
    await saveCustomLocale(clean, name, { ...BUILTIN_LOCALES.en });
    setEditingCode(clean);
    setLang(clean);
    setNewCode("");
    setNewName("");
    setDictStatus(t("settings.i18n.saved"));
  };

  const handleSaveDictionary = async () => {
    if (!isCustomEditing) return;
    await saveCustomLocale(editingCode, dictName || editingCode.toUpperCase(), dictDraft);
    setDictStatus(t("settings.i18n.saved"));
  };

  const handleExportJson = () => {
    const payload = {
      code: editingCode,
      name: dictName || editingCode,
      strings: dictDraft,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `filepass2-${editingCode}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as {
        code?: string;
        name?: string;
        strings?: Record<string, string>;
      };
      const code = (parsed.code || file.name.replace(/\.json$/i, "")).toLowerCase();
      if (!code || !parsed.strings) {
        setDictStatus("Érvénytelen nyelvi JSON fájl.");
        return;
      }
      await saveCustomLocale(code, parsed.name || code.toUpperCase(), parsed.strings);
      setEditingCode(code);
      setLang(code);
      setDictStatus(t("settings.i18n.saved"));
    } catch {
      setDictStatus("Nem sikerült beolvasni a JSON fájlt.");
    }
    e.target.value = "";
  };

  const diagText = useMemo(() => {
    if (!diag) return "FilePass 2.0 diagnostics loading…";
    return [
      `FilePass 2.0 Diagnostics (v${diag.version})`,
      `OS / Arch: ${diag.os} / ${diag.arch}`,
      `Jobs: ${diag.total_jobs} total, ${diag.active_jobs} active`,
      `Locales dir: ${diag.locales_dir}`,
      diag.recent_errors.length
        ? `Recent errors:\n${diag.recent_errors
            .map((e) => `- [${e.job_id}] ${e.source_path}: ${e.error || ""}`)
            .join("\n")}`
        : "Recent errors: none",
    ].join("\n");
  }, [diag]);

  const mailtoHref = `mailto:support@skillpass.id?subject=${encodeURIComponent(
    `FilePass 2.0 Support (${diag?.version || ""})`
  )}&body=${encodeURIComponent(`\n\n---\n${diagText}`)}`;

  const issueHref = `https://github.com/skillpass-id/filepass/issues/new?title=${encodeURIComponent(
    `FilePass 2.0 Issue`
  )}&body=${encodeURIComponent(diagText)}`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{t("settings.title")}</h3>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="settings-tabs">
          <button
            className={`btn-sm ${tab === "general" ? "primary" : ""}`}
            onClick={() => setTab("general")}
          >
            {t("settings.tab.general")}
          </button>
          <button
            className={`btn-sm ${tab === "i18n" ? "primary" : ""}`}
            onClick={() => setTab("i18n")}
          >
            {t("settings.tab.i18n")}
          </button>
          <button
            className={`btn-sm ${tab === "support" ? "primary" : ""}`}
            onClick={() => setTab("support")}
          >
            {t("settings.tab.support")}
          </button>
        </div>

        {tab === "general" && (
          <div className="settings-body">
            <label className="modal-field">
              <span>{t("settings.lang_label")}</span>
              <select value={lang} onChange={(e) => setLang(e.target.value)}>
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.code.toUpperCase()})
                  </option>
                ))}
              </select>
            </label>

            <label className="modal-field">
              <span>{t("settings.theme_label")}</span>
              <select
                value={theme}
                onChange={(e) => onChangeTheme(e.target.value as "dark" | "light")}
              >
                <option value="dark">{t("topbar.theme.dark")}</option>
                <option value="light">{t("topbar.theme.light")}</option>
              </select>
            </label>

            <label className="modal-check">
              <input
                type="checkbox"
                checked={defaultVerify}
                onChange={(e) => onChangeDefaultVerify(e.target.checked)}
              />
              <span>{t("settings.verify_default")}</span>
            </label>

            <label className="modal-field">
              <span>{t("settings.conflict_default")}</span>
              <select
                value={defaultConflict}
                onChange={(e) =>
                  onChangeDefaultConflict(e.target.value as ConflictPolicy)
                }
              >
                <option value="overwrite_newer">{t("modal.conflict.overwrite_newer")}</option>
                <option value="overwrite">{t("modal.conflict.overwrite")}</option>
                <option value="skip">{t("modal.conflict.skip")}</option>
                <option value="rename">{t("modal.conflict.rename")}</option>
              </select>
            </label>
          </div>
        )}

        {tab === "i18n" && (
          <div className="settings-body">
            <div className="dict-add-row">
              <input
                className="filter-input"
                style={{ width: 130 }}
                placeholder={t("settings.i18n.code_ph")}
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
              />
              <input
                className="filter-input"
                style={{ flex: 1 }}
                placeholder={t("settings.i18n.name_ph")}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <button className="btn-sm primary" onClick={handleCreateLanguage}>
                <Plus size={13} /> {t("settings.i18n.add_btn")}
              </button>
              <label className="btn-sm" style={{ cursor: "pointer" }}>
                <Upload size={13} /> {t("settings.i18n.import_btn")}
                <input
                  type="file"
                  accept=".json,application/json"
                  style={{ display: "none" }}
                  onChange={handleImportJson}
                />
              </label>
            </div>

            <div className="dict-toolbar">
              <select
                value={editingCode}
                onChange={(e) => {
                  setEditingCode(e.target.value);
                  setDictStatus(null);
                }}
              >
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.code.toUpperCase()})
                  </option>
                ))}
              </select>

              <input
                type="search"
                className="filter-input"
                style={{ flex: 1 }}
                placeholder={t("settings.i18n.search_ph")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />

              <button className="btn-sm" onClick={handleExportJson}>
                <Download size={13} /> {t("settings.i18n.export_btn")}
              </button>

              {isCustomEditing && (
                <>
                  <button className="btn-sm primary" onClick={handleSaveDictionary}>
                    <Save size={13} /> {t("settings.i18n.save_btn")}
                  </button>
                  <button
                    className="btn-sm danger"
                    onClick={() => {
                      deleteCustomLocale(editingCode);
                      setEditingCode("hu");
                    }}
                  >
                    <Trash2 size={13} /> {t("settings.i18n.delete_btn")}
                  </button>
                </>
              )}
            </div>

            {!isCustomEditing && (
              <div className="dict-note">{t("settings.i18n.readonly_note")}</div>
            )}
            {dictStatus && <div className="dict-status">{dictStatus}</div>}

            <div className="dict-list">
              {filteredKeys.map((k) => (
                <div key={k} className="dict-item">
                  <div className="dict-key">
                    <code>{k}</code>
                    <span className="dict-ref">
                      HU: {BUILTIN_LOCALES.hu[k]} | EN: {BUILTIN_LOCALES.en[k]}
                    </span>
                  </div>
                  <input
                    className="path-input"
                    readOnly={!isCustomEditing}
                    value={dictDraft[k] ?? ""}
                    onChange={(e) =>
                      setDictDraft((prev) => ({ ...prev, [k]: e.target.value }))
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "support" && (
          <div className="settings-body">
            <p className="modal-sub">{t("settings.support.desc")}</p>
            <textarea className="diag-textarea" readOnly value={diagText} />
            <div className="modal-actions" style={{ flexWrap: "wrap" }}>
              <button
                className="btn-sm"
                onClick={() => navigator.clipboard?.writeText(diagText)}
              >
                {t("settings.support.copy")}
              </button>
              <a className="btn-sm" href={issueHref} target="_blank" rel="noreferrer">
                {t("settings.support.issue")}
              </a>
              <a className="btn-sm primary" href={mailtoHref}>
                {t("settings.support.email")}
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
