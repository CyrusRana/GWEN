export {};
declare global {
  type GwenResearchSource = { title: string; url: string; publishedDate?: string; evidence: string };
  interface Window {
    gwen: {
      getStatus(): Promise<{ modelConfigured: boolean; ownerAuthenticated: boolean; authProvider: string; dbReady: boolean; authConfigured: boolean; dataSharingAccepted: boolean; examMode: boolean; stopped: boolean; providers: Record<string, boolean | string> }>;
      getSettings(): Promise<{ endpoint: string; model: string; hasApiKey: boolean; hasGeminiTtsKey: boolean; provider: string; dataSharingAccepted: boolean; voiceDataAccepted: boolean; rememberConversations: boolean; customWebsites: { name: string; url: string }[] }>;
      getHistory(): Promise<{ role: 'user' | 'assistant'; content: string; sources?: GwenResearchSource[] }[]>;
      clearHistory(): Promise<{ ok: boolean }>;
      getMemory(): Promise<{ ok: boolean; items?: { id: string; title: string; content: string; createdAt: string; updatedAt: string }[]; error?: string }>;
      addMemory(input: { title: string; content: string }): Promise<{ ok: boolean; item?: { id: string; title: string; content: string; createdAt: string; updatedAt: string }; error?: string }>;
      deleteMemory(id: string): Promise<{ ok: boolean; error?: string }>;
      clearMemory(): Promise<{ ok: boolean; error?: string }>;
      getActivity(): Promise<{ ok: boolean; items?: { id: string; at: string; type: string; label: string }[]; error?: string }>;
      saveSettings(settings: { endpoint: string; model: string; apiKey?: string; provider: string; dataSharingAccepted: boolean; voiceDataAccepted: boolean; rememberConversations: boolean; customWebsites: { name: string; url: string }[] }): Promise<{ ok: boolean; hasApiKey: boolean; error?: string }>;
      checkLlmConnection(input: { endpoint: string; model: string }): Promise<{ ok: boolean; state: string; message: string }>;
      chat(text: string, file?: { name: string; text: string; sha256: string; byteLength: number; approvalId: string; approvalToken: string }): Promise<{ ok: boolean; text?: string; sources?: GwenResearchSource[]; error?: string }>;
      synthesizeSpeech(text: string, signal?: AbortSignal): Promise<{ ok: boolean; audio?: string; mimeType?: string; model?: string; voice?: string; error?: string }>;
      requestFileShareApproval(input: { name: string; prompt: string; sha256: string; byteLength: number }): Promise<{ ok: boolean; requestId?: string; token?: string; endpoint?: string; model?: string; provider?: string; error?: string }>;
      cancelFileShareApproval(requestId: string): Promise<{ ok: boolean; error?: string }>;
      setupPassword(password: string): Promise<{ ok: boolean; error?: string }>;
      login(password: string): Promise<{ ok: boolean; error?: string }>;
      logout(): Promise<{ ok: boolean }>;
      stop(): Promise<{ ok: boolean }>;
      resume(): Promise<{ ok: boolean }>;
      setExamMode(enabled: boolean): Promise<{ ok: boolean; reauthenticationRequired: boolean; error?: string }>;
      quickAction(action: 'Chrome' | 'YouTube' | 'Calculator' | 'Files'): Promise<{ ok: boolean; opened?: string; error?: string }>;
      openUrl(name: string, url: string): Promise<{ ok: boolean; opened?: string; error?: string }>;
      onApproval(callback: (approval: { requestId: string; risk: number; summary: string; args: Record<string, unknown>; token: string }) => void): () => void;
      onProgress(callback: (update: { phase: string; label: string }) => void): () => void;
      respondApproval(response: { requestId: string; token: string; approved: boolean }): void;
    };
  }
}
