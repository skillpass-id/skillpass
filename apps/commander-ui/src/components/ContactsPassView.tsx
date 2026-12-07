import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  Building2,
  Edit3,
  ExternalLink,
  FolderOpen,
  Globe,
  Link2,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { api, openExternalBrowserUrl } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  AgentDirectoryEntryDto,
  CompanyDto,
  ContactsDirectoryDto,
  PersonDirectoryDto,
  SkillPassOrgRefDto,
} from "../types/api";

interface ContactsPassViewProps {
  onOpenTalkPass?: () => void;
  onOpenAgentPass?: () => void;
  onShowToast: (msg: string) => void;
}

const COMPANY_TYPE_LABELS: Record<string, string> = {
  client: "Ügyfél",
  supplier: "Beszállító",
  group: "Cégcsoport / Holding",
  partner: "Partner",
  own: "Saját cég",
};

export const ContactsPassView: React.FC<ContactsPassViewProps> = ({
  onOpenTalkPass,
  onOpenAgentPass,
  onShowToast,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [dir, setDir] = useState<ContactsDirectoryDto | null>(null);
  const [skillpassOrgs, setSkillpassOrgs] = useState<SkillPassOrgRefDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [entityTab, setEntityTab] = useState<"all" | "companies" | "people" | "agents">("all");
  const [search, setSearch] = useState("");
  const [selectedTag, setSelectedTag] = useState<string>("all");
  const [selectedGroup, setSelectedGroup] = useState<string>("all");
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState<string>("all");

  // Company modal
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [coName, setCoName] = useState("");
  const [coType, setCoType] = useState("client");
  const [coParentId, setCoParentId] = useState("");
  const [coTax, setCoTax] = useState("");
  const [coReg, setCoReg] = useState("");
  const [coIndustry, setCoIndustry] = useState("");
  const [coWebsite, setCoWebsite] = useState("");
  const [coEmail, setCoEmail] = useState("");
  const [coPhone, setCoPhone] = useState("");
  const [coAddress, setCoAddress] = useState("");
  const [coBilling, setCoBilling] = useState("");
  const [coIban, setCoIban] = useState("");
  const [coSpOrgId, setCoSpOrgId] = useState("");
  const [coSpOrgName, setCoSpOrgName] = useState("");
  const [coTags, setCoTags] = useState("");
  const [coGroups, setCoGroups] = useState("");
  const [coNotes, setCoNotes] = useState("");

  // Person modal
  const [personModalOpen, setPersonModalOpen] = useState(false);
  const [editingPersonId, setEditingPersonId] = useState<string | null>(null);
  const [pName, setPName] = useState("");
  const [pTitle, setPTitle] = useState("");
  const [pEmail, setPEmail] = useState("");
  const [pPhone, setPPhone] = useState("");
  const [pRole, setPRole] = useState("colleague");
  const [pSkillPassId, setPSkillPassId] = useState("");
  const [pCompanyId, setPCompanyId] = useState("");
  const [pOrgIds, setPOrgIds] = useState("");
  const [pTags, setPTags] = useState("");
  const [pGroups, setPGroups] = useState("");
  const [pNotes, setPNotes] = useState("");

  // Agent meta modal
  const [editingAgent, setEditingAgent] = useState<AgentDirectoryEntryDto | null>(null);
  const [agCompanyId, setAgCompanyId] = useState("");
  const [agOrgIds, setAgOrgIds] = useState("");
  const [agTags, setAgTags] = useState("");
  const [agGroups, setAgGroups] = useState("");
  const [agNotes, setAgNotes] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [d, orgs] = await Promise.all([
        api.getContactsDirectory(),
        api.listSkillPassOrgs().catch(() => []),
      ]);
      setDir(d);
      setSkillpassOrgs(orgs);
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const companies = useMemo(() => dir?.companies ?? [], [dir]);
  const people = useMemo(() => dir?.people ?? [], [dir]);
  const agents = useMemo(() => dir?.agents ?? [], [dir]);
  const allTags = useMemo(() => dir?.all_tags ?? [], [dir]);
  const allGroups = useMemo(() => dir?.all_groups ?? [], [dir]);

  const companyNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of companies) map.set(c.id, c.name);
    return map;
  }, [companies]);

  const matchesFilters = useCallback(
    (item: {
      name: string;
      tags: string[];
      groups: string[];
      companyId?: string;
      orgIds?: string[];
      extraText?: string;
    }) => {
      if (selectedTag !== "all" && !item.tags.includes(selectedTag)) return false;
      if (selectedGroup !== "all" && !item.groups.includes(selectedGroup)) return false;
      if (selectedCompanyFilter !== "all") {
        const matchCo =
          item.companyId === selectedCompanyFilter ||
          (item.orgIds || []).includes(selectedCompanyFilter);
        if (!matchCo) return false;
      }
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.extraText || "").toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q)) ||
        item.groups.some((g) => g.toLowerCase().includes(q))
      );
    },
    [search, selectedTag, selectedGroup, selectedCompanyFilter]
  );

  const filteredCompanies = useMemo(
    () =>
      companies.filter((c) =>
        matchesFilters({
          name: c.name,
          tags: c.tags,
          groups: c.groups,
          companyId: c.id,
          orgIds: c.skillpass_org_id ? [c.skillpass_org_id] : [],
          extraText: `${c.tax_number} ${c.industry} ${c.email} ${c.skillpass_org_name}`,
        })
      ),
    [companies, matchesFilters]
  );

  const filteredPeople = useMemo(
    () =>
      people.filter((p) =>
        matchesFilters({
          name: p.name,
          tags: p.tags,
          groups: p.groups,
          companyId: p.company_id,
          orgIds: p.organization_ids,
          extraText: `${p.email} ${p.company} ${p.title} ${p.skillpass_id}`,
        })
      ),
    [people, matchesFilters]
  );

  const filteredAgents = useMemo(
    () =>
      agents.filter((a) =>
        matchesFilters({
          name: a.name,
          tags: a.tags,
          groups: a.groups,
          companyId: a.company_id,
          orgIds: a.organization_ids,
          extraText: `${a.provider} ${a.model_name} ${a.notes}`,
        })
      ),
    [agents, matchesFilters]
  );

  const splitCsv = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);

  const openCompanyEditor = (c?: CompanyDto) => {
    setEditingCompanyId(c?.id || null);
    setCoName(c?.name || "");
    setCoType(c?.company_type || "client");
    setCoParentId(c?.parent_company_id || "");
    setCoTax(c?.tax_number || "");
    setCoReg(c?.registration_number || "");
    setCoIndustry(c?.industry || "");
    setCoWebsite(c?.website || "");
    setCoEmail(c?.email || "");
    setCoPhone(c?.phone || "");
    setCoAddress(c?.address || "");
    setCoBilling(c?.billing_address || "");
    setCoIban(c?.bank_iban || "");
    setCoSpOrgId(c?.skillpass_org_id || "");
    setCoSpOrgName(c?.skillpass_org_name || "");
    setCoTags((c?.tags || []).join(", "));
    setCoGroups((c?.groups || []).join(", "));
    setCoNotes(c?.notes || "");
    setCompanyModalOpen(true);
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!coName.trim()) return;
    try {
      await api.upsertCompany({
        id: editingCompanyId || undefined,
        name: coName.trim(),
        company_type: coType,
        parent_company_id: coParentId,
        tax_number: coTax.trim(),
        registration_number: coReg.trim(),
        industry: coIndustry.trim(),
        website: coWebsite.trim(),
        email: coEmail.trim(),
        phone: coPhone.trim(),
        address: coAddress.trim(),
        billing_address: coBilling.trim(),
        bank_iban: coIban.trim(),
        skillpass_org_id: coSpOrgId.trim(),
        skillpass_org_name: coSpOrgName.trim(),
        tags: splitCsv(coTags),
        groups: splitCsv(coGroups),
        notes: coNotes,
      });
      setCompanyModalOpen(false);
      await loadAll();
      onShowToast(editingCompanyId ? "Cégprofil frissítve." : "Új cég létrehozva.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const openPersonEditor = (p?: PersonDirectoryDto) => {
    setEditingPersonId(p?.id || null);
    setPName(p?.name || "");
    setPTitle(p?.title || "");
    setPEmail(p?.email || "");
    setPPhone(p?.phone || "");
    setPRole(p?.role_tag || "colleague");
    setPSkillPassId(p?.skillpass_id || "");
    setPCompanyId(p?.company_id || "");
    setPOrgIds((p?.organization_ids || []).join(", "));
    setPTags((p?.tags || []).join(", "));
    setPGroups((p?.groups || []).join(", "));
    setPNotes(p?.notes || "");
    setPersonModalOpen(true);
  };

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pName.trim()) return;
    try {
      await api.upsertPersonDirectory({
        id: editingPersonId || undefined,
        name: pName.trim(),
        title: pTitle.trim(),
        email: pEmail.trim(),
        phone: pPhone.trim(),
        role_tag: pRole,
        skillpass_id: pSkillPassId.trim(),
        company_id: pCompanyId,
        company: companyNameById.get(pCompanyId) || "",
        organization_ids: splitCsv(pOrgIds),
        tags: splitCsv(pTags),
        groups: splitCsv(pGroups),
        notes: pNotes,
      });
      setPersonModalOpen(false);
      await loadAll();
      onShowToast(editingPersonId ? "Kapcsolat frissítve." : "Új személy mentve.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const openAgentMetaEditor = (a: AgentDirectoryEntryDto) => {
    setEditingAgent(a);
    setAgCompanyId(a.company_id || "");
    setAgOrgIds((a.organization_ids || []).join(", "));
    setAgTags((a.tags || []).join(", "));
    setAgGroups((a.groups || []).join(", "));
    setAgNotes(a.notes || "");
  };

  const handleSaveAgentMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAgent) return;
    try {
      await api.saveAgentContactMeta(editingAgent.id, {
        company_id: agCompanyId,
        organization_ids: splitCsv(agOrgIds),
        tags: splitCsv(agTags),
        groups: splitCsv(agGroups),
        notes: agNotes,
      });
      setEditingAgent(null);
      await loadAll();
      onShowToast("Agent címkék és szervezeti hozzárendelés mentve.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  return (
    <div className="suite-page">
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Users size={22} color="#2563eb" />
          <div>
            <h2 style={{ margin: 0 }}>ContactsPass — Cégek, Emberek, Agentek & Szervezetek</h2>
            <div className="muted-sm">
              {isHu
                ? "Teljes CRM és címtár: ügyfelek, beszállítók, cégcsoportok SkillPass.id szervezeti profillal, emberek és AgentPass agentek címkékkel és csoportokkal."
                : "Unified directory for companies, people, and AgentPass agents with SkillPass.id org links, tags and groups."}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <div className="superapp-search" style={{ minWidth: 200 }}>
            <Search size={14} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHu ? "Név, adószám, címke, cég..." : "Search..."}
            />
          </div>
          <button
            type="button"
            className="btn-sm primary"
            onClick={() => openCompanyEditor()}
          >
            <Building2 size={14} /> + Új cég
          </button>
          <button
            type="button"
            className="btn-sm primary"
            onClick={() => openPersonEditor()}
          >
            <UserPlus size={14} /> + Új személy
          </button>
          <button type="button" className="icon-btn" onClick={loadAll}>
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {/* Category Tabs */}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <div className="seg-group">
          <button
            type="button"
            className={`seg-btn ${entityTab === "all" ? "active" : ""}`}
            onClick={() => setEntityTab("all")}
          >
            Mind ({filteredCompanies.length + filteredPeople.length + filteredAgents.length})
          </button>
          <button
            type="button"
            className={`seg-btn ${entityTab === "companies" ? "active" : ""}`}
            onClick={() => setEntityTab("companies")}
          >
            <Building2 size={14} /> Cégek ({filteredCompanies.length})
          </button>
          <button
            type="button"
            className={`seg-btn ${entityTab === "people" ? "active" : ""}`}
            onClick={() => setEntityTab("people")}
          >
            <Users size={14} /> Emberek ({filteredPeople.length})
          </button>
          <button
            type="button"
            className={`seg-btn ${entityTab === "agents" ? "active" : ""}`}
            onClick={() => setEntityTab("agents")}
          >
            <Bot size={14} /> Agentek ({filteredAgents.length})
          </button>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(selectedTag !== "all" || selectedGroup !== "all" || selectedCompanyFilter !== "all") && (
            <button
              type="button"
              className="btn-xs danger"
              onClick={() => {
                setSelectedTag("all");
                setSelectedGroup("all");
                setSelectedCompanyFilter("all");
              }}
            >
              <X size={12} /> Szűrők törlése
            </button>
          )}
        </div>
      </div>

      <div className="contacts-shell">
        {/* Left Sidebar: Tags, Groups, Companies/Orgs */}
        <aside className="contacts-sidebar">
          <div className="drive-detail-card" style={{ gap: 10 }}>
            <div>
              <strong style={{ fontSize: 12.5 }}>🏢 Cégek / Szervezetek</strong>
              <div className="contacts-filter-list">
                <button
                  type="button"
                  className={`contacts-filter-item ${selectedCompanyFilter === "all" ? "active" : ""}`}
                  onClick={() => setSelectedCompanyFilter("all")}
                >
                  <span>Minden cég & szervezet</span>
                  <span className="pill-badge">{companies.length}</span>
                </button>
                {companies.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`contacts-filter-item ${selectedCompanyFilter === c.id ? "active" : ""}`}
                    onClick={() => setSelectedCompanyFilter(c.id)}
                  >
                    <span className="truncate">{c.name}</span>
                    <span className="pill-badge">
                      {COMPANY_TYPE_LABELS[c.company_type] || c.company_type}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <strong style={{ fontSize: 12.5 }}>👥 Csoportok</strong>
              <div className="prj-preset-chips" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className={`prj-preset-chip ${selectedGroup === "all" ? "active" : ""}`}
                  onClick={() => setSelectedGroup("all")}
                >
                  Mind
                </button>
                {allGroups.map((g) => (
                  <button
                    key={g}
                    type="button"
                    className={`prj-preset-chip ${selectedGroup === g ? "active" : ""}`}
                    onClick={() => setSelectedGroup(g === selectedGroup ? "all" : g)}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <strong style={{ fontSize: 12.5 }}>🏷️ Címkék</strong>
              <div className="prj-preset-chips" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className={`prj-preset-chip ${selectedTag === "all" ? "active" : ""}`}
                  onClick={() => setSelectedTag("all")}
                >
                  Mind
                </button>
                {allTags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`prj-preset-chip ${selectedTag === t ? "active" : ""}`}
                    onClick={() => setSelectedTag(t === selectedTag ? "all" : t)}
                  >
                    #{t}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </aside>

        {/* Main Directory Content */}
        <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>
          {loading ? (
            <div className="superapp-empty">Címtár betöltése...</div>
          ) : (
            <>
              {/* COMPANIES */}
              {(entityTab === "all" || entityTab === "companies") && (
                <section>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 6 }}>
                      <Building2 size={16} color="#2563eb" /> Cégek & Cégcsoportok ({filteredCompanies.length})
                    </h3>
                    <button type="button" className="btn-xs" onClick={() => openCompanyEditor()}>
                      <Plus size={12} /> Új cég
                    </button>
                  </div>
                  {filteredCompanies.length === 0 ? (
                    <div className="muted-sm">Nincs cég ebben a nézetben.</div>
                  ) : (
                    <div className="suite-card-list">
                      {filteredCompanies.map((c) => {
                        const parentName = c.parent_company_id
                          ? companyNameById.get(c.parent_company_id)
                          : undefined;
                        return (
                          <article key={c.id} className="drive-detail-card">
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                              <div>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                  <strong>{c.name}</strong>
                                  <span className="pill-badge">
                                    {COMPANY_TYPE_LABELS[c.company_type] || c.company_type}
                                  </span>
                                  {c.skillpass_org_id && (
                                    <span className="pill-badge online">
                                      🔗 SkillPass.id Org: {c.skillpass_org_name || c.skillpass_org_id}
                                    </span>
                                  )}
                                </div>
                                {parentName && (
                                  <div className="muted-sm">Cégcsoport: <strong>{parentName}</strong></div>
                                )}
                              </div>
                              <div style={{ display: "flex", gap: 4 }}>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  onClick={() => openCompanyEditor(c)}
                                  title="Szerkesztés"
                                >
                                  <Edit3 size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  onClick={async () => {
                                    await api.deleteCompany(c.id);
                                    await loadAll();
                                  }}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>

                            <div className="muted-sm" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                              {c.tax_number && <span>Adószám: {c.tax_number}</span>}
                              {c.registration_number && <span>Cgj.: {c.registration_number}</span>}
                              {c.industry && <span>Iparág: {c.industry}</span>}
                              {c.email && <span><Mail size={11} /> {c.email}</span>}
                              {c.phone && <span><Phone size={11} /> {c.phone}</span>}
                              {c.website && (
                                <a
                                  href={c.website}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    openExternalBrowserUrl(c.website);
                                  }}
                                >
                                  <Globe size={11} /> Weboldal
                                </a>
                              )}
                            </div>

                            {(c.tags.length > 0 || c.groups.length > 0) && (
                              <div className="keep-labels">
                                {c.groups.map((g) => (
                                  <span key={`g-${g}`} className="pill-badge">
                                    👥 {g}
                                  </span>
                                ))}
                                {c.tags.map((t) => (
                                  <span key={`t-${t}`} className="keep-chip">
                                    #{t}
                                  </span>
                                ))}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* PEOPLE */}
              {(entityTab === "all" || entityTab === "people") && (
                <section>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 6 }}>
                      <Users size={16} color="#10b981" /> Emberek ({filteredPeople.length})
                    </h3>
                    <button type="button" className="btn-xs" onClick={() => openPersonEditor()}>
                      <Plus size={12} /> Új személy
                    </button>
                  </div>
                  {filteredPeople.length === 0 ? (
                    <div className="muted-sm">Nincs személy ebben a nézetben.</div>
                  ) : (
                    <div className="suite-card-list">
                      {filteredPeople.map((p) => {
                        const coName = p.company_id
                          ? companyNameById.get(p.company_id) || p.company
                          : p.company;
                        return (
                          <article key={p.id} className="drive-detail-card">
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                              <div>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                  <strong>{p.name}</strong>
                                  <span className="pill-badge">{p.role_tag}</span>
                                  {p.title && <span className="muted-sm">· {p.title}</span>}
                                </div>
                                {coName && <div className="muted-sm">🏢 {coName}</div>}
                              </div>
                              <div style={{ display: "flex", gap: 4 }}>
                                {onOpenTalkPass && (
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    onClick={onOpenTalkPass}
                                    title="Üzenet TalkPass-ban"
                                  >
                                    <MessageSquare size={12} /> Chat
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="icon-btn"
                                  onClick={() => openPersonEditor(p)}
                                  title="Szerkesztés & Címkézés"
                                >
                                  <Edit3 size={13} />
                                </button>
                                {p.source === "manual" && (
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    onClick={async () => {
                                      await api.deleteContact(p.id);
                                      await loadAll();
                                    }}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="muted-sm" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                              {p.email && <span>✉️ {p.email}</span>}
                              {p.phone && <span>📞 {p.phone}</span>}
                              {p.skillpass_id && <span>🆔 {p.skillpass_id}</span>}
                              <span className="pill-badge">{p.source}</span>
                            </div>

                            {(p.tags.length > 0 || p.groups.length > 0 || p.organization_ids.length > 0) && (
                              <div className="keep-labels">
                                {p.organization_ids.map((o) => (
                                  <span key={`o-${o}`} className="pill-badge online">
                                    🔗 {o}
                                  </span>
                                ))}
                                {p.groups.map((g) => (
                                  <span key={`g-${g}`} className="pill-badge">
                                    👥 {g}
                                  </span>
                                ))}
                                {p.tags.map((t) => (
                                  <span key={`t-${t}`} className="keep-chip">
                                    #{t}
                                  </span>
                                ))}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* AGENTS FROM AGENTPASS */}
              {(entityTab === "all" || entityTab === "agents") && (
                <section>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 6 }}>
                      <Bot size={16} color="#8b5cf6" /> AI Agentek (AgentPass-ból) ({filteredAgents.length})
                    </h3>
                    {onOpenAgentPass && (
                      <button type="button" className="btn-xs" onClick={onOpenAgentPass}>
                        <FolderOpen size={12} /> Megnyitás AgentPass-ban
                      </button>
                    )}
                  </div>
                  {filteredAgents.length === 0 ? (
                    <div className="muted-sm">Nincs agent ebben a nézetben.</div>
                  ) : (
                    <div className="suite-card-list">
                      {filteredAgents.map((a) => {
                        const coName = a.company_id ? companyNameById.get(a.company_id) : undefined;
                        return (
                          <article key={a.id} className="drive-detail-card">
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                              <div>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                  <strong>{a.name}</strong>
                                  <span className="pill-badge">{a.provider}</span>
                                  <span className={`pill-badge ${a.status === "ready" || a.status === "detected" ? "online" : ""}`}>
                                    {a.status}
                                  </span>
                                </div>
                                <div className="muted-sm">
                                  Modell: {a.model_name || "alapértelmezett"}
                                  {coName ? ` · 🏢 ${coName}` : ""}
                                </div>
                              </div>
                              <button
                                type="button"
                                className="btn-xs"
                                onClick={() => openAgentMetaEditor(a)}
                              >
                                <Tag size={12} /> Címke / Szervezet
                              </button>
                            </div>

                            {a.notes && <div className="muted-sm">{a.notes}</div>}

                            {(a.tags.length > 0 || a.groups.length > 0 || a.organization_ids.length > 0) && (
                              <div className="keep-labels">
                                {a.organization_ids.map((o) => (
                                  <span key={`o-${o}`} className="pill-badge online">
                                    🔗 {o}
                                  </span>
                                ))}
                                {a.groups.map((g) => (
                                  <span key={`g-${g}`} className="pill-badge">
                                    👥 {g}
                                  </span>
                                ))}
                                {a.tags.map((t) => (
                                  <span key={`t-${t}`} className="keep-chip">
                                    #{t}
                                  </span>
                                ))}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {/* Company Full Profile Modal */}
      {companyModalOpen && (
        <div className="modal-backdrop" onClick={() => setCompanyModalOpen(false)}>
          <div
            className="modal-box"
            style={{ maxWidth: 660 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h3>{editingCompanyId ? "Cégprofil szerkesztése" : "Új cég / szervezet létrehozása"}</h3>
              <button type="button" className="icon-btn" onClick={() => setCompanyModalOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveCompany} className="task-modal-form">
              <div className="prj-datasheet-grid">
                <label className="task-modal-field">
                  <span>Cégnév *</span>
                  <input required value={coName} onChange={(e) => setCoName(e.target.value)} />
                </label>
                <label className="task-modal-field">
                  <span>Típus</span>
                  <select value={coType} onChange={(e) => setCoType(e.target.value)}>
                    <option value="client">Ügyfél</option>
                    <option value="supplier">Beszállító</option>
                    <option value="group">Cégcsoport / Holding</option>
                    <option value="partner">Partner</option>
                    <option value="own">Saját vállalkozás</option>
                  </select>
                </label>
                <label className="task-modal-field">
                  <span>Szülő Cégcsoport (opcionális)</span>
                  <select value={coParentId} onChange={(e) => setCoParentId(e.target.value)}>
                    <option value="">— Önálló cég —</option>
                    {companies
                      .filter((x) => x.id !== editingCompanyId)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="task-modal-field">
                  <span>Iparág</span>
                  <input value={coIndustry} onChange={(e) => setCoIndustry(e.target.value)} placeholder="pl. AI / Szoftver / Gyártás" />
                </label>
                <label className="task-modal-field">
                  <span>Adószám</span>
                  <input value={coTax} onChange={(e) => setCoTax(e.target.value)} placeholder="12345678-2-41" />
                </label>
                <label className="task-modal-field">
                  <span>Cégjegyzékszám</span>
                  <input value={coReg} onChange={(e) => setCoReg(e.target.value)} placeholder="01-09-..." />
                </label>
                <label className="task-modal-field">
                  <span>E-mail</span>
                  <input value={coEmail} onChange={(e) => setCoEmail(e.target.value)} />
                </label>
                <label className="task-modal-field">
                  <span>Telefon</span>
                  <input value={coPhone} onChange={(e) => setCoPhone(e.target.value)} />
                </label>
                <label className="task-modal-field">
                  <span>Weboldal</span>
                  <input value={coWebsite} onChange={(e) => setCoWebsite(e.target.value)} placeholder="https://..." />
                </label>
                <label className="task-modal-field">
                  <span>Bankszámla / IBAN</span>
                  <input value={coIban} onChange={(e) => setCoIban(e.target.value)} />
                </label>
                <label className="task-modal-field">
                  <span>Székhely cím</span>
                  <input value={coAddress} onChange={(e) => setCoAddress(e.target.value)} />
                </label>
                <label className="task-modal-field">
                  <span>Számlázási cím</span>
                  <input value={coBilling} onChange={(e) => setCoBilling(e.target.value)} />
                </label>
              </div>

              {/* SkillPass.id Org link */}
              <div className="studio-pillar-box">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 12.5 }}>
                    <Link2 size={13} style={{ verticalAlign: "middle" }} /> Összekötés SkillPass.id Szervezet profillal
                  </strong>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => openExternalBrowserUrl("https://skillpass.id/hu/account/dashboard")}
                  >
                    <ExternalLink size={12} /> SkillPass.id Szervezetek
                  </button>
                </div>
                {skillpassOrgs.length > 0 && (
                  <div className="prj-preset-chips">
                    {skillpassOrgs.map((o) => (
                      <button
                        key={o.org_id}
                        type="button"
                        className={`prj-preset-chip ${coSpOrgId === o.org_id ? "active" : ""}`}
                        onClick={() => {
                          setCoSpOrgId(o.org_id);
                          setCoSpOrgName(o.org_name);
                        }}
                      >
                        🔗 {o.org_name}
                      </button>
                    ))}
                  </div>
                )}
                <div className="task-meta-grid">
                  <label className="task-modal-field">
                    <span>SkillPass.id Org ID</span>
                    <input value={coSpOrgId} onChange={(e) => setCoSpOrgId(e.target.value)} placeholder="org_..." />
                  </label>
                  <label className="task-modal-field">
                    <span>Szervezet neve</span>
                    <input value={coSpOrgName} onChange={(e) => setCoSpOrgName(e.target.value)} placeholder="SuperSkiller Org" />
                  </label>
                </div>
              </div>

              <div className="task-meta-grid">
                <label className="task-modal-field">
                  <span>Címkék (vesszővel)</span>
                  <input value={coTags} onChange={(e) => setCoTags(e.target.value)} placeholder="VIP, szerződött, B2B" />
                </label>
                <label className="task-modal-field">
                  <span>Csoportok (vesszővel)</span>
                  <input value={coGroups} onChange={(e) => setCoGroups(e.target.value)} placeholder="Beszállítók, Kiemelt Ügyfelek" />
                </label>
              </div>
              <label className="task-modal-field">
                <span>Megjegyzés</span>
                <textarea rows={2} value={coNotes} onChange={(e) => setCoNotes(e.target.value)} />
              </label>

              <div className="modal-actions">
                <button type="button" className="btn-sm" onClick={() => setCompanyModalOpen(false)}>
                  Mégse
                </button>
                <button type="submit" className="btn-primary">
                  Cégprofil mentése
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Person Modal */}
      {personModalOpen && (
        <div className="modal-backdrop" onClick={() => setPersonModalOpen(false)}>
          <div className="modal-box" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{editingPersonId ? "Kapcsolat szerkesztése" : "Új személy hozzáadása"}</h3>
              <button type="button" className="icon-btn" onClick={() => setPersonModalOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSavePerson} className="task-modal-form">
              <div className="task-meta-grid">
                <label className="task-modal-field">
                  <span>Teljes név *</span>
                  <input required value={pName} onChange={(e) => setPName(e.target.value)} />
                </label>
                <label className="task-modal-field">
                  <span>Beosztás</span>
                  <input value={pTitle} onChange={(e) => setPTitle(e.target.value)} placeholder="pl. Ügyvezető / CTO" />
                </label>
                <label className="task-modal-field">
                  <span>E-mail</span>
                  <input value={pEmail} onChange={(e) => setPEmail(e.target.value)} />
                </label>
                <label className="task-modal-field">
                  <span>Telefon</span>
                  <input value={pPhone} onChange={(e) => setPPhone(e.target.value)} />
                </label>
                <label className="task-modal-field">
                  <span>Cég hozzárendelése</span>
                  <select value={pCompanyId} onChange={(e) => setPCompanyId(e.target.value)}>
                    <option value="">— Nincs cég —</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="task-modal-field">
                  <span>Szerepkör</span>
                  <select value={pRole} onChange={(e) => setPRole(e.target.value)}>
                    <option value="colleague">Munkatárs</option>
                    <option value="client">Ügyfél</option>
                    <option value="partner">Partner</option>
                    <option value="supplier">Beszállító</option>
                  </select>
                </label>
                <label className="task-modal-field">
                  <span>SkillPass.ID</span>
                  <input value={pSkillPassId} onChange={(e) => setPSkillPassId(e.target.value)} placeholder="sub / email" />
                </label>
                <label className="task-modal-field">
                  <span>Szervezet ID-k (vesszővel)</span>
                  <input value={pOrgIds} onChange={(e) => setPOrgIds(e.target.value)} placeholder="org_..." />
                </label>
                <label className="task-modal-field">
                  <span>Címkék</span>
                  <input value={pTags} onChange={(e) => setPTags(e.target.value)} placeholder="VIP, döntéshozó" />
                </label>
                <label className="task-modal-field">
                  <span>Csoportok</span>
                  <input value={pGroups} onChange={(e) => setPGroups(e.target.value)} placeholder="Sales, Marketing" />
                </label>
              </div>
              <label className="task-modal-field">
                <span>Megjegyzés</span>
                <textarea rows={2} value={pNotes} onChange={(e) => setPNotes(e.target.value)} />
              </label>
              <div className="modal-actions">
                <button type="button" className="btn-sm" onClick={() => setPersonModalOpen(false)}>
                  Mégse
                </button>
                <button type="submit" className="btn-primary">
                  Mentés
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Agent Meta Tagging Modal */}
      {editingAgent && (
        <div className="modal-backdrop" onClick={() => setEditingAgent(null)}>
          <div className="modal-box" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Agent besorolása: {editingAgent.name}</h3>
              <button type="button" className="icon-btn" onClick={() => setEditingAgent(null)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveAgentMeta} className="task-modal-form">
              <label className="task-modal-field">
                <span>Cég hozzárendelése</span>
                <select value={agCompanyId} onChange={(e) => setAgCompanyId(e.target.value)}>
                  <option value="">— Nincs cég —</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="task-modal-field">
                <span>Szervezet ID-k (vesszővel)</span>
                <input value={agOrgIds} onChange={(e) => setAgOrgIds(e.target.value)} placeholder="org_..." />
              </label>
              <label className="task-modal-field">
                <span>Címkék (vesszővel)</span>
                <input value={agTags} onChange={(e) => setAgTags(e.target.value)} placeholder="rust, code-review, dev" />
              </label>
              <label className="task-modal-field">
                <span>Csoportok / Squad (vesszővel)</span>
                <input value={agGroups} onChange={(e) => setAgGroups(e.target.value)} placeholder="Fejlesztés, Ügyfélszolgálat" />
              </label>
              <label className="task-modal-field">
                <span>Megjegyzés</span>
                <textarea rows={2} value={agNotes} onChange={(e) => setAgNotes(e.target.value)} />
              </label>
              <div className="modal-actions">
                <button type="button" className="btn-sm" onClick={() => setEditingAgent(null)}>
                  Mégse
                </button>
                <button type="submit" className="btn-primary">
                  Mentés
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
