import type {
  CreateTrackerInput,
  GlobalSettings,
  SyncBranchesResult,
  Tracker,
  UpdateTrackerInput,
  UpdateTrackerSettingsInput,
} from '../packages/shared/types';

async function httpJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `請求失敗 (${res.status})`);
  }
  return data as T;
}

export const trackerApi = {
  async list(): Promise<Tracker[]> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.list();
    }
    return httpJson<Tracker[]>('/api/trackers');
  },

  async create(input: CreateTrackerInput): Promise<Tracker> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.create(input);
    }
    return httpJson<Tracker>('/api/trackers', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async update(id: number, input: UpdateTrackerInput): Promise<Tracker> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.update(id, input);
    }
    return httpJson<Tracker>(`/api/trackers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  async setActive(id: number, isActive: boolean): Promise<Tracker> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.setActive(id, isActive);
    }
    return httpJson<Tracker>(`/api/trackers/${id}/active`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    });
  },

  async delete(id: number): Promise<boolean> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.delete(id);
    }
    await httpJson<{ deleted: boolean }>(`/api/trackers/${id}`, {
      method: 'DELETE',
    });
    return true;
  },

  async detectBranches(id: number): Promise<SyncBranchesResult> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.detectBranches(id);
    }
    return httpJson<SyncBranchesResult>(`/api/trackers/${id}/detect-branches`, {
      method: 'POST',
    });
  },

  async setBranchSelected(id: number, branchName: string, isSelected: boolean): Promise<Tracker> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.setBranchSelected(id, branchName, isSelected);
    }
    return httpJson<Tracker>(`/api/trackers/${id}/branches`, {
      method: 'PATCH',
      body: JSON.stringify({ branch_name: branchName, is_selected: isSelected }),
    });
  },

  async toggleDate(id: number, dateStr: string): Promise<Tracker> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.toggleDate(id, dateStr);
    }
    return httpJson<Tracker>(`/api/trackers/${id}/dates/toggle`, {
      method: 'POST',
      body: JSON.stringify({ date: dateStr }),
    });
  },

  async clearAllDates(id: number): Promise<{ tracker: Tracker; clearedCount: number }> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.clearAllDates(id);
    }
    return httpJson<{ tracker: Tracker; clearedCount: number }>(`/api/trackers/${id}/dates`, {
      method: 'DELETE',
    });
  },

  async updateSettings(id: number, input: UpdateTrackerSettingsInput): Promise<Tracker> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.updateSettings(id, input);
    }
    return httpJson<Tracker>(`/api/trackers/${id}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  async getGlobalSettings(): Promise<GlobalSettings> {
    if (window.electronAPI) {
      return window.electronAPI.settings.get();
    }
    return httpJson<GlobalSettings>('/api/settings');
  },

  async updateGlobalSettings(partial: Partial<GlobalSettings>): Promise<GlobalSettings> {
    if (window.electronAPI) {
      return window.electronAPI.settings.update(partial);
    }
    return httpJson<GlobalSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(partial),
    });
  },

  async sendTestEmail(
    partial?: Partial<GlobalSettings>
  ): Promise<{ sent: boolean; error?: string }> {
    if (window.electronAPI) {
      return window.electronAPI.settings.sendTestEmail(partial);
    }
    return httpJson<{ sent: boolean; error?: string }>('/api/settings/test-email', {
      method: 'POST',
      body: JSON.stringify(partial ?? {}),
    });
  },

  async checkNow(id: number) {
    if (window.electronAPI) {
      return window.electronAPI.trackers.checkNow(id);
    }
    return httpJson<import('../packages/checker/checkEngine').CheckTrackerSummary>(
      `/api/trackers/${id}/check-now`,
      { method: 'POST' }
    );
  },

  async listCheckRuns(options?: { trackerId?: number; limit?: number }) {
    if (window.electronAPI) {
      return window.electronAPI.checkRuns.list(options);
    }
    const params = new URLSearchParams();
    if (options?.trackerId !== undefined) params.set('trackerId', String(options.trackerId));
    if (options?.limit !== undefined) params.set('limit', String(options.limit));
    const qs = params.toString();
    return httpJson<import('../packages/db/checkRunRepo').CheckRunWithTracker[]>(
      `/api/check-runs${qs ? `?${qs}` : ''}`
    );
  },

  async getSchedulerStatus() {
    if (window.electronAPI) {
      return window.electronAPI.scheduler.status();
    }
    return httpJson<import('../packages/checker/scheduler').SchedulerStatus>(
      '/api/scheduler/status'
    );
  },

  async addBranch(id: number, branchName: string): Promise<Tracker> {
    if (window.electronAPI) {
      return window.electronAPI.trackers.addBranch(id, branchName);
    }
    return httpJson<Tracker>(`/api/trackers/${id}/branches`, {
      method: 'POST',
      body: JSON.stringify({ branch_name: branchName }),
    });
  },

  async openLoginWindow(targetUrl: string): Promise<{ opened: boolean }> {
    if (window.electronAPI) {
      return window.electronAPI.browser.openLogin(targetUrl);
    }
    return httpJson<{ opened: boolean }>('/api/browser/open-login', {
      method: 'POST',
      body: JSON.stringify({ target_url: targetUrl }),
    });
  },

  async openExternalBrowser(targetUrl: string): Promise<{ opened: boolean }> {
    if (window.electronAPI) {
      return window.electronAPI.browser.openExternal(targetUrl);
    }
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
    return { opened: true };
  },
};
