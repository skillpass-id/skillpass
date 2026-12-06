use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

use url::Url;

const PROXY_ENV_VARS: &[&str] = &[
    "HTTPS_PROXY",
    "https_proxy",
    "ALL_PROXY",
    "all_proxy",
    "HTTP_PROXY",
    "http_proxy",
];

fn is_loopback_host(host: &str) -> bool {
    matches!(
        host.trim_matches(|c| c == '[' || c == ']'),
        "127.0.0.1" | "localhost" | "::1"
    )
}

/// Returns `true` only when `proxy_url` points to a loopback host whose port refuses connections.
/// Non-loopback or unparsable proxies are left untouched (`false`).
pub fn is_dead_loopback_proxy(proxy_url: &str) -> bool {
    let raw = proxy_url.trim();
    if raw.is_empty() {
        return false;
    }
    let with_scheme = if raw.contains("://") {
        raw.to_string()
    } else {
        format!("http://{raw}")
    };
    let Ok(parsed) = Url::parse(&with_scheme) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    if !is_loopback_host(host) {
        return false;
    }
    let port = parsed
        .port()
        .unwrap_or(if parsed.scheme() == "https" { 443 } else { 80 });
    let host_clean = host.trim_matches(|c| c == '[' || c == ']');
    let addrs: Vec<SocketAddr> = match (host_clean, port).to_socket_addrs() {
        Ok(it) => it.collect(),
        Err(_) => return true,
    };
    !addrs
        .iter()
        .any(|addr| TcpStream::connect_timeout(addr, Duration::from_millis(300)).is_ok())
}

/// Checks proxy environment variables (read-only) for an unreachable loopback proxy.
pub fn proxy_env_is_dead() -> bool {
    PROXY_ENV_VARS.iter().any(|name| {
        std::env::var(name)
            .ok()
            .filter(|v| !v.trim().is_empty())
            .map(|v| is_dead_loopback_proxy(&v))
            .unwrap_or(false)
    })
}

fn build_client_inner(
    user_agent: Option<&str>,
    timeout: Duration,
    force_no_proxy: bool,
) -> reqwest::Client {
    let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
    let _ = rustls::crypto::ring::default_provider().install_default();

    let mut root_store = rustls::RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());

    let tls_cfg = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map(|b| b.with_root_certificates(root_store).with_no_client_auth());

    let mut builder = reqwest::Client::builder().timeout(timeout);
    if let Ok(cfg) = tls_cfg {
        builder = builder.tls_backend_preconfigured(cfg);
    }
    if let Some(ua) = user_agent {
        builder = builder.user_agent(ua.to_string());
    }
    if force_no_proxy {
        builder = builder.no_proxy();
    }
    builder.build().unwrap_or_else(|_| reqwest::Client::new())
}

/// Builds a reqwest client with bundled WebPKI root CAs (avoiding Android
/// platform-verifier crashes), honoring real proxies while bypassing any dead
/// loopback proxy inherited from the launching environment.
pub fn build_http_client(user_agent: Option<&str>, timeout: Duration) -> reqwest::Client {
    let dead = proxy_env_is_dead();
    if dead {
        tracing::warn!("Ignoring unreachable loopback proxy from environment");
    }
    build_client_inner(user_agent, timeout, dead)
}

/// Builds a reqwest client with bundled WebPKI root CAs that always bypasses
/// environment proxies (`.no_proxy()`). Used for loopback traffic and as a
/// live fallback when an inherited loopback proxy stops listening after startup.
pub fn build_direct_http_client(user_agent: Option<&str>, timeout: Duration) -> reqwest::Client {
    build_client_inner(user_agent, timeout, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn detects_dead_and_live_loopback_proxies() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let url = format!("http://127.0.0.1:{port}");
        assert!(!is_dead_loopback_proxy(&url));
        drop(listener);
        assert!(is_dead_loopback_proxy(&url));
        assert!(!is_dead_loopback_proxy("http://proxy.example.com:8080"));
        assert!(!is_dead_loopback_proxy(""));
    }
}
