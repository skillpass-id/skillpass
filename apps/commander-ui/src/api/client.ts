import type {
  ConflictPolicy,
  CustomLocale,
  DaemonConnection,
  DiagnosticsPayload,
  ListDirResponse,
  PreviewPayload,
  TransferEvent,
  TransferJob,
  TransferMode,
  VolumeInfo,
} from "../types/api";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

let cachedConn: DaemonConnection | null = null;

export async function getDaemonConnection(): Promise<DaemonConnection> {
  if (cachedConn) return cachedConn;

  if (typeof window !== "undefined" && window.__TAURI_INTERNALS__) {
    const { invoke } = await import("@tauri-apps/api/core");
    const conn = await invoke<DaemonConnection>("get_daemon_connection");
    cachedConn = conn;
    return conn;
  }

  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") ?? import.meta.env.VITE_FILEPASS_TOKEN ?? "";
  const url =
    params.get("daemon") ??
    import.meta.env.VITE_FILEPASS_DAEMON ??
    window.location.origin;

  cachedConn = { url, token };
  return cachedConn;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const conn = await getDaemonConnection();
  const res = await fetch(`${conn.url}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-FilePass-Token": conn.token,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api = {
  listVolumes: () => apiFetch<VolumeInfo[]>("/api/volumes"),
  listDir: (uri: string) =>
    apiFetch<ListDirResponse>(`/api/vfs/list?uri=${encodeURIComponent(uri)}`),
  preview: (uri: string) =>
    apiFetch<PreviewPayload>(`/api/vfs/preview?uri=${encodeURIComponent(uri)}`),
  mkdir: (parent_uri: string, name: string) =>
    apiFetch<{ ok: boolean; uri: string }>("/api/vfs/mkdir", {
      method: "POST",
      body: JSON.stringify({ parent_uri, name }),
    }),
  rename: (uri: string, new_name: string) =>
    apiFetch<{ ok: boolean; uri: string }>("/api/vfs/rename", {
      method: "POST",
      body: JSON.stringify({ uri, new_name }),
    }),
  deleteUris: (uris: string[]) =>
    apiFetch<{ ok: boolean; deleted: number }>("/api/vfs/delete", {
      method: "POST",
      body: JSON.stringify({ uris }),
    }),
  packZip: (sources: string[], dest_zip_uri: string) =>
    apiFetch<{ ok: boolean; packed_files: number }>("/api/archive/pack", {
      method: "POST",
      body: JSON.stringify({ sources, dest_zip_uri }),
    }),
  unpackArchive: (archive_uri: string, dest_dir_uri: string) =>
    apiFetch<{ ok: boolean; unpacked_files: number }>("/api/archive/unpack", {
      method: "POST",
      body: JSON.stringify({ archive_uri, dest_dir_uri }),
    }),
  listTransfers: () => apiFetch<TransferJob[]>("/api/transfers"),
  createTransfer: (payload: {
    sources: string[];
    dest_dir: string;
    mode: TransferMode;
    verify_after_copy: boolean;
    conflict_policy: ConflictPolicy;
  }) =>
    apiFetch<TransferJob>("/api/transfers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  pauseTransfer: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/transfers/${id}/pause`, { method: "POST" }),
  resumeTransfer: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/transfers/${id}/resume`, { method: "POST" }),
  cancelTransfer: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/transfers/${id}/cancel`, { method: "POST" }),
  retryFailed: (id: string) =>
    apiFetch<TransferJob>(`/api/transfers/${id}/retry-failed`, { method: "POST" }),
  diagnostics: () => apiFetch<DiagnosticsPayload>("/api/diagnostics"),
  listLocales: () => apiFetch<CustomLocale[]>("/api/i18n/locales"),
  upsertLocale: (code: string, payload: { name: string; strings: Record<string, string> }) =>
    apiFetch<CustomLocale>(`/api/i18n/locales/${encodeURIComponent(code)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteLocale: (code: string) =>
    apiFetch<{ ok: boolean }>(`/api/i18n/locales/${encodeURIComponent(code)}`, {
      method: "DELETE",
    }),
};

export async function subscribeTransferEvents(
  onEvent: (ev: TransferEvent) => void
): Promise<() => void> {
  const conn = await getDaemonConnection();
  const wsBase = conn.url.replace(/^http/, "ws");
  let closed = false;
  let ws: WebSocket | null = null;
  let timer: number | undefined;

  const connect = () => {
    if (closed) return;
    ws = new WebSocket(`${wsBase}/ws?token=${encodeURIComponent(conn.token)}`);
    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as TransferEvent;
        onEvent(parsed);
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = () => {
      if (!closed) {
        timer = window.setTimeout(connect, 1500);
      }
    };
  };

  connect();
  return () => {
    closed = true;
    if (timer) window.clearTimeout(timer);
    ws?.close();
  };
}
