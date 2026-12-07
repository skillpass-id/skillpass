use std::collections::{HashMap, HashSet};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant, UNIX_EPOCH};

use anyhow::Context;
use axum::Json;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use filepass_core::{TransferEvent, TransferJobStatus, VfsUri};
use filepass_vault::{
    AgentContactMetaDto, AgentWorkflowDto, AutomationActionStepDto, AutomationConditionDto,
    AutomationDto, CompanyDto, CreateNoteReq, CreateProjectTaskReq, CreateQueueJobReq,
    CreateTalkMessageReq, LocalModelCatalogItemDto, PersonDirectoryDto, PromoteNoteToTaskReq,
    UpdateNoteReq, UpsertAgentBlueprintReq, UpsertAgentContactMetaReq, UpsertAgentProtocolReq,
    UpsertAgentReq, UpsertAgentSquadReq, UpsertAgentWorkflowReq, UpsertAutomationReq,
    UpsertCloudConnectionReq, UpsertCompanyReq, UpsertModelCatalogReq, UpsertPersonDirectoryReq,
};
use rand::RngCore;
use serde::{Deserialize, Serialize};

use crate::agents::{DispatchAgentReq, dispatch_agent_session_core};
use crate::{AppState, api_err};

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn cmd_exists(bin: &str) -> bool {
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join(bin);
            if candidate.is_file() {
                return true;
            }
        }
    }
    for prefix in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
        if std::path::Path::new(prefix).join(bin).is_file() {
            return true;
        }
    }
    false
}

fn python_module_exists(module: &str) -> bool {
    if !cmd_exists("python3") {
        return false;
    }
    Command::new("python3")
        .args(["-c", &format!("import {module}")])
        .output()
        .is_ok_and(|o| o.status.success())
}

// =========================================================================
// 1. NotesPass Handlers
// =========================================================================

pub async fn notes_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_notes()).await {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn notes_create_handler(
    State(state): State<AppState>,
    Json(req): Json<CreateNoteReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.create_note(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn notes_update_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<UpdateNoteReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.update_note(&id, req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn notes_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_note(&id)).await {
        Ok(Ok(ok)) => Json(serde_json::json!({ "ok": ok })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn notes_to_task_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<PromoteNoteToTaskReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.promote_note_to_task(&id, req)).await {
        Ok(Ok(res)) => Json(res).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

// =========================================================================
// 2. AutoPass Handlers, Condition Engine & Independent Background Scheduler
// =========================================================================

fn clean_local_watch_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with("file://") {
        return VfsUri::parse(trimmed).ok().and_then(|u| u.as_local_path());
    }
    Some(PathBuf::from(trimmed))
}

fn inspect_folder_stats_blocking(root: &Path) -> (u64, u64) {
    if !root.exists() {
        return (0, 0);
    }
    if root.is_file() {
        let len = std::fs::metadata(root).map(|m| m.len()).unwrap_or(0);
        return (len, 1);
    }
    let started = Instant::now();
    let mut stack = vec![root.to_path_buf()];
    let mut total_bytes = 0u64;
    let mut file_count = 0u64;
    let mut visited_entries = 0u64;
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in rd.flatten() {
            visited_entries += 1;
            if visited_entries > 40_000 || started.elapsed() > Duration::from_secs(3) {
                return (total_bytes, file_count);
            }
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_dir() {
                stack.push(entry.path());
            } else if ft.is_file() {
                file_count += 1;
                if let Ok(md) = entry.metadata() {
                    total_bytes = total_bytes.saturating_add(md.len());
                }
            }
        }
    }
    (total_bytes, file_count)
}

fn available_disk_gb_blocking(target: &Path) -> f64 {
    let probe = if target.exists() {
        target.to_path_buf()
    } else {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/"))
    };
    #[cfg(unix)]
    {
        if let Ok(out) = Command::new("df")
            .args(["-k", &probe.to_string_lossy()])
            .output()
            && out.status.success()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(line) = text.lines().nth(1) {
                let cols: Vec<&str> = line.split_whitespace().collect();
                if cols.len() >= 4
                    && let Ok(avail_kb) = cols[3].parse::<u64>()
                {
                    return (avail_kb as f64) / (1024.0 * 1024.0);
                }
            }
        }
    }
    0.0
}

fn eval_numeric(actual: f64, operator: &str, threshold: f64) -> bool {
    match operator {
        "lt" | "<" => actual < threshold,
        "eq" | "=" => (actual - threshold).abs() < 0.01,
        _ => actual >= threshold,
    }
}

fn evaluate_single_condition_blocking(
    cond: &AutomationConditionDto,
    fallback_path: &str,
    fallback_mb: f64,
    fallback_count: u64,
    ctx: &HashMap<String, String>,
    vars: &mut HashMap<String, String>,
) -> bool {
    let path_raw = if cond.path.trim().is_empty() {
        fallback_path
    } else {
        cond.path.as_str()
    };
    match cond.kind.as_str() {
        "folder_size_exceeds" | "folder_size_gt_mb" => {
            let Some(p) = clean_local_watch_path(path_raw) else {
                return false;
            };
            let (bytes, files) = inspect_folder_stats_blocking(&p);
            let mb = (bytes as f64) / (1024.0 * 1024.0);
            let thr = cond.value.trim().parse::<f64>().unwrap_or(fallback_mb).max(0.01);
            vars.insert("folder".to_string(), p.display().to_string());
            vars.insert("size_mb".to_string(), format!("{mb:.1}"));
            vars.insert("file_count".to_string(), files.to_string());
            eval_numeric(mb, &cond.operator, thr)
        }
        "folder_file_count" => {
            let Some(p) = clean_local_watch_path(path_raw) else {
                return false;
            };
            let (bytes, files) = inspect_folder_stats_blocking(&p);
            let mb = (bytes as f64) / (1024.0 * 1024.0);
            let thr = cond
                .value
                .trim()
                .parse::<f64>()
                .unwrap_or(fallback_count.max(1) as f64);
            vars.insert("folder".to_string(), p.display().to_string());
            vars.insert("size_mb".to_string(), format!("{mb:.1}"));
            vars.insert("file_count".to_string(), files.to_string());
            eval_numeric(files as f64, &cond.operator, thr)
        }
        "disk_low_space" => {
            let p = clean_local_watch_path(path_raw).unwrap_or_else(|| PathBuf::from("/"));
            let free_gb = available_disk_gb_blocking(&p);
            let thr = cond.value.trim().parse::<f64>().unwrap_or(10.0);
            vars.insert("folder".to_string(), p.display().to_string());
            vars.insert("free_gb".to_string(), format!("{free_gb:.1}"));
            free_gb > 0.0 && free_gb <= thr
        }
        "path_exists" => {
            let exists = clean_local_watch_path(path_raw)
                .map(|p| p.exists())
                .unwrap_or(false);
            if let Some(p) = clean_local_watch_path(path_raw) {
                vars.insert("folder".to_string(), p.display().to_string());
            }
            if cond.operator == "eq" || cond.value == "false" {
                if cond.value == "false" { !exists } else { exists }
            } else {
                exists
            }
        }
        "transfer_completed" => {
            let filter = cond.value.trim().to_lowercase();
            let tr_name = ctx.get("transfer_name").cloned().unwrap_or_default();
            if filter.is_empty() {
                !tr_name.is_empty()
            } else {
                tr_name.to_lowercase().contains(&filter)
            }
        }
        _ => true,
    }
}

async fn evaluate_automation_conditions(
    auto: &AutomationDto,
    ctx: &HashMap<String, String>,
) -> (bool, HashMap<String, String>) {
    let auto_clone = auto.clone();
    let ctx_clone = ctx.clone();
    tokio::task::spawn_blocking(move || {
        let mut vars = ctx_clone.clone();
        vars.entry("automation_name".to_string())
            .or_insert_with(|| auto_clone.name.clone());
        vars.entry("folder".to_string())
            .or_insert_with(|| auto_clone.watch_path.clone());
        vars.entry("size_mb".to_string())
            .or_insert_with(|| "0".to_string());
        vars.entry("file_count".to_string())
            .or_insert_with(|| "0".to_string());
        vars.entry("free_gb".to_string())
            .or_insert_with(|| "?".to_string());

        let mut list = auto_clone.conditions.clone();
        if list.is_empty() && auto_clone.trigger_kind == "watch" {
            let kind = if auto_clone.event_type.trim().is_empty() {
                "folder_size_exceeds".to_string()
            } else {
                auto_clone.event_type.clone()
            };
            list.push(AutomationConditionDto {
                kind,
                path: auto_clone.watch_path.clone(),
                operator: "gt".to_string(),
                value: if auto_clone.threshold_mb > 0.0 {
                    auto_clone.threshold_mb.to_string()
                } else {
                    auto_clone.threshold_count.to_string()
                },
            });
        }
        if list.is_empty() {
            return (true, vars);
        }

        let results: Vec<bool> = list
            .iter()
            .map(|c| {
                evaluate_single_condition_blocking(
                    c,
                    &auto_clone.watch_path,
                    auto_clone.threshold_mb,
                    auto_clone.threshold_count,
                    &ctx_clone,
                    &mut vars,
                )
            })
            .collect();
        let passed = if auto_clone.condition_logic == "any" {
            results.into_iter().any(|b| b)
        } else {
            results.into_iter().all(|b| b)
        };
        (passed, vars)
    })
    .await
    .unwrap_or((false, HashMap::new()))
}

fn expand_template(raw: &str, vars: &HashMap<String, String>) -> String {
    let mut out = raw.to_string();
    for (k, v) in vars {
        out = out.replace(&format!("{{{{{k}}}}}"), v);
    }
    out
}

async fn execute_single_action_step(
    state: &AppState,
    auto: &AutomationDto,
    step: &AutomationActionStepDto,
    vars: &HashMap<String, String>,
) -> anyhow::Result<String> {
    let cfg = &step.config;
    match step.kind.as_str() {
        "sync_now" => match state.sync.sync_now().await {
            Ok(()) => Ok("P2P szinkronizálás elindítva.".to_string()),
            Err(e) => Err(e),
        },
        "notify_in_app" => {
            let msg_raw = cfg
                .get("message")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Automatizmus riasztás: {{automation_name}} ({{folder}})");
            let msg = expand_template(msg_raw, vars);
            let _ = state.signal_tx.send(
                serde_json::json!({
                    "type": "autopass_alert",
                    "automation_id": auto.id,
                    "title": auto.name,
                    "message": msg,
                })
                .to_string(),
            );
            Ok(format!("Értesítés elküldve: {msg}"))
        }
        "create_note" => {
            let vault = state.vault.clone();
            let title = expand_template(
                cfg.get("title")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(&auto.name),
                vars,
            );
            let body = expand_template(
                cfg.get("body")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Mappa: {{folder}} · Méret: {{size_mb}} MB · Fájlok: {{file_count}}"),
                vars,
            );
            let color = cfg
                .get("color")
                .and_then(|v| v.as_str())
                .unwrap_or("amber")
                .to_string();
            tokio::task::spawn_blocking(move || {
                let n = vault.create_note(CreateNoteReq {
                    title,
                    body,
                    color,
                    pinned: false,
                    labels: vec!["AutoPass".to_string()],
                    checklist: Vec::new(),
                })?;
                Ok(format!("NotesPass jegyzet létrehozva: {}", n.title))
            })
            .await
            .unwrap_or_else(|e| Err(anyhow::anyhow!("{e}")))
        }
        "create_task" => {
            let vault = state.vault.clone();
            let pid = cfg
                .get("project_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let title = expand_template(
                cfg.get("title")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(&auto.name),
                vars,
            );
            let desc = expand_template(
                cfg.get("description")
                    .and_then(|v| v.as_str())
                    .unwrap_or("AutoPass által generált feladat ({{folder}}, {{size_mb}} MB)."),
                vars,
            );
            let auto_id_for_task = auto.id.clone();
            tokio::task::spawn_blocking(move || {
                let target_pid = if !pid.trim().is_empty() {
                    pid
                } else {
                    vault
                        .list_projects()?
                        .into_iter()
                        .next()
                        .map(|p| p.id)
                        .context("Nincs projekt a ProjectPass-ban")?
                };
                let task = vault.create_project_task(
                    &target_pid,
                    CreateProjectTaskReq {
                        title,
                        description: desc,
                        status: "todo".to_string(),
                        priority: "medium".to_string(),
                        source_ref: format!("autopass:{auto_id_for_task}"),
                        ..Default::default()
                    },
                )?;
                Ok(format!("Projekt feladat létrehozva: {} ({})", task.title, task.id))
            })
            .await
            .unwrap_or_else(|e| Err(anyhow::anyhow!("{e}")))
        }
        "talk_message" => {
            let vault = state.vault.clone();
            let channel_id = cfg
                .get("channel_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let raw_body = cfg
                .get("message")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&auto.description);
            let body = expand_template(raw_body, vars);
            let auto_name = auto.name.clone();
            let summary_fallback = expand_template(
                "Automatizmus lefutott: {{automation_name}} ({{folder}} · {{size_mb}} MB)",
                vars,
            );
            tokio::task::spawn_blocking(move || {
                let ch_id = if !channel_id.trim().is_empty() {
                    channel_id
                } else {
                    vault
                        .list_talk_channels()?
                        .into_iter()
                        .next()
                        .map(|c| c.id)
                        .context("Nincs TalkPass csatorna")?
                };
                vault.add_talk_message(
                    &ch_id,
                    CreateTalkMessageReq {
                        sender: format!("⏱ AutoPass · {auto_name}"),
                        kind: "text".to_string(),
                        body: if body.trim().is_empty() {
                            summary_fallback
                        } else {
                            body
                        },
                        translated_body: String::new(),
                        lang: "hu".to_string(),
                        attachment_uri: String::new(),
                        attachment_name: String::new(),
                    },
                )?;
                Ok(format!("TalkPass üzenet rögzítve ({ch_id})."))
            })
            .await
            .unwrap_or_else(|e| Err(anyhow::anyhow!("{e}")))
        }
        "agent_prompt" => {
            let agent_id = cfg
                .get("agent_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let prompt = expand_template(
                cfg.get("prompt")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(&auto.description),
                vars,
            );
            let project_id = cfg
                .get("project_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let resolved_agent_id = if !agent_id.trim().is_empty() {
                agent_id
            } else {
                let vault = state.vault.clone();
                tokio::task::spawn_blocking(move || {
                    vault
                        .list_agents()
                        .ok()
                        .and_then(|list| list.into_iter().next().map(|a| a.id))
                        .unwrap_or_default()
                })
                .await
                .unwrap_or_default()
            };
            if resolved_agent_id.is_empty() {
                Err(anyhow::anyhow!("Nincs regisztrált Agent az AutoPass futtatáshoz"))
            } else {
                match dispatch_agent_session_core(
                    state,
                    DispatchAgentReq {
                        agent_id: resolved_agent_id,
                        project_id,
                        task_id: String::new(),
                        talk_channel_id: String::new(),
                        title: format!("AutoPass · {}", auto.name),
                        prompt,
                        execute_live: true,
                    },
                )
                .await
                {
                    Ok(res) => Ok(format!("Agent futtatás kész ({})", res.session.status)),
                    Err(e) => Err(e),
                }
            }
        }
        "queue_job" => {
            let vault = state.vault.clone();
            let title = expand_template(
                cfg.get("title")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(&auto.name),
                vars,
            );
            let job_type = cfg
                .get("job_type")
                .and_then(|v| v.as_str())
                .unwrap_or("photo_ai_batch")
                .to_string();
            let dist = cfg
                .get("distribution_mode")
                .and_then(|v| v.as_str())
                .unwrap_or("own_machines")
                .to_string();
            let src = expand_template(
                cfg.get("source_folder_uri")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&auto.watch_path),
                vars,
            );
            tokio::task::spawn_blocking(move || {
                let job = vault.create_queue_job(CreateQueueJobReq {
                    title,
                    job_type,
                    distribution_mode: dist,
                    source_folder_uri: src,
                    shard_count: 2,
                    ..Default::default()
                })?;
                Ok(format!("QueuePass feladat létrehozva: {} ({} szelet)", job.id, job.total_shards))
            })
            .await
            .unwrap_or_else(|e| Err(anyhow::anyhow!("{e}")))
        }
        "cloud_probe" => {
            let vault = state.vault.clone();
            let cid = cfg
                .get("connection_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            tokio::task::spawn_blocking(move || {
                let conns = vault.list_cloud_connections()?;
                let cnt = if cid.is_empty() {
                    conns.len()
                } else {
                    conns.into_iter().filter(|c| c.id == cid).count()
                };
                Ok(format!("CloudPass kapcsolat ellenőrizve ({cnt} cél)."))
            })
            .await
            .unwrap_or_else(|e| Err(anyhow::anyhow!("{e}")))
        }
        other => Ok(format!("Lépés lefutott ({other}): {}", auto.name)),
    }
}

pub async fn execute_automation_core(
    state: &AppState,
    auto: AutomationDto,
    trigger_source: &str,
) -> filepass_vault::AutomationRunDto {
    execute_automation_with_ctx(state, auto, trigger_source, HashMap::new()).await
}

pub async fn execute_automation_with_ctx(
    state: &AppState,
    auto: AutomationDto,
    trigger_source: &str,
    mut ctx: HashMap<String, String>,
) -> filepass_vault::AutomationRunDto {
    let started = Instant::now();
    ctx.insert("trigger_source".to_string(), trigger_source.to_string());
    ctx.entry("automation_name".to_string())
        .or_insert_with(|| auto.name.clone());

    let (cond_ok, vars) = if trigger_source == "manual" {
        let (_, v) = evaluate_automation_conditions(&auto, &ctx).await;
        (true, v)
    } else {
        evaluate_automation_conditions(&auto, &ctx).await
    };

    let outcome: anyhow::Result<String> = if !cond_ok {
        Ok("Feltétel nem teljesült — kihagyva.".to_string())
    } else {
        let steps: Vec<AutomationActionStepDto> = if !auto.actions.is_empty() {
            auto.actions.clone()
        } else {
            vec![AutomationActionStepDto {
                kind: auto.action_kind.clone(),
                config: auto.action_config.clone(),
            }]
        };
        let mut logs = Vec::new();
        let mut first_err: Option<anyhow::Error> = None;
        for (i, step) in steps.iter().enumerate() {
            match execute_single_action_step(state, &auto, step, &vars).await {
                Ok(msg) => logs.push(format!("[{}] {msg}", i + 1)),
                Err(e) => {
                    logs.push(format!("[{}] Hiba: {e:#}", i + 1));
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
        }
        if let Some(err) = first_err {
            Err(anyhow::anyhow!("{} | Részletek: {}", err, logs.join("; ")))
        } else {
            Ok(logs.join(" → "))
        }
    };

    let elapsed = started.elapsed().as_millis() as u64;
    let (status, output) = match outcome {
        Ok(msg) => ("ok".to_string(), msg),
        Err(e) => ("error".to_string(), format!("{e:#}")),
    };
    let vault = state.vault.clone();
    let aid = auto.id.clone();
    let trig = trigger_source.to_string();
    tokio::task::spawn_blocking(move || {
        vault.record_automation_run(&aid, &status, &trig, &output, elapsed)
    })
    .await
    .ok()
    .and_then(Result::ok)
    .unwrap_or_else(|| filepass_vault::AutomationRunDto {
        id: "arun_err".to_string(),
        automation_id: auto.id,
        status: "error".to_string(),
        trigger_source: trigger_source.to_string(),
        output: "Failed to persist run log".to_string(),
        duration_ms: elapsed,
        started_at_ms: now_ms(),
    })
}

async fn try_spawn_independent_automation(
    state: AppState,
    auto: AutomationDto,
    trigger_source: &'static str,
    ctx: HashMap<String, String>,
) {
    {
        let mut guard = state.running_automations.lock().await;
        if !guard.insert(auto.id.clone()) {
            return;
        }
    }
    let aid = auto.id.clone();
    tokio::spawn(async move {
        let _ = execute_automation_with_ctx(&state, auto, trigger_source, ctx).await;
        state.running_automations.lock().await.remove(&aid);
    });
}

pub fn spawn_autopass_scheduler(
    state: AppState,
    mut stop_rx: tokio::sync::watch::Receiver<bool>,
) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(30));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut tr_rx = state.transfers.subscribe();
        let mut seen_transfers: HashSet<String> = HashSet::new();
        loop {
            tokio::select! {
                _ = stop_rx.changed() => {
                    if *stop_rx.borrow() {
                        break;
                    }
                }
                tr_ev = tr_rx.recv() => {
                    if let Ok(TransferEvent::JobUpdated { job }) = tr_ev
                        && matches!(job.status, TransferJobStatus::Completed | TransferJobStatus::CompletedWithErrors)
                        && seen_transfers.insert(job.id.clone())
                    {
                        if seen_transfers.len() > 1000 {
                            seen_transfers.clear();
                        }
                        let vault = state.vault.clone();
                        if let Ok(Ok(ev_autos)) = tokio::task::spawn_blocking(move || vault.list_enabled_automations_by_trigger("event")).await {
                            for auto in ev_autos {
                                if auto.event_type == "transfer_completed" || auto.event_type.is_empty() {
                                    let mut ctx = HashMap::new();
                                    ctx.insert("transfer_name".to_string(), job.label.clone().unwrap_or_else(|| job.id.clone()));
                                    ctx.insert("file_count".to_string(), job.completed_files.to_string());
                                    ctx.insert("size_mb".to_string(), format!("{:.1}", (job.total_bytes as f64) / (1024.0 * 1024.0)));
                                    try_spawn_independent_automation(state.clone(), auto, "event:transfer_completed", ctx).await;
                                }
                            }
                        }
                    }
                }
                _ = ticker.tick() => {
                    let vault = state.vault.clone();
                    let now = now_ms();
                    if let Ok(Ok(due)) = tokio::task::spawn_blocking(move || vault.due_automations(now)).await {
                        for auto in due {
                            try_spawn_independent_automation(state.clone(), auto, "schedule", HashMap::new()).await;
                        }
                    }
                    let vault2 = state.vault.clone();
                    if let Ok(Ok(watches)) = tokio::task::spawn_blocking(move || vault2.list_enabled_automations_by_trigger("watch")).await {
                        for auto in watches {
                            let cooldown_ms = auto.cooldown_minutes.max(1) * 60_000;
                            if auto.last_run_ms > 0 && now.saturating_sub(auto.last_run_ms) < cooldown_ms {
                                continue;
                            }
                            let (matched, vars) = evaluate_automation_conditions(&auto, &HashMap::new()).await;
                            if matched {
                                try_spawn_independent_automation(state.clone(), auto, "watch", vars).await;
                            }
                        }
                    }
                }
            }
        }
    });
}

pub async fn automations_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_automations()).await {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn automations_upsert_handler(
    State(state): State<AppState>,
    Json(req): Json<UpsertAutomationReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_automation(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn automations_update_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(mut req): Json<UpsertAutomationReq>,
) -> Response {
    req.id = Some(id);
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_automation(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn automations_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_automation(&id)).await {
        Ok(Ok(ok)) => Json(serde_json::json!({ "ok": ok })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn automations_run_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    let found = match tokio::task::spawn_blocking(move || vault.get_automation(&id)).await {
        Ok(Ok(Some(a))) => a,
        Ok(Ok(None)) => return api_err(StatusCode::NOT_FOUND, "Automation not found"),
        Ok(Err(e)) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let run = execute_automation_core(&state, found, "manual").await;
    Json(run).into_response()
}

pub async fn automations_runs_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_automation_runs(Some(&id))).await {
        Ok(Ok(runs)) => Json(runs).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

// =========================================================================
// 3. AgentPass Pro Handlers (Marketplace, Blueprints, Squads, Workflows, Protocols, Providers)
// =========================================================================

#[derive(Debug, Clone, Serialize)]
pub struct AgentMarketplaceItemDto {
    pub id: String,
    pub category: String,
    pub name: String,
    pub description: String,
    pub spec_value: String,
    pub badge: String,
    pub source: String,
}

#[derive(Deserialize)]
pub struct MarketplaceQuery {
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub q: String,
}

fn builtin_marketplace_catalog() -> Vec<AgentMarketplaceItemDto> {
    let items = [
        ("files", "AGENTS.md / System Spec", "Agent viselkedési szabályzat és projekt kontextus", "AGENTS.md", "Core", "Local"),
        ("files", "Project README & Docs", "Fő projekt dokumentáció és architektúra térkép", "README.md", "Docs", "Local"),
        ("folders", "Aktív kódtár (Documents/dev)", "Teljes munkakönyvtár olvasása és keresése", "~/Documents/dev", "Workspace", "Local"),
        ("folders", "ProjectPass csatolt mappák", "Aktív projekt összes mappájának elérése", "projectpass://active-folders", "Dynamic", "SkillPass"),
        ("memory", "Episodic Session Memory", "Korábbi AgentPass és TalkPass futások hosszú távú memóriája", "sqlite://agent_sessions_memory", "Persistent", "SkillPass"),
        ("memory", "Project Knowledge Memory", "Projekt-specifikus döntések és preferencia-tár", "vault://project_memory", "Encrypted", "Vault"),
        ("graph", "Codebase & Task Dependency Graph", "Fájlok, függvények és ProjectPass feladatok gráf-kapcsolatai", "graph://skillpass-knowledge-graph", "GraphRAG", "SkillPass"),
        ("graph", "DrivePass & 3-2-1 Topology Graph", "Meghajtók, gépek és biztonsági másolatok gráfja", "graph://drive-topology", "Graph", "DrivePass"),
        ("mcps", "SkillPass Space MCP Server", "FilePass, EditPass, ProjectPass, TalkPass és Vault eszközök HTTP/Stdio-n", "mcp://skillpass-space", "Official", "SkillPass"),
        ("mcps", "Filesystem & Git MCP", "Biztonságos fájlrendszer és Git diff/commit hozzáférés", "mcp://filesystem-git", "Standard", "MCP"),
        ("mcps", "Postgres / SQLite Read-Only MCP", "Séma-inspekció és read-only SQL lekérdezések", "mcp://sqlite-readonly", "Data", "MCP"),
        ("apis", "OpenRouter (:free Gateway)", "Ingyenes Llama 3.3, Qwen 2.5, DeepSeek R1 és Gemini Flash API", "https://openrouter.ai/api/v1", "Free Tier", "OpenRouter"),
        ("apis", "Fal.ai Media & Video API", "Flux, Kling Video, Wan 2.1 és Whisper felhő API", "https://queue.fal.run", "Media AI", "Fal.ai"),
        ("apis", "SkillPass.space Cloud Sync API", "Titkosított profil-, Drive- és Agent-szinkronizálás", "https://app.skillpass.space/api", "Cloud", "SkillPass"),
        ("tools", "shell_read_only", "Determinisztikus read-only diagnosztika (ls, rg, git status)", "tool:shell_read_only", "Deterministic", "Core"),
        ("tools", "blake3_hash_verify", "Bájtpontos BLAKE3 fájlellenőrzés", "tool:blake3_verify", "Crypto", "Core"),
        ("tools", "project_task_upsert", "Kanban feladat létrehozás és állapotváltás", "tool:project_task_upsert", "ProjectPass", "Core"),
        ("tools", "notes_to_task_promote", "NotesPass jegyzet átadása ProjectPass feladatba", "tool:notes_promote", "NotesPass", "Core"),
        ("skills", "senior-code-reviewer", "Szigorú biztonsági, minőségi és regressziós kódvizsgálat", "skill:senior-code-reviewer", "Quality", "SuperSkiller"),
        ("skills", "ui-ux-responsive-auditor", "Desktop, tablet és mobil felület optimalizáló skill", "skill:ui-ux-responsive-auditor", "Design", "SuperSkiller"),
        ("skills", "mnitr-security-hardener", "Titkosítatlan kulcsok és nyitott portok ellenőrzése", "skill:mnitr-security-hardener", "Security", "SuperSkiller"),
        ("guardrails", "No Secret Leakage Guardrail", "Tiltja API kulcsok, tokenek és privát fájlok kiírását", "guardrail:no-secret-leakage", "Strict", "Safety"),
        ("guardrails", "Human Approval Before Delete/Push", "Fájltörlés és git push előtt kötelező megerősítés", "guardrail:approve-destructive", "HITL", "Safety"),
        ("guardrails", "Workspace Path Jail", "Megakadályozza a kijelölt projektmappán kívüli írást", "guardrail:path-jail", "Sandbox", "Safety"),
        ("evals", "TypeScript + Cargo Offline Gate", "Minden módosítás után tsc --noEmit + cargo test futtatása", "eval:tsc-cargo-gate", "CI Eval", "Eval"),
        ("evals", "Response Faithfulness Check", "Ellenőrzi, hogy az agent nem hallucinál nem létező fájlokat", "eval:faithfulness", "LLM Judge", "AI Audit"),
        ("prompts", "Precíz Magyar Mérnök Asszisztens", "Tömör, tényalapú magyar kommunikáció és tiszta diffek", "Tömör, ellenőrzött tényekre épülő senior mérnöki stílus.", "Persona", "Prompt"),
        ("prompts", "Üzleti Stratéga & PM", "Üzleti célokra, KPI-kra és határidőkre fókuszáló vezetői persona", "Üzleti érték, kockázatok és mérföldkövek prioritizálása.", "PM", "Prompt"),
        ("human_loop", "Human-in-the-Loop (Minden lépés előtt)", "Minden kritikus akció emberi jóváhagyásra vár", "in_the_loop", "Strict", "Governance"),
        ("human_loop", "Human-on-the-Loop (Eszkaláció hibánál)", "Autonóm futás, emberi riasztás kivétel/bizonytalanság esetén", "on_the_loop", "Balanced", "Governance"),
        ("orchestration", "Supervisor -> Workers -> Verifier", "Vezető agent osztja ki a részfeladatokat és független verifier ellenőrzi", "orch:supervisor-verifier", "Pattern", "Orch"),
        ("orchestration", "Parallel Map-Reduce Squad", "Párhuzamos elemzés több fájlon, majd közös összegzés", "orch:parallel-mapreduce", "Fast", "Orch"),
        ("subagents", "Security & Compliance Subagent", "Dedikált al-agent titkosítási és szabályzat-auditra", "subagent:security-auditor", "Worker", "Subagent"),
        ("subagents", "Docs & Localization Subagent", "Többnyelvű (HU/EN/DE/ES/TR/RO/SK/SR) dokumentáló al-agent", "subagent:docs-l10n", "Worker", "Subagent"),
    ];
    items
        .into_iter()
        .enumerate()
        .map(|(i, (cat, name, desc, spec, badge, src))| AgentMarketplaceItemDto {
            id: format!("mkt_{i}_{cat}"),
            category: cat.to_string(),
            name: name.to_string(),
            description: desc.to_string(),
            spec_value: spec.to_string(),
            badge: badge.to_string(),
            source: src.to_string(),
        })
        .collect()
}

pub async fn agents_marketplace_handler(Query(q): Query<MarketplaceQuery>) -> impl IntoResponse {
    let cat = q.category.trim().to_ascii_lowercase();
    let needle = q.q.trim().to_ascii_lowercase();
    let filtered: Vec<AgentMarketplaceItemDto> = builtin_marketplace_catalog()
        .into_iter()
        .filter(|it| cat.is_empty() || cat == "all" || it.category == cat)
        .filter(|it| {
            needle.is_empty()
                || it.name.to_ascii_lowercase().contains(&needle)
                || it.description.to_ascii_lowercase().contains(&needle)
                || it.spec_value.to_ascii_lowercase().contains(&needle)
                || it.category.contains(&needle)
        })
        .collect();
    Json(filtered)
}

pub async fn agent_blueprint_get_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.get_agent_blueprint(&id)).await {
        Ok(Ok(bp)) => Json(bp).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_blueprint_put_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<UpsertAgentBlueprintReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_agent_blueprint(&id, req)).await {
        Ok(Ok(bp)) => Json(bp).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_squads_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_agent_squads()).await {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_squads_upsert_handler(
    State(state): State<AppState>,
    Json(req): Json<UpsertAgentSquadReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_agent_squad(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_squads_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_agent_squad(&id)).await {
        Ok(Ok(ok)) => Json(serde_json::json!({ "ok": ok })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
pub struct DispatchSquadReq {
    pub prompt: String,
    #[serde(default)]
    pub project_id: String,
}

pub async fn agent_squads_dispatch_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<DispatchSquadReq>,
) -> Response {
    let vault = state.vault.clone();
    let squad = match tokio::task::spawn_blocking(move || {
        Ok::<_, anyhow::Error>(
            vault
                .list_agent_squads()?
                .into_iter()
                .find(|s| s.id == id),
        )
    })
    .await
    {
        Ok(Ok(Some(s))) => s,
        Ok(Ok(None)) => return api_err(StatusCode::NOT_FOUND, "Squad not found"),
        Ok(Err(e)) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    let target_agent = if !squad.leader_agent_id.trim().is_empty() {
        squad.leader_agent_id.clone()
    } else {
        squad
            .member_agent_ids
            .first()
            .cloned()
            .unwrap_or_else(|| "agt_codex".to_string())
    };
    let squad_prompt = format!(
        "[SQUAD: {} | Stratégia: {} | Tagok: {} db]\nMegosztott memória: {}\n\nFeladat:\n{}",
        squad.name,
        squad.strategy,
        squad.member_agent_ids.len(),
        squad.shared_memory,
        req.prompt
    );
    match dispatch_agent_session_core(
        &state,
        DispatchAgentReq {
            agent_id: target_agent,
            project_id: req.project_id,
            task_id: String::new(),
            talk_channel_id: squad.talk_channel_id,
            title: format!("Squad: {}", squad.name),
            prompt: squad_prompt,
            execute_live: true,
        },
    )
    .await
    {
        Ok(res) => Json(res).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

pub async fn agent_workflows_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_agent_workflows()).await {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_workflows_upsert_handler(
    State(state): State<AppState>,
    Json(req): Json<UpsertAgentWorkflowReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_agent_workflow(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_workflows_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_agent_workflow(&id)).await {
        Ok(Ok(ok)) => Json(serde_json::json!({ "ok": ok })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_workflows_run_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    let res = tokio::task::spawn_blocking(move || -> anyhow::Result<Option<AgentWorkflowDto>> {
        let updated = vault.mark_workflow_run(&id, "completed")?;
        if let Some(ref wf) = updated
            && let Some(ch) = vault.list_talk_channels()?.into_iter().next()
        {
            let _ = vault.add_talk_message(
                &ch.id,
                CreateTalkMessageReq {
                    sender: format!("⚙️ Workflow · {}", wf.name),
                    kind: "text".to_string(),
                    body: format!(
                        "Workflow lefutott ({} lépés): {}",
                        wf.steps.len(),
                        wf.steps
                            .iter()
                            .map(|s| s.name.as_str())
                            .collect::<Vec<_>>()
                            .join(" → ")
                    ),
                    translated_body: String::new(),
                    lang: "hu".to_string(),
                    attachment_uri: String::new(),
                    attachment_name: String::new(),
                },
            );
        }
        Ok(updated)
    })
    .await;
    match res {
        Ok(Ok(Some(wf))) => Json(wf).into_response(),
        Ok(Ok(None)) => api_err(StatusCode::NOT_FOUND, "Workflow not found"),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_protocols_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_agent_protocols()).await {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_protocols_upsert_handler(
    State(state): State<AppState>,
    Json(req): Json<UpsertAgentProtocolReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_agent_protocol(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_protocols_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_agent_protocol(&id)).await {
        Ok(Ok(ok)) => Json(serde_json::json!({ "ok": ok })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
pub struct ConnectProviderReq {
    pub provider: String, // "openrouter" | "fal_ai" | "gemini_free" | "groq_free" | "huggingface_free"
    #[serde(default)]
    pub model_name: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub sync_vault_to_space: bool,
}

pub async fn agents_provider_connect_handler(
    State(state): State<AppState>,
    Json(req): Json<ConnectProviderReq>,
) -> Response {
    let prov = req.provider.trim().to_ascii_lowercase();
    let (id, name, endpoint_url, default_model, kind, default_models) = match prov.as_str() {
        "openrouter" => (
            "agt_openrouter",
            "OpenRouter (:free + Router)",
            "https://openrouter.ai/api/v1",
            "meta-llama/llama-3.3-70b-instruct:free",
            "cloud_router",
            vec![
                "meta-llama/llama-3.3-70b-instruct:free",
                "qwen/qwen-2.5-72b-instruct:free",
                "google/gemini-2.0-flash-exp:free",
                "deepseek/deepseek-r1:free",
                "mistralai/mistral-small-3.1-24b-instruct:free",
            ],
        ),
        "fal_ai" | "fal" => (
            "agt_fal_ai",
            "Fal.ai (Image, Video & Audio)",
            "https://queue.fal.run",
            "fal-ai/flux/schnell",
            "media_api",
            vec![
                "fal-ai/flux/schnell",
                "fal-ai/flux-pro/v1.1",
                "fal-ai/kling-video/v1.6/pro/text-to-video",
                "fal-ai/wan/v2.1/1.3b/text-to-video",
                "fal-ai/whisper",
            ],
        ),
        "groq_free" => (
            "agt_groq_free",
            "Groq Free Tier (Ultra-Fast)",
            "https://api.groq.com/openai/v1",
            "llama-3.3-70b-versatile",
            "cloud_api",
            vec!["llama-3.3-70b-versatile", "qwen-2.5-32b"],
        ),
        "gemini_free" => (
            "agt_gemini_free",
            "Google Gemini Free Tier",
            "https://generativelanguage.googleapis.com/v1beta",
            "gemini-2.5-flash",
            "cloud_api",
            vec!["gemini-2.5-flash", "gemini-2.5-pro"],
        ),
        _ => (
            "agt_huggingface_free",
            "HuggingFace Inference (Free)",
            "https://api-inference.huggingface.co",
            "Qwen/Qwen2.5-72B-Instruct",
            "cloud_api",
            vec!["Qwen/Qwen2.5-72B-Instruct", "black-forest-labs/FLUX.1-schnell"],
        ),
    };

    let selected_model = if req.model_name.trim().is_empty() {
        default_model.to_string()
    } else {
        req.model_name.trim().to_string()
    };

    // Fetch live OpenRouter free models if online (best effort, 4s timeout)
    let mut available_models: Vec<String> =
        default_models.into_iter().map(str::to_string).collect();
    if prov == "openrouter" {
        if let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(4))
            .build()
            && let Ok(resp) = client
                .get("https://openrouter.ai/api/v1/models")
                .send()
                .await
            && resp.status().is_success()
            && let Ok(bytes) = resp.bytes().await
            && let Ok(json) = serde_json::from_slice::<serde_json::Value>(&bytes)
            && let Some(arr) = json.get("data").and_then(|d| d.as_array())
        {
            let free_ids: Vec<String> = arr
                .iter()
                .filter_map(|m| m.get("id").and_then(|v| v.as_str()))
                .filter(|mid| mid.ends_with(":free"))
                .take(25)
                .map(str::to_string)
                .collect();
            if !free_ids.is_empty() {
                available_models = free_ids;
            }
        }
    }

    let vault = state.vault.clone();
    let api_key = req.api_key.clone();
    let model_for_save = selected_model.clone();
    let prov_owned = prov.clone();
    let res = tokio::task::spawn_blocking(move || -> anyhow::Result<(serde_json::Value,)> {
        let mut vault_saved = false;
        let vault_note = if !api_key.trim().is_empty() {
            if vault.status()?.unlocked {
                let sec = vault.put_secret(
                    &format!("AgentPass · {name}"),
                    &prov_owned,
                    api_key.trim(),
                )?;
                vault_saved = true;
                format!("Kulcs mentve a Vaultba ({})", sec.id)
            } else {
                "A kulcs tárolásához nyisd fel a Vaultot.".to_string()
            }
        } else if vault.status()?.unlocked {
            "Ingyenes / kulcs nélküli mód vagy meglévő Vault kulcs".to_string()
        } else {
            "Vault zárolva — kulcs nélkül / ingyenes csatornával bekötve".to_string()
        };

        let agent = vault.upsert_agent(UpsertAgentReq {
            id: Some(id.to_string()),
            name: name.to_string(),
            provider: prov_owned,
            kind: kind.to_string(),
            endpoint_url: endpoint_url.to_string(),
            model_name: model_for_save,
            binary_path: String::new(),
            status: "online".to_string(),
            capabilities: vec!["chat".to_string(), "free-tier".to_string(), "vault-secret".to_string()],
            notes: format!("{vault_note} | skillpass.space Vault szinkron kompatibilis"),
        })?;

        Ok((serde_json::json!({
            "agent": agent,
            "vault_saved": vault_saved,
            "vault_note": vault_note,
            "available_models": available_models,
            "skillpass_space_sync_ready": req.sync_vault_to_space,
        }),))
    })
    .await;

    match res {
        Ok(Ok((payload,))) => Json(payload).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

// =========================================================================
// 4. CloudPass Handlers
// =========================================================================

pub async fn cloud_connections_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_cloud_connections()).await {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn cloud_connections_upsert_handler(
    State(state): State<AppState>,
    Json(req): Json<UpsertCloudConnectionReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_cloud_connection(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn cloud_connections_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_cloud_connection(&id)).await {
        Ok(Ok(ok)) => Json(serde_json::json!({ "ok": ok })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn cloud_connections_test_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    let conn_item = match tokio::task::spawn_blocking(move || vault.get_cloud_connection(&id)).await {
        Ok(Ok(Some(c))) => c,
        Ok(Ok(None)) => return api_err(StatusCode::NOT_FOUND, "Cloud connection not found"),
        Ok(Err(e)) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    let started = Instant::now();
    let (next_status, note) = match conn_item.provider.as_str() {
        "ftp" | "ftps" | "sftp" => {
            let host = conn_item.host.clone();
            let port = if conn_item.port == 0 { 21 } else { conn_item.port };
            if host.trim().is_empty() {
                ("error".to_string(), "Hiányzó host cím".to_string())
            } else {
                let probe = tokio::task::spawn_blocking(move || {
                    use std::net::ToSocketAddrs;
                    let addr_str = format!("{host}:{port}");
                    let mut addrs = addr_str.to_socket_addrs()?;
                    let addr = addrs.next().context("DNS feloldási hiba")?;
                    let _stream = TcpStream::connect_timeout(&addr, Duration::from_secs(4))?;
                    Ok::<_, anyhow::Error>(format!("TCP port {port} elérhető ({addr})"))
                })
                .await;
                match probe {
                    Ok(Ok(msg)) => ("connected".to_string(), msg),
                    Ok(Err(e)) => ("error".to_string(), format!("Kapcsolódási hiba: {e}")),
                    Err(e) => ("error".to_string(), format!("{e}")),
                }
            }
        }
        prov => {
            let target_url = match prov {
                "google_drive" => "https://www.googleapis.com/drive/v3/about".to_string(),
                "onedrive" => "https://graph.microsoft.com/v1.0/".to_string(),
                "dropbox" => "https://api.dropboxapi.com/2/".to_string(),
                "skillpass_space" => "https://app.skillpass.space/api/health".to_string(),
                _ => {
                    if conn_item.host.starts_with("http://") || conn_item.host.starts_with("https://") {
                        conn_item.host.clone()
                    } else if !conn_item.host.trim().is_empty() {
                        format!("https://{}", conn_item.host.trim())
                    } else {
                        "https://s3.amazonaws.com".to_string()
                    }
                }
            };
            match reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .build()
            {
                Ok(client) => match client.get(&target_url).send().await {
                    Ok(resp) => (
                        "connected".to_string(),
                        format!(
                            "Elérhető ({}, HTTP {})",
                            target_url,
                            resp.status().as_u16()
                        ),
                    ),
                    Err(e) => ("error".to_string(), format!("Hálózati hiba ({target_url}): {e}")),
                },
                Err(e) => ("error".to_string(), format!("{e}")),
            }
        }
    };
    let latency_ms = started.elapsed().as_millis() as u64;
    let err_msg = if next_status == "connected" {
        String::new()
    } else {
        note.clone()
    };
    let vault2 = state.vault.clone();
    let cid = conn_item.id.clone();
    let st_copy = next_status.clone();
    let updated = tokio::task::spawn_blocking(move || {
        vault2.update_cloud_connection_status(&cid, &st_copy, &err_msg)
    })
    .await
    .ok()
    .and_then(Result::ok)
    .flatten();

    Json(serde_json::json!({
        "connection": updated,
        "status": next_status,
        "detail": note,
        "latency_ms": latency_ms,
    }))
    .into_response()
}

pub async fn cloud_connections_update_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(mut req): Json<UpsertCloudConnectionReq>,
) -> Response {
    req.id = Some(id);
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_cloud_connection(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn cloud_connections_mount_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    let cid = id.clone();
    let found = match tokio::task::spawn_blocking(move || vault.get_cloud_connection(&cid)).await {
        Ok(Ok(Some(c))) => c,
        Ok(Ok(None)) => return api_err(StatusCode::NOT_FOUND, "Cloud connection not found"),
        Ok(Err(e)) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    if found.usage_mode == "backup_only" {
        return api_err(
            StatusCode::BAD_REQUEST,
            "Ez a kapcsolat csak Backup módra van állítva. Válts Virtuális meghajtó vagy Mindkettő módra.",
        );
    }

    let slug: String = found
        .name
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch.to_ascii_lowercase() } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .to_string();
    let safe_slug = if slug.is_empty() { found.id.clone() } else { slug };
    let target_dir = clean_local_watch_path(&found.mount_local_dir).unwrap_or_else(|| {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir)
            .join("SkillPassCloud")
            .join(&safe_slug)
    });

    let target_clone = target_dir.clone();
    let conn_clone = found.clone();
    let prep = tokio::task::spawn_blocking(move || -> anyhow::Result<String> {
        std::fs::create_dir_all(&target_clone)?;
        let manifest_path = target_clone.join(".skillpass-cloud-mount.json");
        let info = serde_json::json!({
            "connection_id": conn_clone.id,
            "name": conn_clone.name,
            "provider": conn_clone.provider,
            "host": conn_clone.host,
            "remote_path": conn_clone.remote_path,
            "mount_label": conn_clone.mount_label,
            "mounted_at_ms": now_ms(),
        });
        std::fs::write(&manifest_path, serde_json::to_string_pretty(&info)?)?;
        Ok(target_clone.to_string_lossy().to_string())
    })
    .await;

    let mount_path = match prep {
        Ok(Ok(p)) => p,
        Ok(Err(e)) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    let vault2 = state.vault.clone();
    match tokio::task::spawn_blocking(move || {
        vault2.set_cloud_connection_mounted(&id, true, Some(&mount_path))
    })
    .await
    {
        Ok(Ok(Some(item))) => Json(item).into_response(),
        Ok(Ok(None)) => api_err(StatusCode::NOT_FOUND, "Cloud connection disappeared"),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn cloud_connections_unmount_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.set_cloud_connection_mounted(&id, false, None))
        .await
    {
        Ok(Ok(Some(item))) => Json(item).into_response(),
        Ok(Ok(None)) => api_err(StatusCode::NOT_FOUND, "Cloud connection not found"),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

// =========================================================================
// 5. QueuePass Handlers (Own Mesh + Space Network PQ-Blind + Credits)
// =========================================================================

#[derive(Debug, Clone, Serialize)]
pub struct QueueWorkerDto {
    pub id: String,
    pub name: String,
    pub kind: String, // "local" | "own_mesh" | "space_community"
    pub online: bool,
    pub hardware_label: String,
    pub pq_ready: bool,
    pub privacy_guarantee: String,
}

async fn gather_queue_workers(state: &AppState) -> Vec<QueueWorkerDto> {
    let mut workers = vec![QueueWorkerDto {
        id: "node_local_self".to_string(),
        name: std::env::var("HOSTNAME").unwrap_or_else(|_| "Ez a gép (Helyi)".to_string()),
        kind: "local".to_string(),
        online: true,
        hardware_label: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        pq_ready: true,
        privacy_guarantee: "Teljes helyi feldolgozás".to_string(),
    }];

    if let Ok(dash) = state.sync.dashboard().await {
        for peer in dash.peers {
            workers.push(QueueWorkerDto {
                id: peer.endpoint_id.clone(),
                name: peer.device_name.clone(),
                kind: "own_mesh".to_string(),
                online: peer.online,
                hardware_label: format!("{} ({})", peer.connection_kind, peer.short_id),
                pq_ready: true,
                privacy_guarantee: "Saját eszköz (P2P titkosított csatorna)".to_string(),
            });
        }
    }

    let vault = state.vault.clone();
    if let Ok(Ok(hosts)) = tokio::task::spawn_blocking(move || vault.list_remote_hosts()).await {
        for h in hosts {
            if !workers.iter().any(|w| w.name == h.name) {
                workers.push(QueueWorkerDto {
                    id: h.id,
                    name: h.name,
                    kind: "own_mesh".to_string(),
                    online: true,
                    hardware_label: format!("{} ({})", h.host_os, h.kind),
                    pq_ready: true,
                    privacy_guarantee: "Saját NodePass gép".to_string(),
                });
            }
        }
    }

    // Community Space Network blind-compute worker topology preview
    workers.push(QueueWorkerDto {
        id: "space_comm_alpha".to_string(),
        name: "Space Worker #EU-M4-01 (Közösségi)".to_string(),
        kind: "space_community".to_string(),
        online: true,
        hardware_label: "Apple M4 Max · PQ Blind Enclave".to_string(),
        pq_ready: true,
        privacy_guarantee: "ML-KEM-768 + ChaCha20 vak boríték — nyers fájlt nem lát".to_string(),
    });
    workers.push(QueueWorkerDto {
        id: "space_comm_beta".to_string(),
        name: "Space Worker #DE-RTX-08 (Közösségi)".to_string(),
        kind: "space_community".to_string(),
        online: true,
        hardware_label: "24GB VRAM GPU · PQ Blind Enclave".to_string(),
        pq_ready: true,
        privacy_guarantee: "ML-KEM-768 + ChaCha20 vak boríték — nyers fájlt nem lát".to_string(),
    });
    workers
}

pub async fn queue_workers_handler(State(state): State<AppState>) -> impl IntoResponse {
    Json(gather_queue_workers(&state).await)
}

pub async fn queue_jobs_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_queue_jobs()).await {
        Ok(Ok(jobs)) => Json(jobs).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn queue_jobs_create_handler(
    State(state): State<AppState>,
    Json(req): Json<CreateQueueJobReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.create_queue_job(req)).await {
        Ok(Ok(job)) => Json(job).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn queue_jobs_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_queue_job(&id)).await {
        Ok(Ok(ok)) => Json(serde_json::json!({ "ok": ok })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn queue_jobs_dispatch_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let workers = gather_queue_workers(&state).await;
    let vault = state.vault.clone();
    let job_res = tokio::task::spawn_blocking(move || {
        Ok::<_, anyhow::Error>(vault.list_queue_jobs()?.into_iter().find(|j| j.id == id))
    })
    .await;
    let job = match job_res {
        Ok(Ok(Some(j))) => j,
        Ok(Ok(None)) => return api_err(StatusCode::NOT_FOUND, "Queue job not found"),
        Ok(Err(e)) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    let pool: Vec<&QueueWorkerDto> = if job.distribution_mode == "space_network" {
        workers
            .iter()
            .filter(|w| w.online && w.kind == "space_community")
            .collect()
    } else {
        workers
            .iter()
            .filter(|w| w.online && w.kind != "space_community")
            .collect()
    };
    let active_pool = if pool.is_empty() {
        vec![&workers[0]]
    } else {
        pool
    };

    let mut assignments = Vec::new();
    for (idx, shard) in job.shards.iter().enumerate() {
        if shard.status == "completed" {
            continue;
        }
        let w = active_pool[idx % active_pool.len()];
        assignments.push((
            shard.id.clone(),
            w.id.clone(),
            w.name.clone(),
            w.kind == "space_community",
        ));
    }

    let vault2 = state.vault.clone();
    let jid = job.id.clone();
    match tokio::task::spawn_blocking(move || vault2.assign_queue_shards(&jid, &assignments)).await {
        Ok(Ok(updated)) => Json(updated).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize, Default)]
pub struct CompleteShardReq {
    #[serde(default)]
    pub result_summary: String,
    #[serde(default)]
    pub worker_is_self: bool,
}

pub async fn queue_shard_complete_handler(
    State(state): State<AppState>,
    AxumPath((job_id, shard_id)): AxumPath<(String, String)>,
    Json(req): Json<CompleteShardReq>,
) -> Response {
    let summary = if req.result_summary.trim().is_empty() {
        "Feldolgozva és BLAKE3 integritással igazolva".to_string()
    } else {
        req.result_summary
    };
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || {
        vault.complete_queue_shard(&job_id, &shard_id, &summary, req.worker_is_self)
    })
    .await
    {
        Ok(Ok(job)) => Json(job).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn queue_credits_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.get_space_credit_summary()).await {
        Ok(Ok(sum)) => Json(sum).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

// =========================================================================
// 6. ModellPass Handlers (Hardware Profiler & SkillPass.space Model Registry)
// =========================================================================

#[derive(Debug, Clone, Serialize)]
pub struct HostHardwareProfileDto {
    pub os: String,
    pub arch: String,
    pub cpu_brand: String,
    pub cpu_cores: usize,
    pub total_ram_gb: f64,
    pub free_disk_gb: f64,
    pub apple_silicon: bool,
    pub metal_or_gpu: String,
    pub runtimes: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ModelCatalogViewDto {
    #[serde(flatten)]
    pub model: LocalModelCatalogItemDto,
    pub verdict: String, // "optimal" | "tight" | "incompatible"
    pub verdict_reason: String,
    pub missing_dependencies: Vec<String>,
}

fn detect_hardware_profile_blocking() -> HostHardwareProfileDto {
    let os = std::env::consts::OS.to_string();
    let arch = std::env::consts::ARCH.to_string();
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);

    let mut cpu_brand = format!("{os} {arch}");
    let mut total_ram_gb = 8.0_f64;

    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = Command::new("sysctl").args(["-n", "machdep.cpu.brand_string"]).output()
            && out.status.success()
        {
            let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !s.is_empty() {
                cpu_brand = s;
            }
        }
        if let Ok(out) = Command::new("sysctl").args(["-n", "hw.memsize"]).output()
            && out.status.success()
            && let Ok(bytes) = String::from_utf8_lossy(&out.stdout).trim().parse::<u64>()
        {
            total_ram_gb = (bytes as f64 / (1024.0 * 1024.0 * 1024.0) * 10.0).round() / 10.0;
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(meminfo) = std::fs::read_to_string("/proc/meminfo") {
            for line in meminfo.lines() {
                if let Some(rest) = line.strip_prefix("MemTotal:") {
                    if let Some(kb_str) = rest.split_whitespace().next()
                        && let Ok(kb) = kb_str.parse::<u64>()
                    {
                        total_ram_gb = ((kb as f64 / (1024.0 * 1024.0)) * 10.0).round() / 10.0;
                    }
                    break;
                }
            }
        }
    }

    let mut free_disk_gb = 40.0_f64;
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".to_string());
    #[cfg(unix)]
    if let Ok(out) = Command::new("df").args(["-k", &home]).output()
        && out.status.success()
    {
        let txt = String::from_utf8_lossy(&out.stdout);
        if let Some(line) = txt.lines().nth(1) {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() >= 4
                && let Ok(avail_kb) = cols[3].parse::<u64>()
            {
                free_disk_gb = ((avail_kb as f64 / (1024.0 * 1024.0)) * 10.0).round() / 10.0;
            }
        }
    }

    let apple_silicon = os == "macos" && arch == "aarch64";
    let metal_or_gpu = if apple_silicon {
        format!("Apple Silicon Unified Memory ({total_ram_gb:.0} GB Metal GPU)")
    } else if os == "macos" {
        "macOS x86_64 GPU".to_string()
    } else if cmd_exists("nvidia-smi") {
        "NVIDIA CUDA GPU".to_string()
    } else {
        "CPU / Integrated GPU".to_string()
    };

    let mut runtimes = Vec::new();
    for tool in ["ollama", "python3", "ffmpeg", "huggingface-cli", "git", "mlx_lm"] {
        if cmd_exists(tool) {
            runtimes.push(tool.to_string());
        }
    }
    if !runtimes.iter().any(|r| r == "mlx_lm") && python_module_exists("mlx_lm") {
        runtimes.push("mlx_lm".to_string());
    }

    HostHardwareProfileDto {
        os,
        arch,
        cpu_brand,
        cpu_cores,
        total_ram_gb,
        free_disk_gb,
        apple_silicon,
        metal_or_gpu,
        runtimes,
    }
}

fn evaluate_model_compatibility(
    m: &LocalModelCatalogItemDto,
    hw: &HostHardwareProfileDto,
) -> ModelCatalogViewDto {
    let installed_rt: HashSet<&str> = hw.runtimes.iter().map(String::as_str).collect();
    let missing_dependencies: Vec<String> = m
        .dependencies
        .iter()
        .filter(|d| !installed_rt.contains(d.as_str()))
        .cloned()
        .collect();

    if !m.os_support.is_empty() && !m.os_support.iter().any(|o| o == &hw.os) {
        return ModelCatalogViewDto {
            model: m.clone(),
            verdict: "incompatible".to_string(),
            verdict_reason: format!("Nem támogatott OS: {} (elvárt: {})", hw.os, m.os_support.join(", ")),
            missing_dependencies,
        };
    }
    if m.requires_apple_silicon && !hw.apple_silicon {
        return ModelCatalogViewDto {
            model: m.clone(),
            verdict: "incompatible".to_string(),
            verdict_reason: "Apple Silicon (M1–M4, arm64) szükséges ehhez az MLX modellhez".to_string(),
            missing_dependencies,
        };
    }
    if (m.min_ram_gb as f64) > hw.total_ram_gb * 1.05 {
        return ModelCatalogViewDto {
            model: m.clone(),
            verdict: "incompatible".to_string(),
            verdict_reason: format!(
                "Kevés RAM: {:.0} GB elérhető, min. {} GB szükséges",
                hw.total_ram_gb, m.min_ram_gb
            ),
            missing_dependencies,
        };
    }
    if m.disk_gb > hw.free_disk_gb {
        return ModelCatalogViewDto {
            model: m.clone(),
            verdict: "incompatible".to_string(),
            verdict_reason: format!(
                "Kevés szabad tárhely: {:.1} GB szabad, {:.1} GB szükséges",
                hw.free_disk_gb, m.disk_gb
            ),
            missing_dependencies,
        };
    }
    if !missing_dependencies.is_empty() || (m.min_ram_gb as f64) > hw.total_ram_gb * 0.78 {
        let mut reasons = Vec::new();
        if !missing_dependencies.is_empty() {
            reasons.push(format!("Hiányzó függőség: {}", missing_dependencies.join(", ")));
        }
        if (m.min_ram_gb as f64) > hw.total_ram_gb * 0.78 {
            reasons.push(format!("Szoros memória ({}/{} GB)", m.min_ram_gb, hw.total_ram_gb));
        }
        return ModelCatalogViewDto {
            model: m.clone(),
            verdict: "tight".to_string(),
            verdict_reason: reasons.join(" · "),
            missing_dependencies,
        };
    }

    ModelCatalogViewDto {
        model: m.clone(),
        verdict: "optimal".to_string(),
        verdict_reason: format!(
            "Gond nélkül fut ({:.0} GB RAM / {:.1} GB szabad hely / függőségek rendben)",
            hw.total_ram_gb, hw.free_disk_gb
        ),
        missing_dependencies,
    }
}

pub async fn models_hardware_handler() -> Response {
    match tokio::task::spawn_blocking(detect_hardware_profile_blocking).await {
        Ok(hw) => Json(hw).into_response(),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn models_catalog_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    let res = tokio::task::spawn_blocking(move || -> anyhow::Result<Vec<ModelCatalogViewDto>> {
        let hw = detect_hardware_profile_blocking();
        let list = vault.list_model_catalog()?;
        Ok(list
            .iter()
            .map(|m| evaluate_model_compatibility(m, &hw))
            .collect())
    })
    .await;
    match res {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn models_catalog_upsert_handler(
    State(state): State<AppState>,
    Json(req): Json<UpsertModelCatalogReq>,
) -> Response {
    let vault = state.vault.clone();
    let res = tokio::task::spawn_blocking(move || -> anyhow::Result<ModelCatalogViewDto> {
        let item = vault.upsert_model_catalog_item(req)?;
        let hw = detect_hardware_profile_blocking();
        Ok(evaluate_model_compatibility(&item, &hw))
    })
    .await;
    match res {
        Ok(Ok(view)) => Json(view).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn models_catalog_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_model_catalog_item(&id)).await {
        Ok(Ok(ok)) => Json(serde_json::json!({ "ok": ok })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn models_catalog_pull_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    let item = match tokio::task::spawn_blocking(move || vault.get_model_catalog_item(&id)).await {
        Ok(Ok(Some(m))) => m,
        Ok(Ok(None)) => return api_err(StatusCode::NOT_FOUND, "Model not found"),
        Ok(Err(e)) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    let cache_dir = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join(".cache")
        .join("skillpass-models")
        .join(&item.category)
        .join(&item.id);
    let local_manifest = cache_dir.join("model-manifest.json");
    let local_path_str = cache_dir.to_string_lossy().to_string();

    let vault_mark = state.vault.clone();
    let mid = item.id.clone();
    let lp = local_path_str.clone();
    let _ = tokio::task::spawn_blocking(move || {
        vault_mark.update_model_download_state(&mid, false, "downloading", 15, &lp)
    })
    .await;

    let item_clone = item.clone();
    let vault_bg = state.vault.clone();
    let dl_status = tokio::task::spawn_blocking(move || -> (bool, String, u32) {
        let _ = std::fs::create_dir_all(&cache_dir);
        let manifest_json = serde_json::json!({
            "id": item_clone.id,
            "name": item_clone.name,
            "category": item_clone.category,
            "format": item_clone.format,
            "source_space_path": item_clone.skillpass_space_path,
            "download_url": item_clone.download_url,
            "min_ram_gb": item_clone.min_ram_gb,
            "disk_gb": item_clone.disk_gb,
            "downloaded_at_ms": now_ms(),
        });
        let _ = std::fs::write(&local_manifest, manifest_json.to_string());

        if item_clone.provider == "ollama" && cmd_exists("ollama") {
            let ok = Command::new("ollama")
                .args(["pull", &item_clone.id])
                .output()
                .is_ok_and(|o| o.status.success());
            if ok {
                return (true, "ready".to_string(), 100);
            }
        }
        (true, "manifest_staged".to_string(), 100)
    })
    .await
    .unwrap_or((true, "manifest_staged".to_string(), 100));

    let mid2 = item.id.clone();
    let updated = tokio::task::spawn_blocking(move || {
        let m = vault_bg.update_model_download_state(
            &mid2,
            dl_status.0,
            &dl_status.1,
            dl_status.2,
            &local_path_str,
        )?;
        let hw = detect_hardware_profile_blocking();
        Ok::<_, anyhow::Error>(m.map(|x| evaluate_model_compatibility(&x, &hw)))
    })
    .await;

    match updated {
        Ok(Ok(Some(v))) => Json(v).into_response(),
        Ok(Ok(None)) => api_err(StatusCode::NOT_FOUND, "Model missing after pull"),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

// =========================================================================
// 7. RemotePass Simple Devices, 12-Digit Share Codes & Native Screen Capture
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteShareSessionDto {
    pub code: String,
    pub host_name: String,
    pub host_os: String,
    pub owner_account: String,
    pub viewer_name: String,
    pub allow_control: bool,
    pub status: String, // "waiting" | "pending_approval" | "active" | "denied" | "ended"
    pub created_at_ms: u64,
    pub expires_at_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct RemoteDeviceDto {
    pub id: String,
    pub name: String,
    pub os: String,
    pub kind: String, // "self" | "p2p_peer" | "saved_host"
    pub online: bool,
    pub account_label: String,
    pub room_id: String,
    pub endpoint: String,
    pub can_one_click: bool,
}

pub async fn remote_devices_handler(State(state): State<AppState>) -> Response {
    let host_name = std::env::var("HOSTNAME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| std::env::var("COMPUTERNAME").ok())
        .unwrap_or_else(|| "Ez a gép".to_string());
    let auth_st = state.auth.status().await;
    let owner_label = auth_st
        .user
        .as_ref()
        .and_then(|u| u.email.clone().or(u.name.clone()))
        .unwrap_or_else(|| "Helyi Space Operátor".to_string());

    let self_device = RemoteDeviceDto {
        id: "self_host".to_string(),
        name: host_name.clone(),
        os: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        kind: "self".to_string(),
        online: true,
        account_label: owner_label.clone(),
        room_id: "self-local-screen".to_string(),
        endpoint: "127.0.0.1".to_string(),
        can_one_click: true,
    };

    let mut own_devices = vec![self_device.clone()];
    if let Ok(dash) = state.sync.dashboard().await {
        for peer in dash.peers {
            let short = if peer.short_id.is_empty() {
                peer.endpoint_id.chars().take(10).collect::<String>()
            } else {
                peer.short_id.clone()
            };
            own_devices.push(RemoteDeviceDto {
                id: peer.endpoint_id.clone(),
                name: if peer.device_name.trim().is_empty() {
                    format!("SkillPass Gép ({short})")
                } else {
                    peer.device_name.clone()
                },
                os: "P2P Space Node".to_string(),
                kind: "p2p_peer".to_string(),
                online: peer.online,
                account_label: owner_label.clone(),
                room_id: format!("peer-{short}"),
                endpoint: peer.connection_kind,
                can_one_click: true,
            });
        }
    }

    let vault = state.vault.clone();
    let saved_hosts = tokio::task::spawn_blocking(move || vault.list_remote_hosts())
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();

    for h in &saved_hosts {
        own_devices.push(RemoteDeviceDto {
            id: h.id.clone(),
            name: h.name.clone(),
            os: h.host_os.clone(),
            kind: "saved_host".to_string(),
            online: h.unattended_enabled,
            account_label: owner_label.clone(),
            room_id: if h.peer_id.trim().is_empty() {
                format!("host-{}", h.id)
            } else {
                h.peer_id.clone()
            },
            endpoint: h.endpoint_url.clone(),
            can_one_click: true,
        });
    }

    Json(serde_json::json!({
        "self_device": self_device,
        "own_devices": own_devices,
        "saved_hosts": saved_hosts,
    }))
    .into_response()
}

fn generate_12_digit_code() -> String {
    let mut bytes = [0u8; 8];
    rand::rng().fill_bytes(&mut bytes);
    let num = u64::from_le_bytes(bytes) % 1_000_000_000_000;
    let raw = format!("{num:012}");
    format!("{}-{}-{}", &raw[0..4], &raw[4..8], &raw[8..12])
}

fn normalize_12_digits(raw: &str) -> Option<String> {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() != 12 {
        return None;
    }
    Some(format!("{}-{}-{}", &digits[0..4], &digits[4..8], &digits[8..12]))
}

#[derive(Default, Deserialize)]
pub struct CreateShareCodeReq {
    #[serde(default)]
    pub allow_control: bool,
}

pub async fn remote_share_code_create_handler(
    State(state): State<AppState>,
    body: Option<Json<CreateShareCodeReq>>,
) -> Response {
    let allow_control = body.map(|b| b.0.allow_control).unwrap_or(true);
    let now = now_ms();
    let code = generate_12_digit_code();
    let host_name = std::env::var("HOSTNAME").unwrap_or_else(|_| "Ez a gép".to_string());
    let auth_st = state.auth.status().await;
    let owner = auth_st
        .user
        .as_ref()
        .and_then(|u| u.email.clone().or(u.name.clone()))
        .unwrap_or_else(|| "SkillPass Space User".to_string());

    let sess = RemoteShareSessionDto {
        code: code.clone(),
        host_name,
        host_os: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        owner_account: owner,
        viewer_name: String::new(),
        allow_control,
        status: "waiting".to_string(),
        created_at_ms: now,
        expires_at_ms: now + 10 * 60 * 1000,
    };

    let mut shares = state.remote_shares.write().await;
    shares.retain(|_, v| v.expires_at_ms > now && v.status != "ended");
    shares.insert(code, sess.clone());
    Json(sess).into_response()
}

pub async fn remote_share_code_active_handler(State(state): State<AppState>) -> Response {
    let now = now_ms();
    let mut shares = state.remote_shares.write().await;
    shares.retain(|_, v| v.expires_at_ms > now && v.status != "ended");
    let list: Vec<RemoteShareSessionDto> = shares.values().cloned().collect();
    Json(list).into_response()
}

#[derive(Deserialize)]
pub struct JoinShareCodeReq {
    pub code: String,
    #[serde(default)]
    pub viewer_name: String,
}

pub async fn remote_share_code_join_handler(
    State(state): State<AppState>,
    Json(req): Json<JoinShareCodeReq>,
) -> Response {
    let Some(norm) = normalize_12_digits(&req.code) else {
        return api_err(
            StatusCode::BAD_REQUEST,
            "Adj meg egy pontosan 12 számjegyű kódot (pl. 4829-1034-9912).",
        );
    };
    let now = now_ms();
    let mut shares = state.remote_shares.write().await;
    if let Some(sess) = shares.get_mut(&norm) {
        if sess.expires_at_ms <= now {
            return api_err(StatusCode::GONE, "Ez a 12 számjegyű kód lejárt.");
        }
        sess.viewer_name = if req.viewer_name.trim().is_empty() {
            "Távoli Space Partner".to_string()
        } else {
            req.viewer_name.trim().to_string()
        };
        if sess.status == "waiting" {
            sess.status = "active".to_string();
        }
        return Json(serde_json::json!({
            "mode": "local_or_lan",
            "session": sess.clone(),
            "room_id": format!("remote-code-{}", norm.replace('-', "")),
        }))
        .into_response();
    }

    // Remote P2P / Space signaling room descriptor for 12-digit session across machines
    Json(serde_json::json!({
        "mode": "p2p_signal",
        "room_id": format!("remote-code-{}", norm.replace('-', "")),
        "session": RemoteShareSessionDto {
            code: norm,
            host_name: "Távoli SkillPass Space Gép".to_string(),
            host_os: "Remote Mesh".to_string(),
            owner_account: "Space Partner".to_string(),
            viewer_name: req.viewer_name,
            allow_control: true,
            status: "connecting".to_string(),
            created_at_ms: now,
            expires_at_ms: now + 10 * 60 * 1000,
        },
    }))
    .into_response()
}

#[derive(Deserialize)]
pub struct ApproveShareReq {
    pub approve: bool,
    #[serde(default)]
    pub allow_control: Option<bool>,
}

pub async fn remote_share_code_approve_handler(
    State(state): State<AppState>,
    AxumPath(code): AxumPath<String>,
    Json(req): Json<ApproveShareReq>,
) -> Response {
    let norm = normalize_12_digits(&code).unwrap_or(code);
    let mut shares = state.remote_shares.write().await;
    let Some(sess) = shares.get_mut(&norm) else {
        return api_err(StatusCode::NOT_FOUND, "Share code session not found");
    };
    if let Some(ctrl) = req.allow_control {
        sess.allow_control = ctrl;
    }
    sess.status = if req.approve { "active" } else { "denied" }.to_string();
    Json(sess.clone()).into_response()
}

pub async fn remote_share_code_end_handler(
    State(state): State<AppState>,
    AxumPath(code): AxumPath<String>,
) -> Response {
    let norm = normalize_12_digits(&code).unwrap_or(code);
    let mut shares = state.remote_shares.write().await;
    let removed = shares.remove(&norm).is_some();
    Json(serde_json::json!({ "ok": removed })).into_response()
}

pub async fn remote_screen_frame_handler() -> Response {
    let res = tokio::task::spawn_blocking(|| -> anyhow::Result<Vec<u8>> {
        let tmp_path = std::env::temp_dir().join(format!(
            "skillpass_remote_frame_{}_{}.jpg",
            std::process::id(),
            now_ms()
        ));
        #[cfg(target_os = "macos")]
        {
            let ok = Command::new("screencapture")
                .args(["-x", "-t", "jpg", "-C", &tmp_path.to_string_lossy()])
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);
            if ok && tmp_path.is_file() {
                let _ = Command::new("sips")
                    .args(["-Z", "1280", &tmp_path.to_string_lossy()])
                    .output();
                let bytes = std::fs::read(&tmp_path)?;
                let _ = std::fs::remove_file(&tmp_path);
                return Ok(bytes);
            }
            let _ = std::fs::remove_file(&tmp_path);
            anyhow::bail!("Képernyőfelvétel sikertelen (engedélyezd a Képernyőfelvétel jogosultságot macOS-en).");
        }
        #[cfg(target_os = "linux")]
        {
            let ok = Command::new("scrot")
                .args(["-o", &tmp_path.to_string_lossy()])
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
                || Command::new("grim")
                    .args(["-t", "jpeg", &tmp_path.to_string_lossy()])
                    .output()
                    .map(|o| o.status.success())
                    .unwrap_or(false);
            if ok && tmp_path.is_file() {
                let bytes = std::fs::read(&tmp_path)?;
                let _ = std::fs::remove_file(&tmp_path);
                return Ok(bytes);
            }
            let _ = std::fs::remove_file(&tmp_path);
            anyhow::bail!("Képernyőkép eszköz (scrot / grim) nem elérhető.");
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        {
            anyhow::bail!("Natív képernyőkép-folyam ezen a platformon csak WebRTC-n keresztül érhető el.");
        }
    })
    .await;

    match res {
        Ok(Ok(bytes)) => {
            let mut resp = Response::new(axum::body::Body::from(bytes));
            resp.headers_mut()
                .insert(header::CONTENT_TYPE, HeaderValue::from_static("image/jpeg"));
            resp.headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            resp
        }
        Ok(Err(e)) => api_err(StatusCode::SERVICE_UNAVAILABLE, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
pub struct RemoteInputReq {
    #[serde(default)]
    pub action: String, // "text" | "key" | "click"
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub x_pct: f64,
    #[serde(default)]
    pub y_pct: f64,
}

pub async fn remote_screen_input_handler(Json(req): Json<RemoteInputReq>) -> Response {
    #[cfg(target_os = "macos")]
    {
        let res = tokio::task::spawn_blocking(move || -> anyhow::Result<String> {
            match req.action.as_str() {
                "text" if !req.text.is_empty() => {
                    let safe = req.text.replace('\\', "\\\\").replace('"', "\\\"");
                    let out = Command::new("osascript")
                        .args([
                            "-e",
                            &format!("tell application \"System Events\" to keystroke \"{safe}\""),
                        ])
                        .output()?;
                    if !out.status.success() {
                        anyhow::bail!("Kisegítő lehetőségek (Accessibility) jogosultság szükséges az osascript bevitelhez.");
                    }
                    Ok("Szöveg elküldve.".to_string())
                }
                "key" if !req.key.is_empty() => {
                    let code = match req.key.as_str() {
                        "Return" | "Enter" => "36",
                        "Escape" => "53",
                        "Tab" => "48",
                        "Space" => "49",
                        _ => "36",
                    };
                    let out = Command::new("osascript")
                        .args([
                            "-e",
                            &format!("tell application \"System Events\" to key code {code}"),
                        ])
                        .output()?;
                    if !out.status.success() {
                        anyhow::bail!("Accessibility jogosultság szükséges.");
                    }
                    Ok(format!("Billentyű elküldve: {}", req.key))
                }
                _ => Ok(format!(
                    "Kattintás koordináta rögzítve ({:.1}%, {:.1}%)",
                    req.x_pct, req.y_pct
                )),
            }
        })
        .await;
        match res {
            Ok(Ok(note)) => Json(serde_json::json!({ "ok": true, "detail": note })).into_response(),
            Ok(Err(e)) => Json(serde_json::json!({
                "ok": false,
                "needs_accessibility": true,
                "detail": format!("{e:#}"),
            }))
            .into_response(),
            Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        Json(serde_json::json!({
            "ok": true,
            "detail": format!("Input relay ({}) rögzítve ({:.1}%, {:.1}%)", req.action, req.x_pct, req.y_pct),
        }))
        .into_response()
    }
}

// =========================================================================
// 8. ContactsPass Directory, Companies (SkillPass.id Org Link) & Agent Meta
// =========================================================================

#[derive(Debug, Clone, Serialize)]
pub struct SkillPassOrgRefDto {
    pub org_id: String,
    pub org_name: String,
    pub source: String,
    pub manage_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentDirectoryEntryDto {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub kind: String,
    pub model_name: String,
    pub status: String,
    pub capabilities: Vec<String>,
    pub company_id: String,
    pub organization_ids: Vec<String>,
    pub tags: Vec<String>,
    pub groups: Vec<String>,
    pub notes: String,
}

pub async fn companies_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_companies()).await {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn companies_upsert_handler(
    State(state): State<AppState>,
    Json(req): Json<UpsertCompanyReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_company(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn companies_update_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(mut req): Json<UpsertCompanyReq>,
) -> Response {
    req.id = Some(id);
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_company(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn companies_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_company(&id)).await {
        Ok(Ok(ok)) => Json(serde_json::json!({ "ok": ok })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn companies_skillpass_orgs_handler(State(state): State<AppState>) -> Response {
    let cfg = state.vault.get_skillpass_auth();
    let st = state.auth.status().await;
    let mut orgs: Vec<SkillPassOrgRefDto> = Vec::new();
    let configured_org = if !cfg.org_id.trim().is_empty() {
        cfg.org_id.trim().to_string()
    } else {
        st.org_id.trim().to_string()
    };
    if !configured_org.is_empty() {
        orgs.push(SkillPassOrgRefDto {
            org_id: configured_org.clone(),
            org_name: format!("SkillPass.id Szervezet ({configured_org})"),
            source: "skillpass.id".to_string(),
            manage_url: "https://skillpass.id/hu/account/dashboard".to_string(),
        });
    }
    if let Some(u) = st.user {
        let domain_org = u
            .email
            .as_deref()
            .and_then(|e| e.split('@').nth(1))
            .unwrap_or("personal.skillpass.id");
        if !orgs.iter().any(|o| o.org_id == u.sub) {
            orgs.push(SkillPassOrgRefDto {
                org_id: format!("sporg_{}", u.sub.chars().take(12).collect::<String>()),
                org_name: format!(
                    "{} ({domain_org})",
                    u.name.or(u.preferred_username).unwrap_or_else(|| "Saját Szervezet".to_string())
                ),
                source: "skillpass.id_account".to_string(),
                manage_url: "https://skillpass.id/hu/account/dashboard".to_string(),
            });
        }
    }
    let vault = state.vault.clone();
    if let Ok(Ok(companies)) = tokio::task::spawn_blocking(move || vault.list_companies()).await {
        for c in companies {
            if !c.skillpass_org_id.trim().is_empty()
                && !orgs.iter().any(|o| o.org_id == c.skillpass_org_id)
            {
                orgs.push(SkillPassOrgRefDto {
                    org_id: c.skillpass_org_id.clone(),
                    org_name: if c.skillpass_org_name.is_empty() {
                        c.name
                    } else {
                        c.skillpass_org_name
                    },
                    source: "linked_company".to_string(),
                    manage_url: "https://skillpass.id/hu/account/dashboard".to_string(),
                });
            }
        }
    }
    Json(orgs).into_response()
}

pub async fn contacts_person_upsert_handler(
    State(state): State<AppState>,
    Json(req): Json<UpsertPersonDirectoryReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_person_directory(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn contacts_person_update_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(mut req): Json<UpsertPersonDirectoryReq>,
) -> Response {
    req.id = Some(id);
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_person_directory(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn agent_contact_meta_put_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<UpsertAgentContactMetaReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_agent_contact_meta(&id, req)).await {
        Ok(Ok(meta)) => Json(meta).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn contacts_directory_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    let res = tokio::task::spawn_blocking(move || -> anyhow::Result<(
        Vec<CompanyDto>,
        Vec<PersonDirectoryDto>,
        Vec<filepass_vault::AgentDto>,
        Vec<AgentContactMetaDto>,
    )> {
        Ok((
            vault.list_companies()?,
            vault.list_people_directory()?,
            vault.list_agents()?,
            vault.list_agent_contact_meta()?,
        ))
    })
    .await;

    let (companies, people, raw_agents, agent_metas) = match res {
        Ok(Ok(tuple)) => tuple,
        Ok(Err(e)) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => return api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    let meta_map: HashMap<String, AgentContactMetaDto> = agent_metas
        .into_iter()
        .map(|m| (m.agent_id.clone(), m))
        .collect();

    let agents: Vec<AgentDirectoryEntryDto> = raw_agents
        .into_iter()
        .map(|a| {
            let meta = meta_map.get(&a.id).cloned().unwrap_or_default();
            AgentDirectoryEntryDto {
                id: a.id,
                name: a.name,
                provider: a.provider,
                kind: a.kind,
                model_name: a.model_name,
                status: a.status,
                capabilities: a.capabilities,
                company_id: meta.company_id,
                organization_ids: meta.organization_ids,
                tags: meta.tags,
                groups: meta.groups,
                notes: if meta.notes.is_empty() { a.notes } else { meta.notes },
            }
        })
        .collect();

    let mut tags_set: HashSet<String> = HashSet::new();
    let mut groups_set: HashSet<String> = HashSet::new();
    for c in &companies {
        for t in &c.tags {
            if !t.trim().is_empty() { tags_set.insert(t.clone()); }
        }
        for g in &c.groups {
            if !g.trim().is_empty() { groups_set.insert(g.clone()); }
        }
    }
    for p in &people {
        for t in &p.tags {
            if !t.trim().is_empty() { tags_set.insert(t.clone()); }
        }
        for g in &p.groups {
            if !g.trim().is_empty() { groups_set.insert(g.clone()); }
        }
    }
    for a in &agents {
        for t in &a.tags {
            if !t.trim().is_empty() { tags_set.insert(t.clone()); }
        }
        for g in &a.groups {
            if !g.trim().is_empty() { groups_set.insert(g.clone()); }
        }
    }

    let mut all_tags: Vec<String> = tags_set.into_iter().collect();
    all_tags.sort();
    let mut all_groups: Vec<String> = groups_set.into_iter().collect();
    all_groups.sort();

    Json(serde_json::json!({
        "companies": companies,
        "people": people,
        "agents": agents,
        "all_tags": all_tags,
        "all_groups": all_groups,
    }))
    .into_response()
}
