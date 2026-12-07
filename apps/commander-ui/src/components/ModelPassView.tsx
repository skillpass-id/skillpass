import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { HostHardwareProfileDto, ModelCatalogViewDto } from "../types/api";

interface ModelPassViewProps {
  onShowToast: (msg: string) => void;
}

export const ModelPassView: React.FC<ModelPassViewProps> = ({ onShowToast }) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [hardware, setHardware] = useState<HostHardwareProfileDto | null>(null);
  const [models, setModels] = useState<ModelCatalogViewDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<"all" | "llm" | "image" | "video" | "audio">("all");
  const [onlyRunnable, setOnlyRunnable] = useState(false);
  const [search, setSearch] = useState("");
  const [pullingId, setPullingId] = useState<string | null>(null);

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
    loadAll();
  }, [loadAll]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter((m) => {
      if (category !== "all" && m.category !== category) return false;
      if (onlyRunnable && m.verdict === "incompatible") return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.family.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.format.toLowerCase().includes(q)
      );
    });
  }, [models, category, onlyRunnable, search]);

  const counts = useMemo(
    () => ({
      optimal: models.filter((m) => m.verdict === "optimal").length,
      tight: models.filter((m) => m.verdict === "tight").length,
      incompatible: models.filter((m) => m.verdict === "incompatible").length,
    }),
    [models]
  );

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

  return (
    <div className="suite-page">
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Box size={22} color="#059669" />
          <div>
            <h2 style={{ margin: 0 }}>ModellPass</h2>
            <div className="muted-sm">
              {isHu
                ? "Helyi LLM, Kép-, Videó- és Hang-modellek hardveres kompatibilitással és közvetlen SkillPass.space letöltéssel."
                : "Local LLM, Image, Video & Audio models with live hardware dependency checks and SkillPass.space downloads."}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn-sm primary" onClick={() => setShowAdd((v) => !v)}>
            <Plus size={14} /> {isHu ? "Modell feltöltése / felvétele" : "Register Model"}
          </button>
          <button type="button" className="icon-btn" onClick={loadAll}>
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* Host Hardware Banner */}
      {hardware && (
        <div className="drive-detail-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Cpu size={20} color="#059669" />
              <div>
                <strong>{hardware.cpu_brand}</strong>
                <div className="muted-sm">
                  {hardware.metal_or_gpu} · {hardware.cpu_cores} mag · {hardware.total_ram_gb.toFixed(0)} GB RAM ·{" "}
                  {hardware.free_disk_gb.toFixed(1)} GB {isHu ? "szabad lemez" : "free disk"}
                </div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <span className="pill-badge" style={{ background: "rgba(16,185,129,0.16)", color: "#10b981" }}>
                ✓ {counts.optimal} {isHu ? "gond nélkül fut" : "optimal"}
              </span>
              <span className="pill-badge" style={{ background: "rgba(245,158,11,0.16)", color: "#d97706" }}>
                ⚠ {counts.tight} {isHu ? "szűkös / hiányzó tool" : "tight"}
              </span>
              <span className="pill-badge" style={{ background: "rgba(220,38,38,0.16)", color: "#dc2626" }}>
                ✕ {counts.incompatible} {isHu ? "nem fut el" : "incompatible"}
              </span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
            <span className="muted-sm">{isHu ? "Telepített runtime-ok:" : "Detected runtimes:"}</span>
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
        </div>
      )}

      {showAdd && (
        <form className="drive-detail-card" onSubmit={handleAddModel}>
          <h4 style={{ margin: "0 0 10px" }}>
            {isHu ? "Egyéni modell hozzáadása a SkillPass.space katalógushoz" : "Register Custom Model"}
          </h4>
          <div className="prj-datasheet-grid">
            <div className="task-modal-field">
              <label>{isHu ? "Modell neve*" : "Model Name*"}</label>
              <input required value={mName} onChange={(e) => setMName(e.target.value)} placeholder="Pl. Flux 1 Dev FP8" />
            </div>
            <div className="task-modal-field">
              <label>{isHu ? "Kategória" : "Category"}</label>
              <select value={mCat} onChange={(e) => setMCat(e.target.value)}>
                <option value="llm">LLM</option>
                <option value="image">{isHu ? "Kép generáló" : "Image"}</option>
                <option value="video">{isHu ? "Videó generáló" : "Video"}</option>
                <option value="audio">{isHu ? "Hang / Beszéd" : "Audio"}</option>
              </select>
            </div>
            <div className="task-modal-field">
              <label>{isHu ? "Formátum" : "Format"}</label>
              <select value={mFmt} onChange={(e) => setMFmt(e.target.value)}>
                <option value="mlx">MLX</option>
                <option value="ollama">Ollama</option>
                <option value="gguf">GGUF</option>
                <option value="diffusers">Diffusers</option>
                <option value="comfyui">ComfyUI</option>
              </select>
            </div>
            <div className="task-modal-field">
              <label>Min RAM (GB)</label>
              <input type="number" value={mRam} onChange={(e) => setMRam(Number(e.target.value))} />
            </div>
            <div className="task-modal-field">
              <label>{isHu ? "Méret (GB)" : "Disk (GB)"}</label>
              <input type="number" step="0.5" value={mDisk} onChange={(e) => setMDisk(Number(e.target.value))} />
            </div>
            <div className="task-modal-field">
              <label>{isHu ? "Függőségek (vesszővel)" : "Dependencies"}</label>
              <input value={mDeps} onChange={(e) => setMDeps(e.target.value)} />
            </div>
            <div className="task-modal-field" style={{ gridColumn: "1 / -1" }}>
              <label>{isHu ? "SkillPass.space útvonal (opcionális)" : "SkillPass.space Path"}</label>
              <input
                value={mSpacePath}
                onChange={(e) => setMSpacePath(e.target.value)}
                placeholder="https://skillpass.space/models/..."
              />
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 10 }}>
            <button type="button" className="btn-sm" onClick={() => setShowAdd(false)}>
              {isHu ? "Mégse" : "Cancel"}
            </button>
            <button type="submit" className="btn-primary">
              {isHu ? "Hozzáadás" : "Add"}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <div className="seg-group">
          {(
            [
              ["all", isHu ? "Mind" : "All"],
              ["llm", "LLM"],
              ["image", isHu ? "Kép" : "Image"],
              ["video", isHu ? "Videó" : "Video"],
              ["audio", isHu ? "Hang" : "Audio"],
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
        <div className="superapp-search" style={{ width: 220 }}>
          <Search size={13} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isHu ? "Modell vagy formátum..." : "Search models..."}
          />
        </div>
        <label className="modal-check">
          <input
            type="checkbox"
            checked={onlyRunnable}
            onChange={(e) => setOnlyRunnable(e.target.checked)}
          />
          <span>{isHu ? "Csak ezen a gépen futtathatók" : "Runnable on this machine only"}</span>
        </label>
      </div>

      {loading && models.length === 0 ? (
        <div className="muted-sm">{isHu ? "Hardver és modellek ellenőrzése..." : "Scanning hardware..."}</div>
      ) : (
        <div className="prj-subprojects-grid">
          {filtered.map((m) => {
            const verdictColor =
              m.verdict === "optimal"
                ? "#10b981"
                : m.verdict === "tight"
                  ? "#d97706"
                  : "#dc2626";
            return (
              <div
                key={m.id}
                className="prj-subproject-card"
                style={{ borderTop: `3px solid ${verdictColor}` }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div>
                    <strong>{m.name}</strong>
                    <div className="muted-sm">
                      {m.category.toUpperCase()} · {m.format.toUpperCase()} · {m.quantization} · {m.parameters_label}
                    </div>
                  </div>
                  <span
                    className="pill-badge"
                    style={{
                      background: `${verdictColor}22`,
                      color: verdictColor,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    {m.verdict === "optimal" ? (
                      <CheckCircle2 size={11} />
                    ) : m.verdict === "tight" ? (
                      <AlertTriangle size={11} />
                    ) : (
                      <XCircle size={11} />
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

                <div className="muted-sm">{m.description}</div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <span className="pill-badge">Min {m.min_ram_gb} GB RAM</span>
                  <span className="pill-badge">
                    <HardDrive size={10} /> {m.disk_gb} GB
                  </span>
                  {m.dependencies.map((d) => {
                    const missing = m.missing_dependencies.includes(d);
                    return (
                      <span
                        key={d}
                        className="pill-badge"
                        style={
                          missing
                            ? { background: "rgba(217,119,6,0.16)", color: "#d97706" }
                            : undefined
                        }
                      >
                        {missing ? `! ${d}` : `✓ ${d}`}
                      </span>
                    );
                  })}
                </div>

                <div className="muted-sm" style={{ color: verdictColor }}>
                  {m.verdict_reason}
                </div>
                <code className="truncate" style={{ fontSize: 10.5, color: "var(--muted)" }}>
                  {m.skillpass_space_path}
                </code>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn-sm primary"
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
                    <Download size={12} />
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
                    onClick={async () => {
                      await api.deleteModelCatalogItem(m.id);
                      setModels((prev) => prev.filter((x) => x.id !== m.id));
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
