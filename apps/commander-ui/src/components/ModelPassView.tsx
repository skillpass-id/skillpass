import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { HostHardwareProfileDto, ModelCatalogViewDto } from "../types/api";

interface ModelPassViewProps {
  onShowToast: (msg: string) => void;
}

type CategoryFilter = "all" | "llm" | "image" | "video" | "audio";
type VerdictFilter = "all" | "optimal" | "tight" | "incompatible" | "installed";
type SortMode = "compat" | "disk" | "ram" | "alpha";

export const ModelPassView: React.FC<ModelPassViewProps> = ({ onShowToast }) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [hardware, setHardware] = useState<HostHardwareProfileDto | null>(null);
  const [models, setModels] = useState<ModelCatalogViewDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [verdictFilter, setVerdictFilter] = useState<VerdictFilter>("all");
  const [onlyRunnable, setOnlyRunnable] = useState(false);
  const [sortBy, setSortBy] = useState<SortMode>("compat");
  const [search, setSearch] = useState("");
  const [pullingId, setPullingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Add custom model modal
  const [showAdd, setShowAdd] = useState(false);
  const [mName, setMName] = useState("");
  const [mCat, setMCat] = useState("llm");
  const [mFmt, setMFmt] = useState("mlx");
  const [mRam, setMRam] = useState(8);
  const [mDisk, setMDisk] = useState(4.5);
  const [mSpacePath, setMSpacePath] = useState("");
  const [mDeps, setMDeps] = useState("mlx_lm, python3");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [hw, cat] = await Promise.all([api.getModelHardware(), api.listModelCatalog()]);
      setHardware(hw);
      setModels(cat);
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const verdictCounts = useMemo(
    () => ({
      all: models.length,
      optimal: models.filter((m) => m.verdict === "optimal").length,
      tight: models.filter((m) => m.verdict === "tight").length,
      incompatible: models.filter((m) => m.verdict === "incompatible").length,
      installed: models.filter((m) => m.installed).length,
    }),
    [models]
  );

  const catCounts = useMemo(
    () => ({
      all: models.length,
      llm: models.filter((m) => m.category === "llm").length,
      image: models.filter((m) => m.category === "image").length,
      video: models.filter((m) => m.category === "video").length,
      audio: models.filter((m) => m.category === "audio").length,
    }),
    [models]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = models.filter((m) => {
      if (category !== "all" && m.category !== category) return false;
      if (onlyRunnable && m.verdict === "incompatible") return false;
      if (verdictFilter === "installed" && !m.installed) return false;
      if (
        (verdictFilter === "optimal" ||
          verdictFilter === "tight" ||
          verdictFilter === "incompatible") &&
        m.verdict !== verdictFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.family.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.format.toLowerCase().includes(q) ||
        m.dependencies.some((d) => d.toLowerCase().includes(q))
      );
    });

    const rank: Record<string, number> = { optimal: 0, tight: 1, incompatible: 2 };
    out.sort((a, b) => {
      if (sortBy === "compat") {
        const ra = rank[a.verdict] ?? 3;
        const rb = rank[b.verdict] ?? 3;
        if (ra !== rb) return ra - rb;
      } else if (sortBy === "disk") {
        if (a.disk_gb !== b.disk_gb) return a.disk_gb - b.disk_gb;
      } else if (sortBy === "ram") {
        if (a.min_ram_gb !== b.min_ram_gb) return a.min_ram_gb - b.min_ram_gb;
      }
      return a.name.localeCompare(b.name, "hu");
    });

    return out;
  }, [models, category, verdictFilter, onlyRunnable, sortBy, search]);

  const handleAddModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mName.trim()) return;
    try {
      const created = await api.upsertModelCatalogItem({
        name: mName.trim(),
        category: mCat,
        format: mFmt,
        min_ram_gb: Number(mRam) || 8,
        disk_gb: Number(mDisk) || 4,
        skillpass_space_path: mSpacePath.trim(),
        dependencies: mDeps
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setModels((prev) => [created, ...prev]);
      setMName("");
      setMSpacePath("");
      setShowAdd(false);
      onShowToast(isHu ? "Modell rögzítve a SkillPass.space tárban." : "Model added.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const copyPath = async (id: string, path: string) => {
    if (!path) return;
    try {
      await navigator.clipboard?.writeText(path);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1300);
      onShowToast(isHu ? "SkillPass.space útvonal másolva." : "Path copied.");
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="suite-page">
      {/* Header */}
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="mp-brand-icon">
            <Box size={20} color="#fff" />
          </div>
          <div>
            <h2 style={{ margin: 0 }}>ModellPass</h2>
            <div className="muted-sm">
              {isHu
                ? "Helyi LLM, kép-, videó- és hangmodellek hardver-ellenőrzéssel és SkillPass.space letöltéssel"
                : "Local LLM, Image, Video & Audio catalog with hardware verification and SkillPass.space downloads"}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => setShowAdd(true)}
          >
            <Plus size={14} /> {isHu ? "Modell felvétele" : "Register Model"}
          </button>
          <button type="button" className="icon-btn" onClick={loadAll} title="Frissítés">
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {/* Host Hardware & Quick Verdict Panel */}
      {hardware && (
        <section className="mp-hw-panel">
          <div className="mp-hw-top">
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, minWidth: 0 }}>
              <div className="mp-hw-cpu-badge">
                <Cpu size={19} color="#10b981" />
              </div>
              <div style={{ minWidth: 0 }}>
                <strong style={{ fontSize: 15 }}>{hardware.cpu_brand}</strong>
                <div className="muted-sm" style={{ marginTop: 2 }}>
                  {hardware.metal_or_gpu}
                </div>
                <div className="mp-hw-specs">
                  <span className="mp-hw-spec-chip">⚙️ {hardware.cpu_cores} mag</span>
                  <span className="mp-hw-spec-chip">
                    🧠 {hardware.total_ram_gb.toFixed(0)} GB RAM
                  </span>
                  <span className="mp-hw-spec-chip">
                    💾 {hardware.free_disk_gb.toFixed(1)} GB {isHu ? "szabad hely" : "free"}
                  </span>
                </div>
              </div>
            </div>

            <div className="mp-hw-verdicts">
              <button
                type="button"
                className={`crm-kpi-pill ${verdictFilter === "all" ? "active" : ""}`}
                onClick={() => setVerdictFilter("all")}
              >
                <span>Mind</span>
                <strong>{verdictCounts.all}</strong>
              </button>
              <button
                type="button"
                className={`crm-kpi-pill ${verdictFilter === "optimal" ? "active" : ""}`}
                onClick={() =>
                  setVerdictFilter(verdictFilter === "optimal" ? "all" : "optimal")
                }
              >
                <span style={{ color: "#10b981" }}>✓ {isHu ? "Fut" : "Optimal"}</span>
                <strong>{verdictCounts.optimal}</strong>
              </button>
              <button
                type="button"
                className={`crm-kpi-pill ${verdictFilter === "tight" ? "active" : ""}`}
                onClick={() => setVerdictFilter(verdictFilter === "tight" ? "all" : "tight")}
              >
                <span style={{ color: "#d97706" }}>⚠ {isHu ? "Szűkös" : "Tight"}</span>
                <strong>{verdictCounts.tight}</strong>
              </button>
              <button
                type="button"
                className={`crm-kpi-pill ${verdictFilter === "incompatible" ? "active" : ""}`}
                onClick={() =>
                  setVerdictFilter(
                    verdictFilter === "incompatible" ? "all" : "incompatible"
                  )
                }
              >
                <span style={{ color: "#ef4444" }}>✕ {isHu ? "Nem fut" : "No fit"}</span>
                <strong>{verdictCounts.incompatible}</strong>
              </button>
              <button
                type="button"
                className={`crm-kpi-pill ${verdictFilter === "installed" ? "active" : ""}`}
                onClick={() =>
                  setVerdictFilter(verdictFilter === "installed" ? "all" : "installed")
                }
              >
                <span>📦 {isHu ? "Telepítve" : "Installed"}</span>
                <strong>{verdictCounts.installed}</strong>
              </button>
            </div>
          </div>

          <div className="mp-hw-runtimes">
            <span className="muted-sm">{isHu ? "Észlelt futtatók:" : "Runtimes:"}</span>
            {hardware.runtimes.length === 0 ? (
              <span className="muted-sm">—</span>
            ) : (
              hardware.runtimes.map((r) => (
                <span key={r} className="pill-badge">
                  {r}
                </span>
              ))
            )}
          </div>
        </section>
      )}

      {/* Clean Aligned Toolbar */}
      <div className="mp-toolbar">
        <div className="seg-group">
          {(
            [
              ["all", `${isHu ? "Mind" : "All"} (${catCounts.all})`],
              ["llm", `LLM (${catCounts.llm})`],
              ["image", `${isHu ? "Kép" : "Image"} (${catCounts.image})`],
              ["video", `${isHu ? "Videó" : "Video"} (${catCounts.video})`],
              ["audio", `${isHu ? "Hang" : "Audio"} (${catCounts.audio})`],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              className={`seg-btn ${category === id ? "active" : ""}`}
              onClick={() => setCategory(id)}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="mp-toolbar-right">
          <div className="superapp-search" style={{ flex: 1, minWidth: 180, maxWidth: 260 }}>
            <Search size={13} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHu ? "Modell, formátum, függőség..." : "Search models..."}
            />
          </div>

          <select
            className="lang-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortMode)}
            title="Rendezés"
          >
            <option value="compat">Kompatibilitás elöl</option>
            <option value="ram">Legkevesebb RAM elöl</option>
            <option value="disk">Legkisebb méret elöl</option>
            <option value="alpha">Név (A–Z)</option>
          </select>

          <button
            type="button"
            className={`mp-runnable-toggle ${onlyRunnable ? "active" : ""}`}
            onClick={() => setOnlyRunnable((v) => !v)}
          >
            {onlyRunnable ? "✓ Csak futtathatók" : "Csak futtathatók"}
          </button>
        </div>
      </div>

      {/* Aligned Equal-Height Model Grid */}
      {loading && models.length === 0 ? (
        <div className="superapp-empty">
          {isHu ? "Hardver és modellek ellenőrzése..." : "Scanning hardware..."}
        </div>
      ) : filtered.length === 0 ? (
        <div className="superapp-empty">
          {isHu ? "Nincs találat a beállított szűrőkkel." : "No matching models."}
        </div>
      ) : (
        <div className="mp-grid">
          {filtered.map((m) => {
            const totalRam = hardware?.total_ram_gb || 32;
            const freeDisk = hardware?.free_disk_gb || 100;
            const ramPct = Math.min(100, Math.round((m.min_ram_gb / Math.max(1, totalRam)) * 100));
            const diskPct = Math.min(100, Math.round((m.disk_gb / Math.max(1, freeDisk)) * 100));
            const ramTone = ramPct <= 70 ? "ok" : ramPct <= 100 ? "warn" : "bad";
            const diskTone = diskPct <= 70 ? "ok" : diskPct <= 95 ? "warn" : "bad";

            return (
              <article key={m.id} className="mp-card" data-verdict={m.verdict}>
                <div className="mp-card-head">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="mp-card-title" title={m.name}>
                      {m.name}
                    </div>
                    <div className="mp-card-meta">
                      <span>{m.category.toUpperCase()}</span>
                      <span>·</span>
                      <span>{m.format.toUpperCase()}</span>
                      {m.quantization && (
                        <>
                          <span>·</span>
                          <span>{m.quantization}</span>
                        </>
                      )}
                      {m.parameters_label && (
                        <>
                          <span>·</span>
                          <span>{m.parameters_label}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 4, alignItems: "center", flexShrink: 0 }}>
                    {m.installed && (
                      <span className="pill-badge online" style={{ whiteSpace: "nowrap" }}>
                        Telepítve
                      </span>
                    )}
                    <span className={`mp-verdict-badge ${m.verdict}`}>
                      {m.verdict === "optimal" ? (
                        <CheckCircle2 size={12} />
                      ) : m.verdict === "tight" ? (
                        <AlertTriangle size={12} />
                      ) : (
                        <XCircle size={12} />
                      )}
                      <span>
                        {m.verdict === "optimal"
                          ? isHu
                            ? "Fut"
                            : "Optimal"
                          : m.verdict === "tight"
                            ? isHu
                              ? "Szűkös"
                              : "Tight"
                            : isHu
                              ? "Nem fut"
                              : "Incompatible"}
                      </span>
                    </span>
                  </div>
                </div>

                <p className="mp-card-desc" title={m.description}>
                  {m.description || (isHu ? "Helyi AI modell csomag." : "Local AI model bundle.")}
                </p>

                {/* Visual RAM & Disk Compatibility Meters */}
                <div className="mp-meters">
                  <div className="mp-meter-item">
                    <div className="mp-meter-label">
                      <span>RAM igény: <strong>{m.min_ram_gb} GB</strong></span>
                      <span className="muted-sm">{ramPct}%</span>
                    </div>
                    <div className="mp-meter-track">
                      <div
                        className={`mp-meter-fill ${ramTone}`}
                        style={{ width: `${ramPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="mp-meter-item">
                    <div className="mp-meter-label">
                      <span>
                        <HardDrive size={10} style={{ verticalAlign: "middle" }} /> Tárhely:{" "}
                        <strong>{m.disk_gb} GB</strong>
                      </span>
                      <span className="muted-sm">{diskPct}%</span>
                    </div>
                    <div className="mp-meter-track">
                      <div
                        className={`mp-meter-fill ${diskTone}`}
                        style={{ width: `${diskPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Dependencies Chips */}
                {m.dependencies.length > 0 && (
                  <div className="mp-deps-list">
                    {m.dependencies.map((d) => {
                      const missing = m.missing_dependencies.includes(d);
                      return (
                        <span
                          key={d}
                          className={`mp-dep-pill ${missing ? "missing" : "ok"}`}
                        >
                          {missing ? `! ${d}` : `✓ ${d}`}
                        </span>
                      );
                    })}
                  </div>
                )}

                <div className={`mp-verdict-reason ${m.verdict}`}>{m.verdict_reason}</div>

                {m.skillpass_space_path && (
                  <div className="mp-path-row">
                    <code className="mp-path-code" title={m.skillpass_space_path}>
                      {m.skillpass_space_path}
                    </code>
                    <button
                      type="button"
                      className="crm-copy-btn"
                      onClick={() => void copyPath(m.id, m.skillpass_space_path)}
                      title="Útvonal másolása"
                    >
                      {copiedId === m.id ? <Check size={11} /> : <Copy size={11} />}
                    </button>
                  </div>
                )}

                <div className="mp-card-footer">
                  <button
                    type="button"
                    className="btn-sm primary"
                    style={{ flex: 1, justifyContent: "center" }}
                    disabled={pullingId === m.id}
                    onClick={async () => {
                      setPullingId(m.id);
                      try {
                        const upd = await api.pullModelCatalogItem(m.id);
                        setModels((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                        onShowToast(
                          isHu
                            ? `${m.name} előkészítve / letöltve (${upd.local_path})`
                            : `${m.name} staged (${upd.local_path})`
                        );
                      } catch (err) {
                        onShowToast(String(err));
                      } finally {
                        setPullingId(null);
                      }
                    }}
                  >
                    {pullingId === m.id ? (
                      <Loader2 size={12} className="spin" />
                    ) : (
                      <Download size={12} />
                    )}
                    <span>
                      {pullingId === m.id
                        ? isHu
                          ? "Letöltés..."
                          : "Pulling..."
                        : m.installed
                          ? isHu
                            ? "Frissítés / Újratöltés"
                            : "Re-pull"
                          : isHu
                            ? "Letöltés SkillPass.space-ről"
                            : "Pull Model"}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Modell eltávolítása"
                    onClick={async () => {
                      await api.deleteModelCatalogItem(m.id);
                      setModels((prev) => prev.filter((x) => x.id !== m.id));
                      onShowToast(`${m.name} eltávolítva.`);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Clean Modal for Adding Custom Models */}
      {showAdd && (
        <div className="modal-backdrop" onClick={() => setShowAdd(false)}>
          <div
            className="modal-box"
            style={{ maxWidth: 580 }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") setShowAdd(false);
            }}
          >
            <div className="modal-head">
              <h3>
                {isHu
                  ? "Egyéni modell hozzáadása a SkillPass.space katalógushoz"
                  : "Register Custom Model"}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setShowAdd(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleAddModel} className="task-modal-form">
              <div className="task-meta-grid">
                <label className="task-modal-field">
                  <span>{isHu ? "Modell neve *" : "Model Name *"}</span>
                  <input
                    required
                    value={mName}
                    onChange={(e) => setMName(e.target.value)}
                    placeholder="Pl. Flux 1 Dev FP8"
                  />
                </label>
                <label className="task-modal-field">
                  <span>{isHu ? "Kategória" : "Category"}</span>
                  <select value={mCat} onChange={(e) => setMCat(e.target.value)}>
                    <option value="llm">LLM</option>
                    <option value="image">{isHu ? "Kép generáló" : "Image"}</option>
                    <option value="video">{isHu ? "Videó generáló" : "Video"}</option>
                    <option value="audio">{isHu ? "Hang / Beszéd" : "Audio"}</option>
                  </select>
                </label>
                <label className="task-modal-field">
                  <span>{isHu ? "Formátum" : "Format"}</span>
                  <select value={mFmt} onChange={(e) => setMFmt(e.target.value)}>
                    <option value="mlx">MLX</option>
                    <option value="ollama">Ollama</option>
                    <option value="gguf">GGUF</option>
                    <option value="diffusers">Diffusers</option>
                    <option value="comfyui">ComfyUI</option>
                  </select>
                </label>
                <label className="task-modal-field">
                  <span>Min RAM (GB)</span>
                  <input
                    type="number"
                    min={1}
                    value={mRam}
                    onChange={(e) => setMRam(Number(e.target.value))}
                  />
                </label>
                <label className="task-modal-field">
                  <span>{isHu ? "Méret (GB)" : "Disk (GB)"}</span>
                  <input
                    type="number"
                    min={0.5}
                    step="0.5"
                    value={mDisk}
                    onChange={(e) => setMDisk(Number(e.target.value))}
                  />
                </label>
                <label className="task-modal-field">
                  <span>{isHu ? "Függőségek (vesszővel)" : "Dependencies"}</span>
                  <input value={mDeps} onChange={(e) => setMDeps(e.target.value)} />
                </label>
              </div>
              <label className="task-modal-field">
                <span>{isHu ? "SkillPass.space útvonal (opcionális)" : "SkillPass.space Path"}</span>
                <input
                  value={mSpacePath}
                  onChange={(e) => setMSpacePath(e.target.value)}
                  placeholder="https://skillpass.space/models/..."
                />
              </label>
              <div className="modal-actions">
                <button type="button" className="btn-sm" onClick={() => setShowAdd(false)}>
                  {isHu ? "Mégse" : "Cancel"}
                </button>
                <button type="submit" className="btn-primary">
                  <Plus size={14} /> {isHu ? "Hozzáadás" : "Add"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
