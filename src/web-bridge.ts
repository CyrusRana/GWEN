type Approval = { requestId: string; risk: number; summary: string; args: Record<string, unknown>; token: string };
type Progress = { phase: string; label: string };

async function request<T>(path: string, init: RequestInit = {}): Promise<{ ok: boolean; data?: T; error?: string }> {
  try {
    const response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers }
    });
    const data = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, data } : { ok: false, error: data.error || `GWEN request failed (${response.status}).` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'GWEN service is unavailable.' };
  }
}

export function installWebBridge() {
  window.gwen = {
    getStatus: async () => {
      const result = await request<Record<string, unknown>>('/api/auth/session');
      if (!result.ok || !result.data) return { modelConfigured: false, ownerAuthenticated: false, authProvider: 'GWEN web service unavailable', dbReady: false, authConfigured: false, dataSharingAccepted: false, examMode: false, stopped: true, providers: {} };
      return {
        modelConfigured: Boolean(result.data.modelConfigured), ownerAuthenticated: Boolean(result.data.ownerAuthenticated),
        authProvider: String(result.data.authProvider || ''), dbReady: Boolean(result.data.dbReady),
        authConfigured: Boolean(result.data.authConfigured), dataSharingAccepted: Boolean(result.data.dataSharingAccepted),
        examMode: Boolean(result.data.examMode), stopped: Boolean(result.data.stopped),
        providers: (result.data.providers || {}) as Record<string, boolean | string>
      };
    },
    getSettings: async () => {
      const result = await request<Record<string, unknown>>('/api/settings');
      if (!result.ok || !result.data) throw new Error(result.error || 'Could not load GWEN Settings.');
      return result.data as Awaited<ReturnType<Window['gwen']['getSettings']>>;
    },
    getHistory: async () => {
      const result = await request<{ history: Awaited<ReturnType<Window['gwen']['getHistory']>> }>('/api/history');
      return result.data?.history || [];
    },
    clearHistory: async () => {
      const result = await request('/api/history', { method: 'DELETE' });
      return { ok: result.ok };
    },
    getMemory: async () => {
      const result = await request<{ items: Awaited<ReturnType<Window['gwen']['getMemory']>>['items'] }>('/api/memory');
      return result.ok ? { ok: true, items: result.data?.items || [] } : { ok: false, error: result.error };
    },
    addMemory: async input => {
      const result = await request<{ item: NonNullable<Awaited<ReturnType<Window['gwen']['addMemory']>>['item']> }>('/api/memory', { method: 'POST', body: JSON.stringify(input) });
      return result.ok && result.data?.item ? { ok: true, item: result.data.item } : { ok: false, error: result.error || 'Could not save this memory.' };
    },
    deleteMemory: async id => {
      const result = await request(`/api/memory/${encodeURIComponent(id)}`, { method: 'DELETE' });
      return { ok: result.ok, error: result.error };
    },
    clearMemory: async () => {
      const result = await request('/api/memory', { method: 'DELETE' });
      return { ok: result.ok, error: result.error };
    },
    getActivity: async () => {
      const result = await request<{ items: Awaited<ReturnType<Window['gwen']['getActivity']>>['items'] }>('/api/activity');
      return result.ok ? { ok: true, items: result.data?.items || [] } : { ok: false, error: result.error };
    },
    saveSettings: async settings => {
      const result = await request<{ hasApiKey: boolean }>('/api/settings', { method: 'PUT', body: JSON.stringify(settings) });
      return result.ok ? { ok: true, hasApiKey: Boolean(result.data?.hasApiKey) } : { ok: false, hasApiKey: false, error: result.error };
    },
    checkLlmConnection: async input => {
      const response = await fetch('/api/integrations/llm-check', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: input.endpoint, model: input.model })
      });
      const result = await response.json().catch(() => ({}));
      return { ok: response.ok, state: String(result.state || 'request_error'), message: String(result.message || result.error || `Provider check failed (${response.status}).`) };
    },
    setupPassword: async password => {
      const result = await request('/api/auth/setup', { method: 'POST', body: JSON.stringify({ password }) });
      return { ok: result.ok, error: result.error };
    },
    login: async password => {
      const result = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) });
      return { ok: result.ok, error: result.error };
    },
    logout: async () => {
      const result = await request('/api/auth/logout', { method: 'POST', body: '{}' });
      return { ok: result.ok };
    },
    chat: async (text, file) => {
      const result = await request<{ text: string; sources?: GwenResearchSource[] }>('/api/chat', { method: 'POST', body: JSON.stringify({ text, ...(file ? { file: { name: file.name, text: file.text, sha256: file.sha256, byteLength: file.byteLength }, fileApprovalId: file.approvalId, fileApprovalToken: file.approvalToken } : {}) }) });
      return result.ok ? { ok: true, text: result.data?.text || '', sources: result.data?.sources || [] } : { ok: false, error: result.error };
    },
    synthesizeSpeech: async (text, signal) => {
      const result = await request<{ audio: string; mimeType: string; model: string; voice: string }>('/api/speech', { method: 'POST', body: JSON.stringify({ text }), signal });
      return result.ok && result.data ? { ok: true, ...result.data } : { ok: false, error: result.error };
    },
    requestFileShareApproval: async input => {
      const result = await request<{ requestId: string; token: string; endpoint: string; model: string; provider: string }>('/api/file-sharing/requests', { method: 'POST', body: JSON.stringify(input) });
      return result.ok && result.data ? { ok: true, requestId: result.data.requestId, token: result.data.token, endpoint: result.data.endpoint, model: result.data.model, provider: result.data.provider } : { ok: false, error: result.error };
    },
    cancelFileShareApproval: async requestId => {
      const result = await request(`/api/file-sharing/requests/${encodeURIComponent(requestId)}`, { method: 'DELETE' });
      return { ok: result.ok, error: result.error };
    },
    stop: async () => { const result = await request('/api/stop', { method: 'POST', body: '{}' }); return { ok: result.ok }; },
    resume: async () => { const result = await request('/api/resume', { method: 'POST', body: '{}' }); return { ok: result.ok }; },
    setExamMode: async enabled => {
      const result = await request<{ reauthenticationRequired?: boolean }>('/api/exam', { method: 'POST', body: JSON.stringify({ enabled }) });
      return { ok: result.ok, reauthenticationRequired: Boolean(result.data?.reauthenticationRequired), error: result.error };
    },
    quickAction: async action => {
      if (action === 'YouTube') {
        const opened = window.open('https://www.youtube.com/', '_blank', 'noopener,noreferrer');
        return opened ? { ok: true, opened: 'YouTube in a browser tab' } : { ok: false, error: 'The browser blocked the new tab. Allow pop-ups for GWEN and retry.' };
      }
      return { ok: false, error: `${action} needs the later Windows local companion. The web app cannot launch a laptop application or open local folders.` };
    },
    openUrl: async (name, url) => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') return { ok: false, error: 'Only HTTPS websites can be opened from GWEN.' };
        const opened = window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
        return opened ? { ok: true, opened: name } : { ok: false, error: 'The browser blocked the new tab. Allow pop-ups for GWEN and retry.' };
      } catch { return { ok: false, error: 'That website address is invalid.' }; }
    },
    onApproval: callback => {
      const source = new EventSource('/api/events');
      source.addEventListener('approval', event => { try { callback(JSON.parse((event as MessageEvent).data) as Approval); } catch {} });
      return () => source.close();
    },
    onProgress: callback => {
      const source = new EventSource('/api/events');
      source.addEventListener('progress', event => { try { callback(JSON.parse((event as MessageEvent).data) as Progress); } catch {} });
      return () => source.close();
    },
    respondApproval: response => {
      void request('/api/approvals/respond', { method: 'POST', body: JSON.stringify(response) });
    }
  };
}
