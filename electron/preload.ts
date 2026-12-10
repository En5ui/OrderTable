import { contextBridge, ipcRenderer } from 'electron';
import type { CheckTrackerSummary } from '../packages/checker/checkEngine';
import type { SchedulerStatus } from '../packages/checker/scheduler';
import type { CheckRunWithTracker } from '../packages/db/checkRunRepo';
import type {
  CreateTrackerInput,
  GlobalSettings,
  SyncBranchesResult,
  Tracker,
  UpdateTrackerInput,
  UpdateTrackerSettingsInput,
} from '../packages/shared/types';

export interface ElectronAPI {
  trackers: {
    list: () => Promise<Tracker[]>;
    get: (id: number) => Promise<Tracker | undefined>;
    create: (input: CreateTrackerInput) => Promise<Tracker>;
    update: (id: number, input: UpdateTrackerInput) => Promise<Tracker>;
    setActive: (id: number, isActive: boolean) => Promise<Tracker>;
    delete: (id: number) => Promise<boolean>;
    detectBranches: (id: number) => Promise<SyncBranchesResult>;
    checkNow: (id: number) => Promise<CheckTrackerSummary>;
    setBranchSelected: (id: number, branchName: string, isSelected: boolean) => Promise<Tracker>;
    addBranch: (id: number, branchName: string) => Promise<Tracker>;
    toggleDate: (id: number, dateStr: string) => Promise<Tracker>;
    clearAllDates: (id: number) => Promise<{ tracker: Tracker; clearedCount: number }>;
    updateSettings: (id: number, input: UpdateTrackerSettingsInput) => Promise<Tracker>;
  };
  checkRuns: {
    list: (options?: { trackerId?: number; limit?: number }) => Promise<CheckRunWithTracker[]>;
  };
  scheduler: {
    status: () => Promise<SchedulerStatus>;
  };
  settings: {
    get: () => Promise<GlobalSettings>;
    update: (partial: Partial<GlobalSettings>) => Promise<GlobalSettings>;
    sendTestEmail: (partial?: Partial<GlobalSettings>) => Promise<{ sent: boolean; error?: string }>;
  };
  browser: {
    openLogin: (targetUrl: string) => Promise<{ opened: boolean }>;
    openExternal: (targetUrl: string) => Promise<{ opened: boolean }>;
  };
}

const api: ElectronAPI = {
  trackers: {
    list: () => ipcRenderer.invoke('trackers:list'),
    get: (id) => ipcRenderer.invoke('trackers:get', id),
    create: (input) => ipcRenderer.invoke('trackers:create', input),
    update: (id, input) => ipcRenderer.invoke('trackers:update', id, input),
    setActive: (id, isActive) => ipcRenderer.invoke('trackers:setActive', id, isActive),
    delete: (id) => ipcRenderer.invoke('trackers:delete', id),
    detectBranches: (id) => ipcRenderer.invoke('trackers:detectBranches', id),
    checkNow: (id) => ipcRenderer.invoke('trackers:checkNow', id),
    setBranchSelected: (id, branchName, isSelected) =>
      ipcRenderer.invoke('trackers:setBranchSelected', id, branchName, isSelected),
    addBranch: (id, branchName) => ipcRenderer.invoke('trackers:addBranch', id, branchName),
    toggleDate: (id, dateStr) => ipcRenderer.invoke('trackers:toggleDate', id, dateStr),
    clearAllDates: (id) => ipcRenderer.invoke('trackers:clearAllDates', id),
    updateSettings: (id, input) => ipcRenderer.invoke('trackers:updateSettings', id, input),
  },
  checkRuns: {
    list: (options) => ipcRenderer.invoke('checkRuns:list', options),
  },
  scheduler: {
    status: () => ipcRenderer.invoke('scheduler:status'),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (partial) => ipcRenderer.invoke('settings:update', partial),
    sendTestEmail: (partial) => ipcRenderer.invoke('settings:sendTestEmail', partial),
  },
  browser: {
    openLogin: (targetUrl) => ipcRenderer.invoke('browser:openLogin', targetUrl),
    openExternal: (targetUrl) => ipcRenderer.invoke('browser:openExternal', targetUrl),
  },
};

contextBridge.exposeInMainWorld('electronAPI', api);
