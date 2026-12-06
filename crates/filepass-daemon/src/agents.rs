use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, Result};
use axum::Json;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use filepass_vault::{
    AgentDto, AgentSessionDto, CreateAgentSessionReq, CreateProjectTaskReq,
    CreateTalkChannelReq, CreateTalkMessageReq, ProjectTaskDto, UpdateAgentSessionReq,
    UpsertAgentReq, VaultManager,
};
use serde::{Deserialize, Serialize};

use crate::{AppState, CURRENT_VERSION, api_err};

#[derive(Deserialize)]
pub struct DiscoverAgentsReq {
    #[serde(default = "default_ollama_url")]
    pub ollama_url: String,
    #[serde(default = "default_mlx_url")]
    pub mlx_url: String,
}

#[derive(Deserialize)]
pub struct AgentSessionsQuery {
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DispatchAgentReq {
    pub agent_id: String,
    #[serde(default)]
    pub project_id: String,
    #[serde(default)]
    pub task_id: String,
    #[serde(default)]
    pub talk_channel_id: String,
    #[serde(default)]
    pub title: String,
    pub prompt: String,
    #[serde(default = "default_true")]
    pub execute_live: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct DispatchAgentResultDto {
    pub session: AgentSessionDto,
    pub talk_channel_id: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct IngestTaskInput {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_prio")]
    pub priority: String,
    #[serde(default)]
    pub assignee: String,
    #[serde(default)]
    pub due_date: String,
    #[serde(default)]
    pub folder_uri: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct IngestAgentTasksReq {
    #[serde(default)]
    pub tasks: Vec<IngestTaskInput>,
    #[serde(default)]
    pub raw_text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct IngestAgentTasksResultDto {
    pub session: AgentSessionDto,
    pub created_tasks: Vec<ProjectTaskDto>,
    pub talk_channel_id: String,
}

fn default_ollama_url() -> String {
    "http://127.0.0.1:11434".to_string()
}

fn default_mlx_url() -> String {
    "http://127.0.0.1:8080".to_string()
}

fn default_true() -> bool {
    true
}

fn default_prio() -> String {
    "medium".to_string()
}

fn user_home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn find_binary(names: &[&str], extra_paths: &[&str]) -> Option<String> {
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate.to_string_lossy().to_string());
                }
                #[cfg(windows)]
                {
                    let exe = dir.join(format!("{name}.exe"));
                    if exe.is_file() {
                        return Some(exe.to_string_lossy().to_string());
                    }
                    let cmd = dir.join(format!("{name}.cmd"));
                    if cmd.is_file() {
                        return Some(cmd.to_string_lossy().to_string());
                    }
                }
            }
        }
    }
    for raw in extra_paths {
        let p = Path::new(raw);
        if p.is_file() {
            return Some(raw.to_string());
        }
    }
    None
}

async fn fetch_ollama_models(base_url: &str) -> Vec<String> {
    let clean = base_url.trim().trim_end_matches('/');
    if clean.is_empty() {
        return Vec::new();
    }
    let client = filepass_auth::net::build_http_client(
        Some(&format!("SkillPass/{CURRENT_VERSION}")),
        Duration::from_millis(850),
    );
    let url = format!("{clean}/api/tags");
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(bytes) = resp.bytes().await else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Vec::new();
    };
    val.get("models")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("name").and_then(|n| n.as_str()).map(str::to_string))
                .take(12)
                .collect()
        })
        .unwrap_or_default()
}

async fn fetch_mlx_models(base_url: &str) -> Vec<String> {
    let clean = base_url.trim().trim_end_matches('/');
    if clean.is_empty() {
        return Vec::new();
    }
    let client = filepass_auth::net::build_http_client(
        Some(&format!("SkillPass/{CURRENT_VERSION}")),
        Duration::from_millis(850),
    );
    let url = format!("{clean}/v1/models");
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(bytes) = resp.bytes().await else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Vec::new();
    };
    val.get("data")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("id").and_then(|n| n.as_str()).map(str::to_string))
                .take(12)
                .collect()
        })
        .unwrap_or_default()
}

pub async fn discover_and_sync_agents(
    state: &AppState,
    ollama_url: &str,
    mlx_url: &str,
) -> Result<Vec<AgentDto>> {
    let home = user_home_dir();
    let (ollama_models, mlx_models) =
        tokio::join!(fetch_ollama_models(ollama_url), fetch_mlx_models(mlx_url));

    let codex_bin = find_binary(&["codex"], &["/opt/homebrew/bin/codex", "/usr/local/bin/codex"]);
    let claude_bin = find_binary(
        &["claude"],
        &["/opt/homebrew/bin/claude", "/usr/local/bin/claude"],
    );
    let agy_bin = find_binary(
        &["agy", "antigravity"],
        &["/opt/homebrew/bin/agy", "/usr/local/bin/agy"],
    );
    let gemini_bin = find_binary(
        &["gemini"],
        &["/opt/homebrew/bin/gemini", "/usr/local/bin/gemini"],
    );
    let ollama_bin = find_binary(
        &["ollama"],
        &["/opt/homebrew/bin/ollama", "/usr/local/bin/ollama"],
    );
    let mlx_bin = find_binary(
        &["mlx_lm.server", "mlx_lm.generate"],
        &["/opt/homebrew/bin/mlx_lm.server"],
    );

    let mut presets = vec![
        UpsertAgentReq {
            id: Some("agent_codex".to_string()),
            name: "OpenAI Codex".to_string(),
            provider: "codex".to_string(),
            kind: "cli".to_string(),
            endpoint_url: String::new(),
            model_name: "codex".to_string(),
            binary_path: codex_bin.clone().unwrap_or_default(),
            status: if codex_bin.is_some() || home.join(".codex").exists() {
                "detected".to_string()
            } else {
                "mcp_ready".to_string()
            },
            capabilities: vec!["code".into(), "mcp".into(), "tasks".into()],
            notes: "Codex CLI / MCP kliens csatlakoztatás a ProjectPass-hoz és EditPass-hoz.".into(),
        },
        UpsertAgentReq {
            id: Some("agent_claude".to_string()),
            name: "Anthropic Claude Code".to_string(),
            provider: "claude".to_string(),
            kind: "cli".to_string(),
            endpoint_url: String::new(),
            model_name: "claude-sonnet".to_string(),
            binary_path: claude_bin.clone().unwrap_or_default(),
            status: if claude_bin.is_some() || home.join(".claude").exists() {
                "detected".to_string()
            } else {
                "mcp_ready".to_string()
            },
            capabilities: vec!["code".into(), "mcp".into(), "tasks".into()],
            notes: "Claude Code CLI / Desktop MCP integráció.".into(),
        },
        UpsertAgentReq {
            id: Some("agent_antigravity".to_string()),
            name: "Antigravity Agent".to_string(),
            provider: "antigravity".to_string(),
            kind: "cli".to_string(),
            endpoint_url: String::new(),
            model_name: "antigravity".to_string(),
            binary_path: agy_bin.clone().unwrap_or_default(),
            status: if agy_bin.is_some() || home.join(".gemini/antigravity").exists() {
                "detected".to_string()
            } else {
                "mcp_ready".to_string()
            },
            capabilities: vec!["ide".into(), "mcp".into(), "workflows".into()],
            notes: "Google Antigravity CLI és natív MCP összeköttetés.".into(),
        },
        UpsertAgentReq {
            id: Some("agent_gemini".to_string()),
            name: "Google Gemini CLI".to_string(),
            provider: "gemini".to_string(),
            kind: "cli".to_string(),
            endpoint_url: String::new(),
            model_name: "gemini-2.5-pro".to_string(),
            binary_path: gemini_bin.clone().unwrap_or_default(),
            status: if gemini_bin.is_some() || home.join(".gemini").exists() {
                "detected".to_string()
            } else {
                "mcp_ready".to_string()
            },
            capabilities: vec!["reasoning".into(), "mcp".into(), "tasks".into()],
            notes: "Gemini CLI és MCP bridge.".into(),
        },
        UpsertAgentReq {
            id: Some("agent_perplexity".to_string()),
            name: "Perplexity MCP".to_string(),
            provider: "perplexity".to_string(),
            kind: "mcp_client".to_string(),
            endpoint_url: "http://127.0.0.1:47832/mcp".to_string(),
            model_name: "sonar-pro".to_string(),
            binary_path: String::new(),
            status: "mcp_ready".to_string(),
            capabilities: vec!["research".into(), "mcp".into()],
            notes: "Külső Perplexity App / MCP kliens csatlakoztatása a SkillPass Space MCP-hez.".into(),
        },
        UpsertAgentReq {
            id: Some("agent_grok".to_string()),
            name: "xAI Grok MCP".to_string(),
            provider: "grok".to_string(),
            kind: "mcp_client".to_string(),
            endpoint_url: "http://127.0.0.1:47832/mcp".to_string(),
            model_name: "grok-3".to_string(),
            binary_path: String::new(),
            status: "mcp_ready".to_string(),
            capabilities: vec!["reasoning".into(), "mcp".into()],
            notes: "Külső Grok / xAI kliens csatlakoztatása a SkillPass Space MCP-hez.".into(),
        },
    ];

    if ollama_models.is_empty() {
        presets.push(UpsertAgentReq {
            id: Some("agent_ollama_default".to_string()),
            name: "Ollama (Helyi LLM)".to_string(),
            provider: "ollama".to_string(),
            kind: "local_llm".to_string(),
            endpoint_url: ollama_url.trim().trim_end_matches('/').to_string(),
            model_name: "llama3.2".to_string(),
            binary_path: ollama_bin.clone().unwrap_or_default(),
            status: if ollama_bin.is_some() {
                "installed".to_string()
            } else {
                "offline".to_string()
            },
            capabilities: vec!["local".into(), "live_dispatch".into()],
            notes: "Helyi Ollama szerver (http://127.0.0.1:11434). Indítsd el a modellek listázásához.".into(),
        });
    } else {
        for model in ollama_models {
            let safe_id = format!(
                "agent_ollama_{}",
                model
                    .chars()
                    .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                    .collect::<String>()
            );
            presets.push(UpsertAgentReq {
                id: Some(safe_id),
                name: format!("Ollama · {model}"),
                provider: "ollama".to_string(),
                kind: "local_llm".to_string(),
                endpoint_url: ollama_url.trim().trim_end_matches('/').to_string(),
                model_name: model,
                binary_path: ollama_bin.clone().unwrap_or_default(),
                status: "online".to_string(),
                capabilities: vec!["local".into(), "live_dispatch".into()],
                notes: "Aktív helyi Ollama modell közvetlen feladatkiosztáshoz.".into(),
            });
        }
    }

    if mlx_models.is_empty() {
        presets.push(UpsertAgentReq {
            id: Some("agent_mlx_default".to_string()),
            name: "Apple MLX Local Server".to_string(),
            provider: "mlx".to_string(),
            kind: "local_llm".to_string(),
            endpoint_url: mlx_url.trim().trim_end_matches('/').to_string(),
            model_name: "mlx-community/Qwen2.5-7B-Instruct-4bit".to_string(),
            binary_path: mlx_bin.clone().unwrap_or_default(),
            status: if mlx_bin.is_some() {
                "installed".to_string()
            } else {
                "offline".to_string()
            },
            capabilities: vec!["local".into(), "apple_silicon".into(), "live_dispatch".into()],
            notes: "Apple Silicon MLX LM OpenAI-kompatibilis szerver (pl. mlx_lm.server --port 8080).".into(),
        });
    } else {
        for model in mlx_models {
            let safe_id = format!(
                "agent_mlx_{}",
                model
                    .chars()
                    .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                    .collect::<String>()
            );
            presets.push(UpsertAgentReq {
                id: Some(safe_id),
                name: format!("MLX · {model}"),
                provider: "mlx".to_string(),
                kind: "local_llm".to_string(),
                endpoint_url: mlx_url.trim().trim_end_matches('/').to_string(),
                model_name: model,
                binary_path: mlx_bin.clone().unwrap_or_default(),
                status: "online".to_string(),
                capabilities: vec!["local".into(), "apple_silicon".into(), "live_dispatch".into()],
                notes: "Aktív helyi Apple MLX modell OpenAI-kompatibilis feladatkiosztáshoz.".into(),
            });
        }
    }

    let vault = state.vault.clone();
    tokio::task::spawn_blocking(move || -> Result<Vec<AgentDto>> {
        for preset in presets {
            vault.upsert_agent(preset)?;
        }
        vault.list_agents()
    })
    .await?
}

fn ensure_project_talk_channel(vault: &VaultManager, project_id: &str) -> Result<String> {
    let channels = vault.list_talk_channels()?;
    if !project_id.trim().is_empty()
        && let Some(existing) = channels.iter().find(|c| c.project_id == project_id)
    {
        return Ok(existing.id.clone());
    }

    let proj_name = vault
        .list_projects()?
        .into_iter()
        .find(|p| p.id == project_id)
        .map(|p| p.name)
        .unwrap_or_else(|| "AgentPass".to_string());

    if project_id.trim().is_empty()
        && let Some(first) = channels.first()
    {
        return Ok(first.id.clone());
    }

    let ch = vault.create_talk_channel(CreateTalkChannelReq {
        name: format!("🤖 {proj_name} · Agentok"),
        topic: "ProjectPass <-> AgentPass & TalkPass munkanapló".to_string(),
        kind: "project".to_string(),
        project_id: project_id.to_string(),
        linked_folder_uri: String::new(),
        participants: vec!["SkillPass Space".to_string(), "AgentPass".to_string()],
        meeting_notes: String::new(),
    })?;
    Ok(ch.id)
}

pub(crate) async fn dispatch_agent_session_core(
    state: &AppState,
    req: DispatchAgentReq,
) -> Result<DispatchAgentResultDto> {
    let prompt = req.prompt.trim().to_string();
    if prompt.is_empty() {
        anyhow::bail!("A feladat / prompt megadása kötelező.");
    }

    let vault = state.vault.clone();
    let agent_id = req.agent_id.clone();
    let project_id = req.project_id.clone();
    let task_id = req.task_id.clone();
    let req_channel_id = req.talk_channel_id.clone();
    let title_override = req.title.clone();
    let prompt_copy = prompt.clone();

    let (agent, channel_id, mut session) = tokio::task::spawn_blocking(move || -> Result<_> {
        let agent = vault
            .get_agent(&agent_id)?
            .with_context(|| format!("Agent not found: {agent_id}"))?;
        let ch_id = if !req_channel_id.trim().is_empty() {
            req_channel_id
        } else {
            ensure_project_talk_channel(&vault, &project_id)?
        };

        let sess_title = if !title_override.trim().is_empty() {
            title_override.trim().to_string()
        } else {
            let snippet: String = prompt_copy.chars().take(48).collect();
            format!("{} — {}", agent.name, snippet)
        };

        let session = vault.create_agent_session(CreateAgentSessionReq {
            agent_id: agent.id.clone(),
            agent_name: agent.name.clone(),
            provider: agent.provider.clone(),
            project_id: project_id.clone(),
            task_id: task_id.clone(),
            talk_channel_id: ch_id.clone(),
            title: sess_title,
            status: "dispatched".to_string(),
            prompt: prompt_copy.clone(),
            response_text: String::new(),
        })?;

        let log_body = if task_id.trim().is_empty() {
            format!("📤 [AgentPass -> {}] Feladat kiosztva:\n{}", agent.name, prompt_copy)
        } else {
            format!(
                "📤 [AgentPass -> {}] (#{} feladat) Feladat kiosztva:\n{}",
                agent.name, task_id, prompt_copy
            )
        };
        vault.add_talk_message(
            &ch_id,
            CreateTalkMessageReq {
                sender: "ProjectPass".to_string(),
                kind: "agent_dispatch".to_string(),
                body: log_body,
                translated_body: String::new(),
                lang: "hu".to_string(),
                attachment_uri: String::new(),
                attachment_name: session.id.clone(),
            },
        )?;

        Ok((agent, ch_id, session))
    })
    .await??;

    // Live execution for Ollama / MLX if requested
    let mut final_status = if agent.provider == "ollama" || agent.provider == "mlx" {
        "completed".to_string()
    } else {
        "queued_mcp".to_string()
    };
    let response_text = if req.execute_live && agent.provider == "ollama" {
        let base = if agent.endpoint_url.trim().is_empty() {
            default_ollama_url()
        } else {
            agent.endpoint_url.trim().trim_end_matches('/').to_string()
        };
        let model = if agent.model_name.trim().is_empty() {
            "llama3.2".to_string()
        } else {
            agent.model_name.clone()
        };
        let client = filepass_auth::net::build_http_client(
            Some(&format!("SkillPass/{CURRENT_VERSION}")),
            Duration::from_secs(30),
        );
        let body = serde_json::json!({
            "model": model,
            "prompt": prompt,
            "stream": false
        });
        let body_bytes = serde_json::to_vec(&body).unwrap_or_default();
        match client
            .post(format!("{base}/api/generate"))
            .header("Content-Type", "application/json")
            .body(body_bytes)
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => resp
                .bytes()
                .await
                .ok()
                .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
                .and_then(|v| v.get("response").and_then(|r| r.as_str()).map(str::to_string))
                .unwrap_or_else(|| "Ollama üres választ adott.".to_string()),
            Ok(resp) => {
                final_status = "error".to_string();
                format!("Ollama hiba ({})", resp.status())
            }
            Err(e) => {
                final_status = "queued_mcp".to_string();
                format!("Az Ollama szerver nem elérhető ({base}): {e}")
            }
        }
    } else if req.execute_live && agent.provider == "mlx" {
        let base = if agent.endpoint_url.trim().is_empty() {
            default_mlx_url()
        } else {
            agent.endpoint_url.trim().trim_end_matches('/').to_string()
        };
        let model = if agent.model_name.trim().is_empty() {
            "default".to_string()
        } else {
            agent.model_name.clone()
        };
        let client = filepass_auth::net::build_http_client(
            Some(&format!("SkillPass/{CURRENT_VERSION}")),
            Duration::from_secs(30),
        );
        let body = serde_json::json!({
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.2
        });
        let body_bytes = serde_json::to_vec(&body).unwrap_or_default();
        match client
            .post(format!("{base}/v1/chat/completions"))
            .header("Content-Type", "application/json")
            .body(body_bytes)
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => resp
                .bytes()
                .await
                .ok()
                .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
                .and_then(|v| {
                    v.get("choices")
                        .and_then(|c| c.as_array())
                        .and_then(|arr| arr.first())
                        .and_then(|first| first.get("message"))
                        .and_then(|msg| msg.get("content"))
                        .and_then(|s| s.as_str())
                        .map(str::to_string)
                })
                .unwrap_or_else(|| "MLX üres választ adott.".to_string()),
            Ok(resp) => {
                final_status = "error".to_string();
                format!("MLX szerver hiba ({})", resp.status())
            }
            Err(e) => {
                final_status = "queued_mcp".to_string();
                format!("Az MLX szerver nem elérhető ({base}): {e}")
            }
        }
    } else {
        format!(
            "MCP Session várólistán ({}). A csatlakoztatott CLI/MCP agent (`skillpass_list_tasks` / session `{}`) átveheti a feladatot és beküldheti a lépéseket a `skillpass_ingest_agent_tasks` toolon keresztül.",
            agent.provider, session.id
        )
    };

    let vault2 = state.vault.clone();
    let sess_id = session.id.clone();
    let ch_id_2 = channel_id.clone();
    let resp_copy = response_text.clone();
    let status_copy = final_status.clone();
    let agent_name_copy = agent.name.clone();

    session = tokio::task::spawn_blocking(move || -> Result<AgentSessionDto> {
        let upd = vault2.update_agent_session(
            &sess_id,
            UpdateAgentSessionReq {
                status: Some(status_copy),
                response_text: Some(resp_copy.clone()),
                talk_channel_id: Some(ch_id_2.clone()),
                ingested_tasks: None,
            },
        )?;
        vault2.add_talk_message(
            &ch_id_2,
            CreateTalkMessageReq {
                sender: format!("🤖 {agent_name_copy}"),
                kind: "agent_response".to_string(),
                body: resp_copy,
                translated_body: String::new(),
                lang: "hu".to_string(),
                attachment_uri: String::new(),
                attachment_name: upd.id.clone(),
            },
        )?;
        Ok(upd)
    })
    .await??;

    Ok(DispatchAgentResultDto {
        session,
        talk_channel_id: channel_id,
    })
}

pub(crate) fn parse_tasks_from_raw_text(raw: &str) -> Vec<IngestTaskInput> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        let cleaned = trimmed
            .strip_prefix("- [ ] ")
            .or_else(|| trimmed.strip_prefix("- [x] "))
            .or_else(|| trimmed.strip_prefix("- "))
            .or_else(|| trimmed.strip_prefix("* "))
            .or_else(|| {
                let mut parts = trimmed.splitn(2, ". ");
                let num = parts.next()?;
                let rest = parts.next()?;
                if !num.is_empty() && num.chars().all(|c| c.is_ascii_digit()) {
                    Some(rest)
                } else {
                    None
                }
            })
            .unwrap_or(trimmed)
            .trim();
        if cleaned.len() >= 3 && !cleaned.starts_with('#') {
            out.push(IngestTaskInput {
                title: cleaned.to_string(),
                description: String::new(),
                priority: "medium".to_string(),
                assignee: String::new(),
                due_date: String::new(),
                folder_uri: String::new(),
            });
        }
    }
    out
}

pub(crate) async fn ingest_agent_tasks_core(
    state: &AppState,
    session_id: String,
    req: IngestAgentTasksReq,
) -> Result<IngestAgentTasksResultDto> {
    let vault = state.vault.clone();
    tokio::task::spawn_blocking(move || -> Result<IngestAgentTasksResultDto> {
        let sess = vault
            .get_agent_session(&session_id)?
            .with_context(|| format!("Agent session {session_id} not found"))?;
        if sess.project_id.trim().is_empty() {
            anyhow::bail!("Ehhez az agent sessionhöz nincs ProjectPass projekt rendelve.");
        }

        let mut items = req.tasks;
        if items.is_empty() {
            let source = if !req.raw_text.trim().is_empty() {
                req.raw_text.as_str()
            } else {
                sess.response_text.as_str()
            };
            items = parse_tasks_from_raw_text(source);
        }
        if items.is_empty() {
            anyhow::bail!("Nem található bevehető feladat az agent válaszában.");
        }

        let mut created = Vec::new();
        let mut ingested_ids = sess.ingested_tasks.clone();
        for item in items {
            let task = vault.create_project_task(
                &sess.project_id,
                CreateProjectTaskReq {
                    title: item.title,
                    description: item.description,
                    status: "todo".to_string(),
                    priority: item.priority,
                    assignee: if item.assignee.trim().is_empty() {
                        sess.agent_name.clone()
                    } else {
                        item.assignee
                    },
                    due_date: item.due_date,
                    folder_uri: item.folder_uri,
                    checklist: Vec::new(),
                    attachments: Vec::new(),
                    source_ref: format!("agent-session:{}", sess.id),
                },
            )?;
            ingested_ids.push(task.id.clone());
            created.push(task);
        }

        let ch_id = if !sess.talk_channel_id.trim().is_empty() {
            sess.talk_channel_id.clone()
        } else {
            ensure_project_talk_channel(&vault, &sess.project_id)?
        };

        let summary_lines = created
            .iter()
            .map(|t| format!("• {} [{}]", t.title, t.id))
            .collect::<Vec<_>>()
            .join("\n");
        vault.add_talk_message(
            &ch_id,
            CreateTalkMessageReq {
                sender: format!("📥 ProjectPass <- {}", sess.agent_name),
                kind: "agent_tasks_ingested".to_string(),
                body: format!(
                    "{} db feladat bevéve a ProjectPass táblába:\n{}",
                    created.len(),
                    summary_lines
                ),
                translated_body: String::new(),
                lang: "hu".to_string(),
                attachment_uri: String::new(),
                attachment_name: sess.id.clone(),
            },
        )?;

        let updated_sess = vault.update_agent_session(
            &sess.id,
            UpdateAgentSessionReq {
                status: Some("ingested".to_string()),
                response_text: None,
                talk_channel_id: Some(ch_id.clone()),
                ingested_tasks: Some(ingested_ids),
            },
        )?;

        Ok(IngestAgentTasksResultDto {
            session: updated_sess,
            created_tasks: created,
            talk_channel_id: ch_id,
        })
    })
    .await?
}

// =========================================================================
// HTTP Handlers
// =========================================================================

pub(crate) async fn agents_list_handler(State(state): State<AppState>) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_agents()).await {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub(crate) async fn agents_discover_handler(
    State(state): State<AppState>,
    req_opt: Option<Json<DiscoverAgentsReq>>,
) -> Response {
    let (ollama_url, mlx_url) = match req_opt {
        Some(Json(r)) => (r.ollama_url, r.mlx_url),
        None => (default_ollama_url(), default_mlx_url()),
    };
    match discover_and_sync_agents(&state, &ollama_url, &mlx_url).await {
        Ok(items) => Json(items).into_response(),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
    }
}

pub(crate) async fn agents_upsert_handler(
    State(state): State<AppState>,
    Json(req): Json<UpsertAgentReq>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_agent(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub(crate) async fn agents_update_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(mut req): Json<UpsertAgentReq>,
) -> Response {
    req.id = Some(id);
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.upsert_agent(req)).await {
        Ok(Ok(item)) => Json(item).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub(crate) async fn agents_delete_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.delete_agent(&id)).await {
        Ok(Ok(deleted)) => Json(serde_json::json!({ "ok": true, "deleted": deleted })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub(crate) async fn agent_sessions_list_handler(
    State(state): State<AppState>,
    Query(q): Query<AgentSessionsQuery>,
) -> Response {
    let vault = state.vault.clone();
    match tokio::task::spawn_blocking(move || vault.list_agent_sessions(q.project_id.as_deref()))
        .await
    {
        Ok(Ok(items)) => Json(items).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub(crate) async fn agent_sessions_dispatch_handler(
    State(state): State<AppState>,
    Json(req): Json<DispatchAgentReq>,
) -> Response {
    match dispatch_agent_session_core(&state, req).await {
        Ok(res) => Json(res).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

pub(crate) async fn agent_sessions_ingest_tasks_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<IngestAgentTasksReq>,
) -> Response {
    match ingest_agent_tasks_core(&state, id, req).await {
        Ok(res) => Json(res).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}
