import React, { createContext, useContext } from "react";
import { api, openAppWindow } from "../api/client";
import type {
  ConflictPolicy,
  CopyPassInboxPayload,
  CopyPassOsIntegrationStatus,
  CopyPassPlanResponse,
  CopyPassPreset,
  MergedTransferAuditResponse,
  PassIntentPayload,
  TransferAuditCloudSyncResult,
  TransferJob,
  TransferJobCloudSnapshot,
  TransferMode,
  TransferOptions,
} from "../types/api";

export interface PassHostBridge {
  planCapacity: (req: {
    sources: string[];
    dest_dir: string;
    expand_single_dir?: boolean;
    skip_hidden_system?: boolean;
    exclude_patterns?: string[];
  }) => Promise<CopyPassPlanResponse>;
  startTransfer: (req: {
    sources: string[];
    dest_dir: string;
    mode: TransferMode;
    verify_after_copy: boolean;
    conflict_policy: ConflictPolicy;
    target_name?: string;
    options?: Partial<TransferOptions>;
  }) => Promise<TransferJob>;
  continueTransfer: (
    id: string,
    req: {
      new_dest_dir?: string;
      include_failed?: boolean;
      include_pending?: boolean;
    }
  ) => Promise<TransferJob>;
  restartTransfer: (id: string) => Promise<TransferJob>;
  deleteTransfer: (id: string) => Promise<{ ok: boolean }>;
  listMergedTransferAudit: (limit?: number) => Promise<MergedTransferAuditResponse>;
  syncTransferAuditToCloud: () => Promise<TransferAuditCloudSyncResult>;
  listCloudTransferBackups: () => Promise<TransferJobCloudSnapshot[]>;
  restoreCloudTransferBackup: (id: string) => Promise<TransferJob>;
  deleteCloudTransferBackup: (id: string) => Promise<{ ok: boolean }>;
  backupTransferToCloud: (id: string) => Promise<{ note?: string | null }>;
  transferErrorsCsvUrl: (id: string) => Promise<string>;
  transferAuditCsvUrl: (limit?: number) => Promise<string>;
  listPresets: () => Promise<CopyPassPreset[]>;
  savePreset: (preset: CopyPassPreset) => Promise<CopyPassPreset>;
  deletePreset: (id: string) => Promise<{ ok: boolean }>;
  consumeCopyPassInbox: (peek?: boolean) => Promise<{ payload?: CopyPassInboxPayload | null }>;
  pushCopyPassInbox: (
    payload: Partial<CopyPassInboxPayload>
  ) => Promise<{ ok: boolean; payload: CopyPassInboxPayload }>;
  consumePassInbox: (
    appId: string,
    peek?: boolean
  ) => Promise<{ payload?: PassIntentPayload | null }>;
  getOsIntegration: () => Promise<CopyPassOsIntegrationStatus>;
  installOsIntegration: () => Promise<{ ok: boolean }>;
  openStandaloneWindow: (appId: string, title: string) => Promise<void>;
}

export function createDaemonPassHostBridge(): PassHostBridge {
  return {
    planCapacity: (req) => api.planCopyPass(req),
    startTransfer: (req) =>
      api.createTransfer({
        ...req,
        options: req.options
          ? {
              concurrency: req.options.concurrency ?? 4,
              max_retries: req.options.max_retries ?? 1,
              stop_on_error: req.options.stop_on_error ?? false,
              preserve_timestamps: req.options.preserve_timestamps ?? true,
              skip_hidden_system: req.options.skip_hidden_system ?? false,
              exclude_patterns: req.options.exclude_patterns ?? [],
              bandwidth_limit_mbps: req.options.bandwidth_limit_mbps ?? 0,
              sync_state_to_cloud: req.options.sync_state_to_cloud ?? false,
            }
          : undefined,
      }),
    continueTransfer: (id, req) => api.continueTransfer(id, req),
    restartTransfer: (id) => api.restartTransfer(id),
    deleteTransfer: (id) => api.deleteTransfer(id),
    listMergedTransferAudit: (limit = 250) => api.listMergedTransferAudit(limit),
    syncTransferAuditToCloud: () => api.syncTransferAuditToCloud(),
    listCloudTransferBackups: () => api.listCloudTransferBackups(),
    restoreCloudTransferBackup: (id) => api.restoreCloudTransferBackup(id),
    deleteCloudTransferBackup: (id) => api.deleteCloudTransferBackup(id),
    backupTransferToCloud: (id) => api.backupTransferToCloud(id),
    transferErrorsCsvUrl: (id) => api.transferErrorsCsvUrl(id),
    transferAuditCsvUrl: (limit = 250) => api.transferAuditCsvUrl(limit),
    listPresets: () => api.listCopyPassPresets(),
    savePreset: (preset) => api.saveCopyPassPreset(preset),
    deletePreset: (id) => api.deleteCopyPassPreset(id),
    consumeCopyPassInbox: (peek = false) => api.consumeCopyPassInbox(peek),
    pushCopyPassInbox: (payload) => api.pushCopyPassInbox(payload),
    consumePassInbox: (appId, peek = false) => api.consumePassInbox(appId, peek),
    getOsIntegration: () => api.getCopyPassOsIntegration(),
    installOsIntegration: () => api.installCopyPassOsIntegration(),
    openStandaloneWindow: (appId, title) => openAppWindow(appId, title),
  };
}

const defaultBridge = createDaemonPassHostBridge();

const PassHostContext = createContext<PassHostBridge>(defaultBridge);

export const PassHostProvider: React.FC<{
  bridge?: PassHostBridge;
  children: React.ReactNode;
}> = ({ bridge, children }) =>
  React.createElement(
    PassHostContext.Provider,
    { value: bridge ?? defaultBridge },
    children
  );

export function usePassHost(): PassHostBridge {
  return useContext(PassHostContext);
}
