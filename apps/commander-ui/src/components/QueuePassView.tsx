import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Coins,
  Cpu,
  FolderOpen,
  Lock,
  Network,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { QueueJobDto, QueueWorkerDto, SpaceCreditSummaryDto } from "../types/api";
import { FolderPickerModal } from "./FolderPickerModal";

interface QueuePassViewProps {
  activeLocalUri?: string;
  onShowToast: (msg: string) => void;
}

export const QueuePassView: React.FC<QueuePassViewProps> = ({
  activeLocalUri,
  onShowToast,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [jobs, setJobs] = useState<QueueJobDto[]>([]);
  const [workers, setWorkers] = useState<QueueWorkerDto[]>([]);
  const [credits, setCredits] = useState<SpaceCreditSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [jobType, setJobType] = useState("photo_ai_batch");
  const [distributionMode, setDistributionMode] = useState<"own_machines" | "space_network">(
    "own_machines"
  );
  const [pqEncrypted, setPqEncrypted] = useState(true);
  const [sourceFolder, setSourceFolder] = useState(activeLocalUri || "");
  const [modelId, setModelId] = useState("sdxl-turbo-fp16");
  const [shardCount, setShardCount] = useState(4);
  const [rewardPerShard, setRewardPerShard] = useState(2.5);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [jList, wList, cSum] = await Promise.all([
        api.listQueueJobs(),
        api.listQueueWorkers(),
        api.getSpaceCredits(),
      ]);
      setJobs(jList);
      setWorkers(wList);
      setCredits(cSum);
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      const created = await api.createQueueJob({
        title: title.trim(),
        job_type: jobType,
        distribution_mode: distributionMode,
        encryption_scheme: pqEncrypted ? "pq_mlkem768_chacha20" : "none",
        zero_knowledge_blind: pqEncrypted,
        source_folder_uri: sourceFolder.trim(),
        model_id: modelId.trim(),
        shard_count: Math.max(1, Math.min(32, Number(shardCount) || 4)),
        reward_per_shard: Number(rewardPerShard) || 2.5,
      });
      setJobs((prev) => [created, ...prev]);
      setTitle("");
      const sum = await api.getSpaceCredits();
      setCredits(sum);
      onShowToast(
        isHu
          ? `Feladat-sor létrehozva (${created.total_shards} PQ-védett szelet).`
          : `Queue job created (${created.total_shards} shards).`
      );
    } catch (err) {
      onShowToast(String(err));
    }
  };

  return (
    <div className="suite-page">
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Network size={22} color="#7c3aed" />
          <div>
            <h2 style={{ margin: 0 }}>QueuePass</h2>
            <div className="muted-sm">
              {isHu
                ? "Gépközi AI feladat-elosztás saját gépek és a kvantum-titkosított SkillPass Space Kredit hálózat között."
                : "Distributed cross-machine AI queues across your devices & PQ-blind Space Network."}
            </div>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={loadAll}>
          <RefreshCw size={14} />
        </button>
      </div>

      {/* Space Credit & PQ Architecture KPI Strip */}
      <div className="agp-kpi-grid">
        <div className="agp-kpi-card">
          <div className="agp-kpi-icon" style={{ background: "rgba(124,58,237,0.14)", color: "#7c3aed" }}>
            <Coins size={18} />
          </div>
          <div>
            <div className="muted-sm">{isHu ? "Elérhető Space Kredit" : "Available Space Credits"}</div>
            <div className="agp-kpi-val">{(credits?.balance ?? 250).toFixed(1)} SPC</div>
            <div className="agp-kpi-sub">
              {isHu ? `Letétben (Escrow): ${(credits?.escrow_held ?? 0).toFixed(1)} SPC` : `Escrow: ${(credits?.escrow_held ?? 0).toFixed(1)}`}
            </div>
          </div>
        </div>
        <div className="agp-kpi-card">
          <div className="agp-kpi-icon" style={{ background: "rgba(16,185,129,0.14)", color: "#10b981" }}>
            <Cpu size={18} />
          </div>
          <div>
            <div className="muted-sm">{isHu ? "Elérhető gépek" : "Available Workers"}</div>
            <div className="agp-kpi-val">{workers.filter((w) => w.online).length}</div>
            <div className="agp-kpi-sub">
              {workers.filter((w) => w.kind !== "space_community").length} {isHu ? "saját" : "own"} ·{" "}
              {workers.filter((w) => w.kind === "space_community").length} Space Network
            </div>
          </div>
        </div>
        <div className="agp-kpi-card">
          <div className="agp-kpi-icon" style={{ background: "rgba(37,99,235,0.14)", color: "#2563eb" }}>
            <ShieldCheck size={18} />
          </div>
          <div>
            <div className="muted-sm">{isHu ? "Kvantum-vak titkosítás" : "Post-Quantum Blind Enclave"}</div>
            <div className="agp-kpi-val">ML-KEM-768</div>
            <div className="agp-kpi-sub">
              {isHu ? "Nyers fájl rejtve marad a munkás gépén" : "Worker never sees raw file contents"}
            </div>
          </div>
        </div>
      </div>

      {/* Create Queue Job */}
      <form className="drive-detail-card" onSubmit={handleCreateJob}>
        <h4 style={{ margin: "0 0 10px" }}>
          {isHu ? "Új gépközi feladat-köteg kiadása" : "Create Distributed Queue Job"}
        </h4>
        <div className="prj-datasheet-grid">
          <div className="task-modal-field">
            <label>{isHu ? "Feladat neve*" : "Job Title*"}</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isHu ? "Pl. 400 fotó AI felskálázás & címkézés" : "e.g. 400 Photos AI upscale"}
            />
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "Munkatípus" : "Job Type"}</label>
            <select value={jobType} onChange={(e) => setJobType(e.target.value)}>
              <option value="photo_ai_batch">{isHu ? "Fotók feldolgozása Local AI-val" : "Photo AI Batch"}</option>
              <option value="video_transcode">{isHu ? "Videó / Render feldolgozás" : "Video Render"}</option>
              <option value="audio_transcribe">{isHu ? "Hangátírás (Whisper)" : "Audio Transcription"}</option>
              <option value="llm_batch">{isHu ? "Dokumentum / LLM elemzés" : "LLM Batch"}</option>
              <option value="embedding">{isHu ? "Vektor / Index számítás" : "Embeddings"}</option>
            </select>
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "Elosztási hálózat" : "Distribution Mode"}</label>
            <select
              value={distributionMode}
              onChange={(e) => setDistributionMode(e.target.value as typeof distributionMode)}
            >
              <option value="own_machines">
                {isHu ? "Csak saját gépeim (P2P Mesh)" : "Own Machines Only (Mesh)"}
              </option>
              <option value="space_network">
                {isHu
                  ? "SkillPass Közösségi Hálózat (PQ-Vak + Space Kredit)"
                  : "SkillPass Space Network (PQ-Blind + Credits)"}
              </option>
            </select>
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "AI Modell" : "Model"}</label>
            <input value={modelId} onChange={(e) => setModelId(e.target.value)} />
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "Szeletek száma (Shards)" : "Shard Count"}</label>
            <input
              type="number"
              min={1}
              max={32}
              value={shardCount}
              onChange={(e) => setShardCount(Number(e.target.value))}
            />
          </div>
          {distributionMode === "space_network" && (
            <div className="task-modal-field">
              <label>{isHu ? "Jutalom / szelet (SPC)" : "Reward / Shard (SPC)"}</label>
              <input
                type="number"
                step="0.5"
                min={0.5}
                value={rewardPerShard}
                onChange={(e) => setRewardPerShard(Number(e.target.value))}
              />
            </div>
          )}
          <div className="task-modal-field" style={{ gridColumn: "1 / -1" }}>
            <label>{isHu ? "Forrás mappa" : "Source Folder"}</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                value={sourceFolder}
                onChange={(e) => setSourceFolder(e.target.value)}
                placeholder="local:///Users/.../Photos"
                style={{ flex: 1 }}
              />
              <button type="button" className="btn-sm" onClick={() => setPickerOpen(true)}>
                <FolderOpen size={13} /> {isHu ? "Tallózás" : "Browse"}
              </button>
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
          <label className="modal-check">
            <input
              type="checkbox"
              checked={pqEncrypted}
              onChange={(e) => setPqEncrypted(e.target.checked)}
            />
            <Lock size={13} />
            <span>
              {isHu
                ? "Kvantum-rezisztens vak szeletelés (ML-KEM-768 + ChaCha20) — a távoli gép nem látja a fájlokat, csak a számítási borítékot dolgozza fel"
                : "Post-Quantum blind sharding (ML-KEM-768 + ChaCha20) — worker cannot inspect raw files"}
            </span>
          </label>
          <button type="submit" className="btn-primary">
            <Plus size={14} />{" "}
            {distributionMode === "space_network"
              ? isHu
                ? `Köteg kiadása (${(shardCount * rewardPerShard).toFixed(1)} SPC letét)`
                : `Submit (${(shardCount * rewardPerShard).toFixed(1)} SPC escrow)`
              : isHu
                ? "Köteg létrehozása"
                : "Create Job"}
          </button>
        </div>
      </form>

      {/* Active Workers Strip */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {workers.map((w) => (
          <div key={w.id} className="agp-srv-pill" title={w.privacy_guarantee}>
            <span className={`auth-pill-dot ${w.online ? "online" : ""}`} />
            <div>
              <strong style={{ fontSize: 12 }}>{w.name}</strong>
              <div className="muted-sm">{w.hardware_label}</div>
            </div>
            <span className="pill-badge">{w.kind === "space_community" ? "PQ Space" : "Own"}</span>
          </div>
        ))}
      </div>

      {/* Jobs */}
      {loading && jobs.length === 0 ? (
        <div className="muted-sm">{isHu ? "Betöltés..." : "Loading..."}</div>
      ) : (
        <div className="suite-card-list">
          {jobs.map((job) => {
            const pct = job.total_shards
              ? Math.round((job.completed_shards / job.total_shards) * 100)
              : 0;
            return (
              <div key={job.id} className="drive-detail-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong>{job.title}</strong>
                    <span className="pill-badge">{job.distribution_mode}</span>
                    {job.zero_knowledge_blind && (
                      <span className="pill-badge">
                        <Lock size={10} /> {job.encryption_scheme}
                      </span>
                    )}
                    <span className="pill-badge">
                      {job.completed_shards}/{job.total_shards} ({pct}%)
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn-sm primary"
                      onClick={async () => {
                        const upd = await api.dispatchQueueJob(job.id);
                        setJobs((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                        onShowToast(isHu ? "Szeletek szétosztva a csomópontokra!" : "Dispatched shards!");
                      }}
                    >
                      <Send size={12} /> {isHu ? "Kiosztás gépekre" : "Dispatch Shards"}
                    </button>
                    <button
                      type="button"
                      className="btn-sm danger"
                      onClick={async () => {
                        await api.deleteQueueJob(job.id);
                        setJobs((prev) => prev.filter((x) => x.id !== job.id));
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <div className="prj-progress-track" style={{ margin: "8px 0" }}>
                  <div className="prj-progress-fill" style={{ width: `${pct}%`, background: "#7c3aed" }} />
                </div>
                <div className="queue-shards-grid">
                  {job.shards.map((sh) => (
                    <div key={sh.id} className="queue-shard-card">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                        <strong>#{sh.shard_index + 1} · {sh.input_ref.split("/").pop()}</strong>
                        <span className="pill-badge">{sh.status}</span>
                      </div>
                      {sh.pq_envelope_id && (
                        <code style={{ fontSize: 10, color: "var(--muted)" }}>{sh.pq_envelope_id}</code>
                      )}
                      <div className="muted-sm">
                        {sh.assigned_node_name || (isHu ? "Kiosztásra vár" : "Unassigned")}
                        {sh.reward_credits > 0 ? ` · ${sh.reward_credits.toFixed(1)} SPC` : ""}
                      </div>
                      {sh.status !== "completed" && (
                        <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
                          <button
                            type="button"
                            className="btn-xs primary"
                            onClick={async () => {
                              const upd = await api.completeQueueShard(job.id, sh.id, {
                                worker_is_self: sh.is_community_worker,
                              });
                              setJobs((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                              setCredits(await api.getSpaceCredits());
                            }}
                          >
                            <Play size={10} />{" "}
                            {sh.is_community_worker
                              ? isHu
                                ? "Kész (+Kredit jóváírás)"
                                : "Complete (+Credit)"
                              : isHu
                                ? "Készre jelöl"
                                : "Mark Done"}
                          </button>
                        </div>
                      )}
                      {sh.status === "completed" && (
                        <div className="muted-sm" style={{ color: "#10b981", display: "flex", alignItems: "center", gap: 4 }}>
                          <CheckCircle2 size={11} /> {sh.result_summary}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {pickerOpen && (
        <FolderPickerModal
          initialUri={sourceFolder || "local:///"}
          onSelect={(uri) => setSourceFolder(uri)}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
};
