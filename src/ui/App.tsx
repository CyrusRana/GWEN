import { useEffect, useRef, useState, type FormEvent } from 'react';
import { buildTravelPlanningPrompt } from '../travel-plan.js';

type ResearchSource = { title: string; url: string; publishedDate?: string; evidence: string };
type Message = { role: 'user' | 'gwen'; text: string; sources?: ResearchSource[] };
type Approval = { requestId: string; risk: number; summary: string; args: Record<string, unknown>; token: string };
type MemoryItem = { id: string; title: string; content: string; createdAt: string; updatedAt: string };
type ActivityItem = { id: string; at: string; type: string; label: string };
type Section = 'Home' | 'Applications' | 'Files' | 'Travel' | 'Calendar' | 'Permissions' | 'System' | 'Memory';
type LocalFilePreview = { name: string; text: string; byteLength: number; sha256: string | null };
type FileShareReview = LocalFilePreview & { prompt: string; requestId: string; token: string; endpoint: string; model: string; provider: string };
type BrowserRecognition = {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
type SpeechWindow = Window & { SpeechRecognition?: new () => BrowserRecognition; webkitSpeechRecognition?: new () => BrowserRecognition };

function renderSafeLinks(text: string, providerSourceUrls: Set<string> = new Set()) {
  return text.split(/(https:\/\/[^\s<>"']+)/g).map((part, index) => {
    if (!part.startsWith('https://')) return part;
    const match = part.match(/[),.!?;:]+$/);
    const suffix = match?.[0] || '';
    const candidate = suffix ? part.slice(0, -suffix.length) : part;
    try {
      const url = new URL(candidate);
      if (url.username || url.password || !providerSourceUrls.has(url.toString())) return part;
      return <span key={`url-${index}`}><a href={url.toString()} target="_blank" rel="noopener noreferrer">{candidate}</a>{suffix}</span>;
    } catch { return part; }
  });
}

export default function App() {
  const [status, setStatus] = useState({ modelConfigured: false, ownerAuthenticated: false, authProvider: 'connecting to local web service', dbReady: false, authConfigured: false, dataSharingAccepted: false, examMode: false, stopped: false, providers: {} as Record<string, boolean | string> });
  const [settings, setSettings] = useState({ endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash', hasApiKey: false, hasGeminiTtsKey: false, provider: 'Google Gemini', dataSharingAccepted: false, voiceDataAccepted: false, rememberConversations: false, customWebsites: [] as { name: string; url: string }[] });
  const [showSettings, setShowSettings] = useState(false);
  const [llmCheck, setLlmCheck] = useState({ busy: false, state: 'untested', message: 'Connection has not been checked.' });
  const [activeSection, setActiveSection] = useState<Section>('Home');
  const [memoryItems, setMemoryItems] = useState<MemoryItem[]>([]);
  const [memoryTitle, setMemoryTitle] = useState('');
  const [memoryContent, setMemoryContent] = useState('');
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [localFilePreview, setLocalFilePreview] = useState<LocalFilePreview | null>(null);
  const [fileQuestion, setFileQuestion] = useState('');
  const [fileReview, setFileReview] = useState<FileShareReview | null>(null);
  const [fileReviewBusy, setFileReviewBusy] = useState(false);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [websiteName, setWebsiteName] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [tripForm, setTripForm] = useState({ origin: '', destination: '', departure: '', returnDate: '', travelers: '1', budget: '', preferences: '' });
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [progress, setProgress] = useState('');
  const [messages, setMessages] = useState<Message[]>([{ role: 'gwen', text: 'The desktop agent is starting. Owner camera verification is not connected, so GWEN remains locked.' }]);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [speechBars, setSpeechBars] = useState<number[]>(() => Array.from({ length: 12 }, () => 0.12));
  const [voiceMode, setVoiceMode] = useState<'off' | 'wake' | 'active'>('off');
  const [voiceConsent, setVoiceConsent] = useState(false);
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const speechAudioRef = useRef<HTMLAudioElement | null>(null);
  const speechContextRef = useRef<AudioContext | null>(null);
  const speechAnalyserRef = useRef<AnalyserNode | null>(null);
  const speechSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const speechFrameRef = useRef<number | null>(null);
  const speechRequestRef = useRef<AbortController | null>(null);
  const speechObjectUrlRef = useRef<string | null>(null);
  const voiceListeningRef = useRef(false);
  const voicePausedRef = useRef(false);
  const voiceSessionRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const previousAuth = useRef(false);
  const [now, setNow] = useState(new Date());
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [serviceReady, setServiceReady] = useState(false);

  useEffect(() => {
    void window.gwen.getStatus().then(async s => {
      setStatus(s); setServiceReady(true);
      if (s.ownerAuthenticated) {
        const cfg = await window.gwen.getSettings().catch(() => null); if (cfg) setSettings(cfg);
        const history = await window.gwen.getHistory(); if (history.length) setMessages(history.map(m => ({ role: m.role === 'user' ? 'user' : 'gwen', text: m.content, sources: m.sources })));
        const memories = await window.gwen.getMemory(); if (memories.ok) setMemoryItems(memories.items || []);
        const recent = await window.gwen.getActivity(); if (recent.ok) setActivity(recent.items || []);
      }
    });
    const off = window.gwen.onApproval(setApproval);
    const offProgress = window.gwen.onProgress(update => {
      setProgress(update.label);
      if (update.phase === 'stopped' || update.phase === 'exam') { stopBrowserVoice(); stopSpeech(); }
    });
    const tick = window.setInterval(() => setNow(new Date()), 1000);
    return () => { off(); offProgress(); window.clearInterval(tick); };
  }, []);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);
  useEffect(() => {
    if (status.ownerAuthenticated && !previousAuth.current) speak("Hi Cyrus. I'm online. What can I do for you today?");
    previousAuth.current = status.ownerAuthenticated;
  }, [status.ownerAuthenticated]);
  useEffect(() => { if (!status.ownerAuthenticated || status.examMode || status.stopped) stopBrowserVoice(); }, [status.ownerAuthenticated, status.examMode, status.stopped]);
  useEffect(() => () => { stopBrowserVoice(); stopSpeech(); void speechContextRef.current?.close().catch(() => {}); }, []);

  function releaseSpeechAudio() {
    if (speechFrameRef.current !== null) window.cancelAnimationFrame(speechFrameRef.current);
    speechFrameRef.current = null;
    speechSourceRef.current?.disconnect();
    speechAnalyserRef.current?.disconnect();
    speechSourceRef.current = null;
    speechAnalyserRef.current = null;
    const audio = speechAudioRef.current;
    speechAudioRef.current = null;
    if (audio) { audio.onplay = null; audio.onended = null; audio.onerror = null; audio.pause(); audio.removeAttribute('src'); }
    if (speechObjectUrlRef.current) URL.revokeObjectURL(speechObjectUrlRef.current);
    speechObjectUrlRef.current = null;
    setSpeechBars(Array.from({ length: 12 }, () => 0.12));
  }
  function prepareSpeechContext() {
    try {
      const context = speechContextRef.current || new AudioContext();
      speechContextRef.current = context;
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch {
      // Voice output still falls back to the browser's built-in speech engine.
    }
  }
  function startSpeechVisualizer(audio: HTMLAudioElement) {
    try {
      prepareSpeechContext();
      const context = speechContextRef.current;
      if (!context) return;
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      const source = context.createMediaElementSource(audio);
      source.connect(analyser);
      analyser.connect(context.destination);
      speechAnalyserRef.current = analyser;
      speechSourceRef.current = source;
      const bins = new Uint8Array(analyser.frequencyBinCount);
      const sample = () => {
        if (speechAudioRef.current !== audio || speechAnalyserRef.current !== analyser) return;
        analyser.getByteFrequencyData(bins);
        const bars = Array.from({ length: 12 }, (_, index) => {
          const start = Math.floor(index * bins.length / 12);
          const end = Math.max(start + 1, Math.floor((index + 1) * bins.length / 12));
          let total = 0;
          for (let bin = start; bin < end; bin++) total += bins[bin];
          return Math.max(0.08, Math.min(1, total / (end - start) / 155));
        });
        setSpeechBars(bars);
        speechFrameRef.current = window.requestAnimationFrame(sample);
      };
      void context.resume().catch(() => {});
      speechFrameRef.current = window.requestAnimationFrame(sample);
    } catch {
      // Audio playback remains available if Web Audio analysis is unavailable.
    }
  }
  function stopSpeech() {
    speechRequestRef.current?.abort();
    speechRequestRef.current = null;
    releaseSpeechAudio();
    window.speechSynthesis?.cancel();
    setSpeaking(false);
  }
  function speak(text: string, onComplete?: () => void) {
    if (!text.trim()) { onComplete?.(); return; }
    stopSpeech();
    const speakWithBrowser = () => {
      if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') { setSpeaking(false); onComplete?.(); return; }
      const utterance = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices();
      utterance.voice = voices.find(v => /zira|aria|jenny|samantha|female/i.test(v.name))
        || voices.find(v => /^en[-_]/i.test(v.lang)) || null;
      utterance.rate = 0.96;
      utterance.pitch = 1.04;
      utterance.onstart = () => setSpeaking(true);
      utterance.onend = () => { setSpeaking(false); onComplete?.(); };
      utterance.onerror = () => { setSpeaking(false); onComplete?.(); };
      window.speechSynthesis.speak(utterance);
    };
    if (!settings.voiceDataAccepted || !settings.dataSharingAccepted || !settings.hasGeminiTtsKey) { speakWithBrowser(); return; }
    const controller = new AbortController();
    speechRequestRef.current = controller;
    setProgress('Preparing GWEN’s spoken reply');
    void window.gwen.synthesizeSpeech(text, controller.signal).then(result => {
      if (controller.signal.aborted || speechRequestRef.current !== controller) return;
      setProgress('');
      if (!result.ok || !result.audio || result.mimeType !== 'audio/wav') { speechRequestRef.current = null; speakWithBrowser(); return; }
      try {
        const binary = atob(result.audio);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const audioUrl = URL.createObjectURL(new Blob([bytes], { type: result.mimeType }));
        const audio = new Audio(audioUrl);
        speechObjectUrlRef.current = audioUrl;
        speechAudioRef.current = audio;
        startSpeechVisualizer(audio);
        let fallbackStarted = false;
        const fallback = () => {
          if (fallbackStarted || speechAudioRef.current !== audio) return;
          fallbackStarted = true;
          if (speechRequestRef.current === controller) speechRequestRef.current = null;
          releaseSpeechAudio();
          speakWithBrowser();
        };
        audio.onplay = () => setSpeaking(true);
        audio.onended = () => {
          if (speechAudioRef.current !== audio) return;
          if (speechRequestRef.current === controller) speechRequestRef.current = null;
          releaseSpeechAudio(); setSpeaking(false); onComplete?.();
        };
        audio.onerror = fallback;
        void audio.play().catch(fallback);
      } catch { speechRequestRef.current = null; speakWithBrowser(); }
    }).catch(() => {
      if (controller.signal.aborted || speechRequestRef.current !== controller) return;
      speechRequestRef.current = null; setProgress(''); speakWithBrowser();
    });
  }
  function pauseVoiceForSpeech() {
    if (!voiceListeningRef.current || voicePausedRef.current) return false;
    voicePausedRef.current = true;
    try { recognitionRef.current?.stop(); } catch {}
    return true;
  }
  function resumeVoiceAfterSpeech(shouldResume: boolean) {
    if (!shouldResume || !voiceListeningRef.current) return;
    voicePausedRef.current = false;
    try { recognitionRef.current?.start(); } catch {
      setMessages(m => [...m, { role: 'gwen', text: 'Voice listening paused. Tap the microphone to resume.' }]);
      stopBrowserVoice();
    }
  }
  function stopBrowserVoice() {
    voiceListeningRef.current = false;
    voicePausedRef.current = false;
    voiceSessionRef.current = false;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    setVoiceMode('off');
    try { recognition?.stop(); } catch {}
  }
  function startBrowserVoice() {
    if (!status.ownerAuthenticated || status.stopped || status.examMode) return;
    if (!voiceConsent) { setShowSettings(true); setMessages(m => [...m, { role: 'gwen', text: 'Before using voice, open Settings and enable the browser speech consent. The browser speech service may process microphone audio outside this device.' }]); return; }
    const Speech = (window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition;
    if (!Speech) { setMessages(m => [...m, { role: 'gwen', text: 'This browser does not provide speech recognition. Try current Microsoft Edge or Chrome, or keep using the text box.' }]); return; }
    try {
      const recognition = new Speech();
      recognition.continuous = true; recognition.interimResults = false; recognition.lang = 'en-US';
      voiceListeningRef.current = true; voicePausedRef.current = false; recognitionRef.current = recognition; setVoiceMode('wake');
      recognition.onresult = event => {
        for (let i = event.resultIndex; i < event.results.length; i++) if (event.results[i].isFinal) void handleVoiceUtterance(event.results[i][0].transcript);
      };
      recognition.onerror = event => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed' || event.error === 'audio-capture') {
          voiceListeningRef.current = false; voiceSessionRef.current = false; setVoiceMode('off');
          setMessages(m => [...m, { role: 'gwen', text: event.error === 'audio-capture' ? 'No microphone is available. Check the selected input device.' : 'Microphone permission was denied. Allow microphone access for this local page, then try again.' }]);
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          voiceListeningRef.current = false; voiceSessionRef.current = false; setVoiceMode('off');
          setMessages(m => [...m, { role: 'gwen', text: 'Browser speech recognition stopped. Check the connection and microphone permission, then tap the microphone to retry.' }]);
        }
      };
      recognition.onend = () => {
        if (voiceListeningRef.current && !voicePausedRef.current) {
          window.setTimeout(() => {
            if (voiceListeningRef.current && !voicePausedRef.current && recognitionRef.current === recognition) {
              try { recognition.start(); } catch { stopBrowserVoice(); }
            }
          }, 250);
          return;
        }
        if (voicePausedRef.current) return;
        if (!voiceListeningRef.current && !voicePausedRef.current) { if (recognitionRef.current === recognition) recognitionRef.current = null; setVoiceMode('off'); }
      };
      recognition.start();
    } catch {
      voiceListeningRef.current = false; recognitionRef.current = null; setVoiceMode('off');
      setMessages(m => [...m, { role: 'gwen', text: 'The browser could not start its speech recognizer. Check microphone permission and try again.' }]);
    }
  }
  function toggleBrowserVoice() {
    prepareSpeechContext();
    if (speaking || speechRequestRef.current) {
      const resume = voiceListeningRef.current && voicePausedRef.current;
      stopSpeech(); setProgress('');
      if (resume) resumeVoiceAfterSpeech(true);
      else if (voiceMode === 'off') startBrowserVoice();
      return;
    }
    if (voiceMode !== 'off' || voiceListeningRef.current) { stopBrowserVoice(); return; }
    startBrowserVoice();
  }
  function handleVoiceUtterance(raw: string) {
    const text = raw.trim();
    if (!text || busyRef.current || status.stopped || status.examMode) return;
    if (/\bsee you\s*,?\s*gwen\b/i.test(text) && voiceSessionRef.current) {
      voiceSessionRef.current = false; setVoiceMode('wake');
      const resume = pauseVoiceForSpeech();
      speak("Going dark, Cyrus. I'll be waiting.", () => resumeVoiceAfterSpeech(resume));
      return;
    }
    if (!voiceSessionRef.current) {
      const wake = /\bhey\s+gwen\b/i.exec(text);
      if (!wake) return;
      voiceSessionRef.current = true; setVoiceMode('active');
      const command = text.slice(wake.index + wake[0].length).replace(/^[\s,.:;]+/, '').trim();
      const resume = pauseVoiceForSpeech();
      speak("Hi Cyrus. I'm online. What can I do for you today?", () => command ? void submitText(command, true) : resumeVoiceAfterSpeech(resume));
      return;
    }
    void submitText(text, true);
  }
  function replayLastReply() {
    prepareSpeechContext();
    const last = [...messages].reverse().find(m => m.role === 'gwen');
    if (last) speak(last.text);
  }

  async function authenticate(e: FormEvent) {
    e.preventDefault(); prepareSpeechContext(); setAuthError(''); setAuthBusy(true);
    if (!status.authConfigured && password !== passwordConfirm) { setAuthError('The passwords do not match.'); setAuthBusy(false); return; }
    const result = status.authConfigured ? await window.gwen.login(password) : await window.gwen.setupPassword(password);
    if (!result.ok) { setAuthError(result.error || 'GWEN could not sign in.'); setAuthBusy(false); return; }
    const next = await window.gwen.getStatus(); setStatus(next);
    const cfg = await window.gwen.getSettings().catch(() => null); if (cfg) setSettings(cfg);
    const memories = await window.gwen.getMemory(); if (memories.ok) setMemoryItems(memories.items || []);
    const recent = await window.gwen.getActivity(); if (recent.ok) setActivity(recent.items || []);
    setPassword(''); setPasswordConfirm(''); setAuthBusy(false);
  }

  async function saveSettings() {
    const result = await window.gwen.saveSettings({ ...settings, provider: settings.provider });
    if (!result.ok) { setMessages(m => [...m, { role: 'gwen', text: `Settings were not saved: ${result.error}` }]); return; }
    setSettings(s => ({ ...s, hasApiKey: result.hasApiKey })); setShowSettings(false);
    setMessages(m => [...m, { role: 'gwen', text: 'Web agent settings saved. The API key stays in the local server environment and is never sent by the browser.' }]);
    void window.gwen.getStatus().then(setStatus);
  }
  async function checkLlmConnection() {
    if (llmCheck.busy) return;
    setLlmCheck({ busy: true, state: 'checking', message: 'Checking the selected model through the configured endpoint…' });
    const result = await window.gwen.checkLlmConnection({ endpoint: settings.endpoint, model: settings.model });
    setLlmCheck({ busy: false, state: result.state, message: result.message });
  }
  async function send() {
    prepareSpeechContext();
    const text = draft.trim(); if (!text || busyRef.current || !status.ownerAuthenticated || status.stopped || status.examMode) return;
    setDraft(''); await submitText(text);
  }
  async function submitText(text: string, voiceTriggered = false, file?: { name: string; text: string; sha256: string; byteLength: number; approvalId: string; approvalToken: string }) {
    if (!text.trim() || busyRef.current || !status.ownerAuthenticated || status.stopped || status.examMode) return;
    const resumeVoice = voiceTriggered ? voiceListeningRef.current : pauseVoiceForSpeech();
    if (voiceTriggered && !voicePausedRef.current) pauseVoiceForSpeech();
    busyRef.current = true; setBusy(true); setProgress(file ? 'Preparing approved file analysis' : 'Planning your request'); setMessages(m => [...m, { role: 'user', text: file ? `${text}\n[One-time file analysis: ${file.name}]` : text }]);
    stopSpeech();
    const result = await window.gwen.chat(text, file);
    const reply = result.ok ? (result.text || '') : (result.error || 'GWEN could not complete that request.');
    setMessages(m => [...m, { role: 'gwen', text: reply, sources: result.sources || [] }]);
    const recent = await window.gwen.getActivity(); if (recent.ok) setActivity(recent.items || []);
    setBusy(false); busyRef.current = false; setProgress('');
    speak(reply, () => resumeVoiceAfterSpeech(resumeVoice));
  }
  async function runQuickAction(label: string) {
    const result = await window.gwen.quickAction(label as 'Chrome' | 'YouTube' | 'Calculator' | 'Files');
    setMessages(m => [...m, { role: 'gwen', text: result.ok ? `${result.opened} opened.` : (result.error || 'GWEN could not complete that action.') }]);
  }
  async function stopGwen() {
    stopBrowserVoice();
    stopSpeech(); setBusy(false); setProgress('');
    busyRef.current = false;
    await window.gwen.stop(); setStatus(await window.gwen.getStatus());
  }
  async function resumeGwen() {
    await window.gwen.resume(); setStatus(await window.gwen.getStatus());
  }
  async function toggleExamMode() {
    const next = await window.gwen.setExamMode(!status.examMode);
    if (!next.ok) { setMessages(m => [...m, { role: 'gwen', text: next.error || 'Could not change Exam Mode.' }]); return; }
    stopBrowserVoice(); stopSpeech(); setBusy(false); busyRef.current = false; setProgress('');
    if (next.reauthenticationRequired) {
      setStatus(await window.gwen.getStatus());
      setMessages([{ role: 'gwen', text: 'Exam Mode ended. Please sign in again before continuing.' }]);
      return;
    }
    setStatus(await window.gwen.getStatus());
  }
  async function logout() {
    stopBrowserVoice(); stopSpeech(); await window.gwen.logout();
    setStatus(await window.gwen.getStatus()); setMemoryItems([]); setActivity([]); setMessages([{ role: 'gwen', text: 'GWEN is locked. Sign in again when you are ready.' }]);
  }
  function answerApproval(approved: boolean) {
    if (!approval) return;
    window.gwen.respondApproval({ requestId: approval.requestId, token: approval.token, approved });
    setApproval(null);
  }
  async function eraseConversationContext() {
    if (!window.confirm('Erase this login session’s conversation context? This cannot be undone.')) return;
    const result = await window.gwen.clearHistory();
    if (result.ok) setMessages([{ role: 'gwen', text: 'This login session’s conversation context has been erased.' }]);
  }
  async function addApprovedMemory(event: FormEvent) {
    event.preventDefault();
    if (memoryBusy || !memoryTitle.trim() || !memoryContent.trim()) return;
    setMemoryBusy(true);
    const result = await window.gwen.addMemory({ title: memoryTitle.trim(), content: memoryContent.trim() });
    setMemoryBusy(false);
    if (!result.ok || !result.item) { setMessages(m => [...m, { role: 'gwen', text: result.error || 'GWEN could not save that memory.' }]); return; }
    setMemoryItems(items => [...items, result.item!]); setMemoryTitle(''); setMemoryContent('');
    const recent = await window.gwen.getActivity(); if (recent.ok) setActivity(recent.items || []);
  }
  async function removeApprovedMemory(id: string) {
    const result = await window.gwen.deleteMemory(id);
    if (!result.ok) { setMessages(m => [...m, { role: 'gwen', text: result.error || 'GWEN could not remove that memory.' }]); return; }
    setMemoryItems(items => items.filter(item => item.id !== id));
    const recent = await window.gwen.getActivity(); if (recent.ok) setActivity(recent.items || []);
  }
  async function eraseApprovedMemories() {
    if (!window.confirm('Erase all saved GWEN memories? This cannot be undone.')) return;
    const result = await window.gwen.clearMemory();
    if (result.ok) { setMemoryItems([]); const recent = await window.gwen.getActivity(); if (recent.ok) setActivity(recent.items || []); }
    else setMessages(m => [...m, { role: 'gwen', text: result.error || 'GWEN could not erase saved memory.' }]);
  }
  async function previewLocalTextFile(file?: File) {
    if (!file) return;
    if (file.size > 1024 * 1024) { setMessages(m => [...m, { role: 'gwen', text: 'For this local preview, choose a text file smaller than 1 MB.' }]); return; }
    if (!/\.(txt|md|csv|json|log)$/i.test(file.name)) { setMessages(m => [...m, { role: 'gwen', text: 'This local preview supports .txt, .md, .csv, .json and .log files.' }]); return; }
    try {
      const text = await file.text();
      const bytes = new TextEncoder().encode(text);
      let sha256: string | null = null;
      try {
        if (window.crypto?.subtle) {
          const digest = await window.crypto.subtle.digest('SHA-256', bytes);
          sha256 = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
        }
      } catch {}
      setLocalFilePreview({ name: file.name, text, byteLength: bytes.byteLength, sha256 });
      setFileQuestion('');
    }
    catch { setMessages(m => [...m, { role: 'gwen', text: 'The browser could not read that selected text file.' }]); }
  }
  async function requestFileAnalysisReview() {
    if (!localFilePreview || !fileQuestion.trim() || fileReviewBusy) return;
    if (!settings.dataSharingAccepted) { setShowSettings(true); setMessages(m => [...m, { role: 'gwen', text: 'Save the provider-data notice in Settings before requesting file analysis.' }]); return; }
    if (!settings.hasApiKey || !status.modelConfigured) { setShowSettings(true); setMessages(m => [...m, { role: 'gwen', text: 'File analysis needs a configured AI provider key. The selected file remains in this page until you confirm a one-time send.' }]); return; }
    if (!localFilePreview.sha256 || localFilePreview.byteLength > 16 * 1024) { setMessages(m => [...m, { role: 'gwen', text: 'This file can be previewed locally, but one-time AI analysis requires a secure file fingerprint and at most 16 KB of extracted text.' }]); return; }
    setFileReviewBusy(true);
    const result = await window.gwen.requestFileShareApproval({ name: localFilePreview.name, prompt: fileQuestion.trim(), sha256: localFilePreview.sha256, byteLength: localFilePreview.byteLength });
    setFileReviewBusy(false);
    if (!result.ok || !result.requestId || !result.token || !result.endpoint || !result.model || !result.provider) { setMessages(m => [...m, { role: 'gwen', text: result.error || 'GWEN could not prepare the exact file-sharing approval.' }]); return; }
    setFileReview({ ...localFilePreview, prompt: fileQuestion.trim(), requestId: result.requestId, token: result.token, endpoint: result.endpoint, model: result.model, provider: result.provider });
  }
  async function cancelFileAnalysisReview() {
    if (fileReview) await window.gwen.cancelFileShareApproval(fileReview.requestId);
    setFileReview(null);
  }
  async function confirmFileAnalysis() {
    const review = fileReview;
    if (!review || !localFilePreview || review.sha256 !== localFilePreview.sha256 || review.name !== localFilePreview.name || review.text !== localFilePreview.text || busyRef.current) return;
    setFileReview(null);
    setActiveSection('Home');
    await submitText(review.prompt, false, { name: review.name, text: review.text, sha256: review.sha256!, byteLength: review.byteLength, approvalId: review.requestId, approvalToken: review.token });
  }
  function addWebsite() {
    if (!websiteName.trim() || !websiteUrl.trim()) return;
    setSettings(s => ({ ...s, customWebsites: [...s.customWebsites, { name: websiteName.trim(), url: websiteUrl.trim() }] }));
    setWebsiteName(''); setWebsiteUrl('');
  }
  async function openConfiguredSite(name: string, url: string) {
    const result = await window.gwen.openUrl(name, url);
    if (!result.ok) setMessages(m => [...m, { role: 'gwen', text: result.error || 'Could not open that website.' }]);
  }
  async function requestTripPlan(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || !status.ownerAuthenticated || status.stopped || status.examMode) return;
    if (!settings.dataSharingAccepted) {
      setShowSettings(true);
      setMessages(m => [...m, { role: 'gwen', text: 'Review the provider-data notice in Settings before sending travel details to the AI provider.' }]);
      return;
    }
    if (!status.modelConfigured) {
      setShowSettings(true);
      setMessages(m => [...m, { role: 'gwen', text: 'Travel planning needs a configured AI provider key. Add GEMINI_API_KEY to the local server environment, restart GWEN, and try again.' }]);
      return;
    }
    if (tripForm.departure && tripForm.returnDate && tripForm.returnDate < tripForm.departure) {
      setMessages(m => [...m, { role: 'gwen', text: 'The return date must be the same as or later than the departure date.' }]);
      return;
    }
    const prompt = buildTravelPlanningPrompt(tripForm, status.providers);
    setActiveSection('Home');
    await submitText(prompt);
  }

  const builtInWebsites = [
    { name: 'LeetCode', url: 'https://leetcode.com/' },
    { name: 'LinkedIn', url: 'https://www.linkedin.com/' },
    { name: 'Codolio', url: 'https://codolio.com/' },
    { name: 'YouTube', url: 'https://www.youtube.com/' },
    { name: 'GitHub', url: 'https://github.com/' },
    { name: 'Outlook', url: 'https://outlook.live.com/' },
    { name: 'Gmail', url: 'https://mail.google.com/' }
  ];
  const sectionView = activeSection === 'Travel' ? <section className="workspace-view panel">
    <div className="section-label">AI-POWERED TRAVEL PLANNING</div><h1>Plan a trip</h1>
    <p className="page-copy">Describe your route, dates and preferences. GWEN will use configured research and route tools when they are available, then continue the plan in the conversation. Search providers do not reserve or buy anything.</p>
    <form className="travel-form" onSubmit={e => void requestTripPlan(e)}>
      <label>Starting city or location<input value={tripForm.origin} onChange={e => setTripForm(t => ({ ...t, origin: e.target.value }))} maxLength={160} placeholder="e.g. Delhi" /></label>
      <label>Destination or route<input value={tripForm.destination} onChange={e => setTripForm(t => ({ ...t, destination: e.target.value }))} maxLength={160} placeholder="e.g. Manali and nearby hikes" required /></label>
      <label>Departure date<input type="date" value={tripForm.departure} onChange={e => setTripForm(t => ({ ...t, departure: e.target.value }))} /></label>
      <label>Return date<input type="date" value={tripForm.returnDate} onChange={e => setTripForm(t => ({ ...t, returnDate: e.target.value }))} /></label>
      <label>Travelers<input type="number" min="1" max="9" value={tripForm.travelers} onChange={e => setTripForm(t => ({ ...t, travelers: e.target.value }))} required /></label>
      <label>Budget and currency<input value={tripForm.budget} onChange={e => setTripForm(t => ({ ...t, budget: e.target.value }))} maxLength={80} placeholder="e.g. ₹30,000 total" /></label>
      <label className="travel-wide">Interests, pace, accessibility or other constraints<textarea value={tripForm.preferences} onChange={e => setTripForm(t => ({ ...t, preferences: e.target.value }))} maxLength={1200} placeholder="e.g. scenic treks, vegetarian food, relaxed mornings; avoid overnight buses" /></label>
      <div className="travel-submit travel-wide"><button className="button-primary" disabled={busy || !status.ownerAuthenticated || status.stopped || status.examMode}>{busy ? 'GWEN IS WORKING…' : 'ASK GWEN TO PLAN'}</button><small>AI requests are sent only after provider-data consent. Live quotes depend on configured providers; no booking is performed.</small></div>
    </form>
    <div className="integration-list travel-integrations"><div><b>Web research</b><span>{status.providers.webResearch === true ? 'TAVILY CONNECTED' : 'TAVILY_API_KEY NEEDED'}</span></div><div><b>Route estimates</b><span>{status.providers.maps === true ? 'GOOGLE MAPS CONNECTED' : 'GOOGLE_MAPS_API_KEY NEEDED'}</span></div><div><b>Flights & events</b><span>SEARCH ONLY · NO RESERVATIONS OR PAYMENTS</span></div><div><b>Plan context</b><span>FOLLOW-UPS STAY IN THIS LOGIN SESSION</span></div></div>
  </section> : activeSection === 'Applications' ? <section className="workspace-view panel">
    <div className="section-label">CONFIGURED WEB DESTINATIONS</div><h1>Applications & websites</h1>
    <p className="page-copy">These open as browser tabs. GWEN does not sign in or read account data. Opening Windows applications such as Chrome itself still needs the local companion.</p>
    <div className="website-grid">{[...builtInWebsites, ...settings.customWebsites].map((site, i) => <a className="website-tile" key={`${site.name}-${site.url}-${i}`} href={site.url} target="_blank" rel="noopener noreferrer"><span>↗</span><b>{site.name}</b><small>{site.url}</small></a>)}</div>
    <button className="button-secondary" onClick={() => setShowSettings(true)}>MANAGE WEBSITE ALLOWLIST</button>
  </section> : activeSection === 'Files' ? <section className="workspace-view panel">
    <div className="section-label">BROWSER FILE PICKER</div><h1>Files</h1>
    <p className="page-copy">Choose a supported text file to preview it locally. If you ask GWEN to analyze it, she first shows the exact file, question, model and destination. The file text is sent only after you confirm that one-time request. Nothing is sent when you merely select or preview a file.</p>
    <label className="file-picker">Choose a text file<input type="file" accept=".txt,.md,.csv,.json,.log,text/plain,text/markdown,text/csv,application/json" onChange={e => void previewLocalTextFile(e.currentTarget.files?.[0])}/></label>
    {localFilePreview && <><div className="file-preview"><div className="panel-head"><b>{localFilePreview.name}</b><button className="button-secondary" onClick={() => { setLocalFilePreview(null); setFileQuestion(''); }}>CLEAR FILE</button></div><small className="file-size">{(localFilePreview.byteLength / 1024).toFixed(1)} KB of extracted text · Preview remains in this browser</small><pre>{localFilePreview.text}</pre></div><label className="file-question">What do you want GWEN to do with this file?<textarea value={fileQuestion} onChange={e => setFileQuestion(e.target.value)} maxLength={12000} placeholder="e.g. Summarize the main points and list the dates"/></label><button className="button-primary file-review-button" onClick={() => void requestFileAnalysisReview()} disabled={fileReviewBusy || !fileQuestion.trim() || !localFilePreview.sha256 || localFilePreview.byteLength > 16 * 1024 || !status.ownerAuthenticated || status.stopped || status.examMode}>{fileReviewBusy ? 'PREPARING REVIEW…' : 'REVIEW EXACT SHARING DETAILS'}</button><p className="file-limit">AI analysis accepts up to 16 KB of extracted text. Larger files can still be previewed locally; select a smaller file for AI analysis.</p></>}
    <div className="capability-note"><b>Local companion required for file operations</b><span>Folder search, file organization, copying, moving, renaming and deleting are not available in this browser build. One-time AI analysis is limited to your selected supported text file, requires its own confirmation, and sends at most 16 KB of extracted text to the model shown in the confirmation.</span></div>
  </section> : activeSection === 'Calendar' ? <section className="workspace-view panel">
    <div className="section-label">CALENDAR CONNECTION</div><h1>Calendar</h1>
    <p className="page-copy">Your calendar account is not connected, so GWEN cannot see events or claim anything is scheduled. Open your calendar directly, or connect an authorized Google or Microsoft integration when its OAuth setup is added.</p>
    <div className="website-grid"><a className="website-tile" href="https://calendar.google.com/" target="_blank" rel="noopener noreferrer"><span>↗</span><b>Google Calendar</b><small>Open in a browser tab</small></a><a className="website-tile" href="https://outlook.office.com/calendar/" target="_blank" rel="noopener noreferrer"><span>↗</span><b>Outlook Calendar</b><small>Open in a browser tab</small></a></div>
    <div className="capability-note"><b>Private event access: not connected</b><span>Upcoming events stay blank until an OAuth integration is configured and tested.</span></div>
  </section> : activeSection === 'Permissions' ? <section className="workspace-view panel">
    <div className="section-label">INDEPENDENT PERMISSION ENGINE</div><h1>Permissions</h1>
    <div className="permission-list"><div><b>AI requests</b><span>{settings.dataSharingAccepted ? 'Allowed after your provider notice consent' : 'Blocked until you accept provider data sharing in Settings'}</span></div><div><b>Web research and route lookup</b><span>Read-only; available only when the matching server key is configured</span></div><div><b>Bookings, payments and email sending</b><span>Disabled: no transaction or mail provider is connected</span></div><div><b>Files and Windows applications</b><span>Disabled in browser; local companion not connected</span></div><div><b>Camera identity / liveness</b><span>Not connected; password is currently the only login method</span></div><div><b>Voice</b><span>{voiceConsent ? 'Browser speech allowed only while this page is open' : 'Off until you enable it in Settings and tap the microphone'}</span></div></div>
    <p className="page-copy">The LLM cannot grant itself permissions. High-impact tools remain unavailable until an authorized provider or local companion is installed and tested.</p><button className="button-secondary" onClick={() => setShowSettings(true)}>OPEN PRIVACY SETTINGS</button>
  </section> : activeSection === 'System' ? <section className="workspace-view panel">
    <div className="section-label">LIVE SERVICE STATUS</div><h1>System</h1>
    <div className="permission-list"><div><b>Local GWEN service</b><span>{status.dbReady ? 'Connected on this computer' : 'Not reachable'}</span></div><div><b>Gemini AI</b><span>{settings.hasApiKey ? `${settings.model} · key configured` : 'Waiting for GEMINI_API_KEY'}</span></div><div><b>Tavily web research</b><span>{status.providers.webResearch ? 'Configured' : 'Waiting for TAVILY_API_KEY'}</span></div><div><b>Google Maps routes</b><span>{status.providers.maps ? 'Configured' : 'Waiting for GOOGLE_MAPS_API_KEY'}</span></div><div><b>Background operation</b><span>Unavailable after this browser tab closes; no background listener is running</span></div></div>
    <div className="system-actions"><button className="button-secondary" onClick={() => void (status.stopped ? resumeGwen() : stopGwen())} disabled={status.examMode}>{status.stopped ? 'RESUME GWEN' : 'STOP GWEN'}</button><button className="button-secondary" onClick={() => void toggleExamMode()} disabled={!status.ownerAuthenticated}>{status.examMode ? 'EXIT EXAM MODE' : 'ENABLE EXAM MODE'}</button><button className="button-secondary" onClick={() => setShowSettings(true)}>INTEGRATION SETTINGS</button></div>
  </section> : activeSection === 'Memory' ? <section className="workspace-view panel">
    <div className="section-label">USER-APPROVED PERSONAL MEMORY</div><h1>Memory</h1>
    <p className="page-copy">Only information you add here is saved. GWEN can search these notes during a request after you accept sending request context to your AI provider. Memory is encrypted on this computer using a key derived from your recovery password. Do not save passwords, access keys, one-time codes or payment details.</p>
    <form className="memory-form" onSubmit={e => void addApprovedMemory(e)}><label>Short title<input value={memoryTitle} onChange={e => setMemoryTitle(e.target.value)} maxLength={80} placeholder="e.g. Travel preference" required/></label><label>What should GWEN remember?<textarea value={memoryContent} onChange={e => setMemoryContent(e.target.value)} maxLength={800} placeholder="Add a preference or useful fact you want GWEN to remember" required/></label><button className="button-primary" disabled={memoryBusy}>{memoryBusy ? 'SAVING…' : 'SAVE THIS MEMORY'}</button></form>
    <div className="memory-list"><div className="panel-head"><b>{memoryItems.length} saved {memoryItems.length === 1 ? 'memory' : 'memories'}</b>{memoryItems.length > 0 && <button className="button-secondary" onClick={() => void eraseApprovedMemories()}>ERASE ALL</button>}</div>{memoryItems.length ? memoryItems.map(item => <article className="memory-entry" key={item.id}><div><b>{item.title}</b><p>{item.content}</p><small>Updated {new Date(item.updatedAt).toLocaleString()}</small></div><button className="button-secondary" onClick={() => void removeApprovedMemory(item.id)}>DELETE</button></article>) : <p className="empty-state">No saved memories. GWEN will not create personal memories on her own.</p>}</div>
  </section> : null;

  return <main className="desktop">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">G W E N</span><span className="brand-sub">PERSONAL AI AGENT · WEB EDITION</span></div>
      <div className="top-info"><div className="time">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}<small>{now.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}</small></div><span className="separator"/><span className="weather">WEATHER · NOT CONFIGURED</span><span className={`status-dot ${status.ownerAuthenticated ? 'green' : ''}`}/><span className="status-label">{status.ownerAuthenticated ? 'PASSWORD SESSION · CAMERA PENDING' : 'LOCKED · CAMERA AUTH NOT CONNECTED'}</span><button className="icon-button" title="Settings" onClick={() => setShowSettings(true)}>⚙</button></div>
    </header>
    <section className="layout">
      <aside className="left-col">
        <section className="panel owner-panel"><div className="owner-row"><div className="owner-avatar">CY</div><div><b>Cyrus</b><small>OWNER PROFILE</small></div></div><div className="auth-state"><span className="shield">◇</span><div><b>{status.ownerAuthenticated ? 'Recovery session active' : 'Locked'}</b><small>{status.ownerAuthenticated ? 'Password recovery · camera pending' : 'Camera face/liveness not connected'}</small></div></div>{status.ownerAuthenticated&&<button className="button-secondary owner-logout" onClick={()=>void logout()}>LOCK GWEN</button>}</section>
        <nav className="panel nav-panel"><div className="section-label">SYSTEM CHANNELS</div>{[['⌂','Home'],['▦','Applications'],['▱','Files'],['✈','Travel'],['▦','Calendar'],['⚙','Settings'],['◇','Permissions'],['◉','System'],['✧','Memory']].map(([icon,name])=><button key={name} className={`nav-item ${activeSection===name?'selected':''}`} onClick={() => name==='Settings' ? setShowSettings(true) : setActiveSection(name as Section)}><span>{icon}</span>{name}</button>)}</nav>
        <section className="panel system-panel"><div className="panel-head"><b>System status</b><small>WEB AGENT</small></div><div className="spectrum">▂ ▄ ▆ ▃ ▇ ▄ ▂ ▆ ▃ ▅ ▂ ▄ ▇</div><div className="operational"><i/> {status.dbReady ? 'LOCAL API READY' : 'CONNECTING TO LOCAL API'}</div><div className="muted-note">GEMINI {status.modelConfigured ? 'KEY PRESENT · UNTESTED' : 'KEY REQUIRED'} · WEB {status.providers.webResearch ? 'KEY PRESENT · UNTESTED' : 'KEY REQUIRED'}</div><div className="muted-note">MAP ROUTES {status.providers.maps ? 'KEY PRESENT · UNTESTED' : 'KEY REQUIRED'} · FLIGHTS {String(status.providers.flightSearch || 'NOT CONFIGURED')}</div></section>
      </aside>
      <section className={`center-col ${activeSection === 'Home' ? '' : 'section-open'}`}>
      {activeSection === 'Home' ? <>
        <div className={`center-stage ${speaking ? 'is-speaking' : ''}`}>
          <div className="stage-ring ring-one"/><div className="stage-ring ring-two"/><div className="stage-ring ring-three"/>
          <div className="holo-platform"><span/><span/><span/></div>
          <img className="gwen" src="./gwen-hologram.png" alt="GWEN holographic character" />
          <div className="center-label">{status.examMode?'GWEN · EXAM MODE':status.stopped?'GWEN · STOPPED':status.ownerAuthenticated?'GWEN · ONLINE':'GWEN · LOCKED'}</div>
          <section className="greeting-panel"><div className={`waveform ${speaking ? 'speaking' : ''}`} aria-label={speaking ? 'GWEN speech audio waveform' : 'GWEN idle waveform'}>{speechBars.map((level, index) => <i key={index} style={{ height: `${4 + Math.round(level * 31)}px` }} />)}</div><div><b>{status.ownerAuthenticated ? 'Hi Cyrus.' : 'OWNER VERIFICATION REQUIRED'}</b><p>{status.ownerAuthenticated ? "I'm online. What can I do for you today?" : 'Wake phrase will start camera verification when that module is connected.'}</p></div></section>
        </div>
        <section className="conversation panel"><div className="conversation-head"><div><b>CONVERSATION</b><small>{status.examMode?'EXAM MODE':status.stopped?'STOPPED UNTIL RESUMED':status.ownerAuthenticated?'PASSWORD RECOVERY SESSION · CAMERA PENDING':'LOCKED · SIGN IN REQUIRED'}</small></div><button className="sound-button" onClick={replayLastReply} title="Replay GWEN's last reply">🔊</button><button className="mic-button" onClick={toggleBrowserVoice} disabled={!status.ownerAuthenticated || status.stopped || status.examMode} title={voiceMode==='off'?'Enable or stop browser voice':'Stop browser voice'}>{voiceMode==='off'?'🎙':'■'}</button><div className="mic-hint">{voiceMode==='wake'?'LISTENING FOR “HEY GWEN”':voiceMode==='active'?'VOICE SESSION · SAY “SEE YOU, GWEN”':'VOICE OFF · ENABLE CONSENT IN SETTINGS'}</div></div><div className="messages">{messages.map((m,i)=>{const providerSourceUrls=new Set((m.sources||[]).map(source=>source.url));return <div key={i} className={`message ${m.role}`}><b>{m.role === 'user' ? 'YOU' : 'GWEN'}</b><div className="message-body"><span>{m.role === 'gwen' ? renderSafeLinks(m.text,providerSourceUrls) : m.text}</span>{Boolean(m.sources?.length)&&<div className="research-sources"><small>SOURCES RETURNED BY TAVILY · NOT INDEPENDENT FACT VERIFICATION</small><ul>{m.sources!.map(source=><li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a><span>{source.evidence}{source.publishedDate?` · ${source.publishedDate}`:''}</span></li>)}</ul></div>}</div></div>})}{busy&&<div className="message gwen"><b>GWEN</b><div className="message-body"><span className="typing" aria-live="polite">{progress || 'Thinking…'}</span></div></div>}<div ref={bottomRef}/></div><form onSubmit={e=>{e.preventDefault();void send();}} className="chat-input"><input value={draft} onChange={e=>setDraft(e.target.value)} disabled={!status.ownerAuthenticated || busy || status.stopped || status.examMode} placeholder={status.ownerAuthenticated ? (status.examMode?'Disabled in EXAM MODE':status.stopped?'Choose Resume to continue':'Ask GWEN anything…') : 'Sign in to start a conversation'} /><button disabled={!status.ownerAuthenticated || busy || status.stopped || status.examMode || !draft.trim()}>SEND</button></form></section>
      </> : sectionView}
      </section>
      <aside className="right-col">
        <section className="panel card"><div className="panel-head"><b>▦ &nbsp;Upcoming events</b><small>NOT CONNECTED</small></div><p className="muted-note">Connect a calendar integration to display upcoming events.</p></section>
        <section className="panel card"><div className="panel-head"><b>ϟ &nbsp;Quick actions</b><small>{status.ownerAuthenticated ? 'WEB' : 'LOCKED'}</small></div><div className="quick-grid">{[['◉','Chrome'],['▶','YouTube'],['▦','Calculator'],['▰','Files']].map(([icon,label])=>label==='YouTube'&&status.ownerAuthenticated&&!status.stopped&&!status.examMode?<a key={label} className="quick-action" href="https://www.youtube.com/" target="_blank" rel="noopener noreferrer" title="Open YouTube in a new tab"><span>{icon}</span><small>Open<br/>{label}</small></a>:<button key={label} disabled className="quick-action" title={label==='YouTube'?'Sign in and resume GWEN to open this link':'Requires the Windows local companion'}><span>{icon}</span><small>Open<br/>{label}</small></button>)}</div><p className="muted-note">YouTube opens as a website. Chrome, Calculator and local Files need the Windows companion.</p></section>
        <section className="panel card activity"><div className="panel-head"><b>◷ &nbsp;Recent activity</b><small>THIS SESSION</small></div>{activity.length ? <ul className="activity-list">{activity.slice(0, 5).map(item => <li key={item.id}><span className="activity-icon">{item.type === 'tool' ? '↗' : item.type === 'memory' ? '✧' : item.type === 'approval' ? '◇' : '•'}</span><span>{item.label}</span><time>{new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></li>)}</ul> : <p className="muted-note">No actions recorded in this login session. Activity labels are kept without request text or memory contents.</p>}</section>
        <section className="panel privacy-card"><b>PRIVACY & PERMISSIONS</b><p>Camera authentication is not connected. Browser speech can be enabled after consent and may send microphone audio to its speech service while this page is open. A wake phrase never authenticates you. Read-only research and route searches are available when configured; booking and Windows tools are not connected.</p></section>
      </aside>
    </section>
    <footer className="footer"><div className="footer-left"><button className="power" onClick={()=>void (status.stopped?resumeGwen():stopGwen())} disabled={status.examMode} title={status.examMode?'Disabled in EXAM MODE':status.stopped?'Resume GWEN':'STOP all GWEN tasks'}>{status.stopped?'▶':'⏻'}</button><div><b>GWEN</b><span>{status.examMode?'Exam Mode · all tasks off':status.stopped?'Stopped · restart required':'Web session · no background listening'}</span><small>Wake phrase: “Hey Gwen” · enable mic while page is open</small></div></div><div className="footer-center"><i className={`status-dot ${voiceMode!=='off'&&!status.stopped?'green':''}`}/> {status.examMode?'EXAM MODE':status.stopped?'STOPPED':voiceMode==='wake'?'LISTENING FOR HEY GWEN':voiceMode==='active'?'VOICE SESSION':status.ownerAuthenticated?'ONLINE':'LOCKED'} <span className="waveform footer-waveform" aria-hidden="true">{speechBars.slice(2, 10).map((level, index) => <i key={index} style={{ height: `${4 + Math.round(level * 27)}px` }} />)}</span><button className="mic-orb" onClick={toggleBrowserVoice} disabled={!status.ownerAuthenticated || status.stopped || status.examMode} title={speaking||speechRequestRef.current?'Interrupt Gwen and resume listening':voiceMode==='off'?'Enable browser speech recognition':'Stop browser speech recognition'}>{speaking?'■':voiceMode==='off'?'🎙':'■'}</button><span className="mic-hint">{speaking?'TAP TO INTERRUPT':voiceMode==='wake'?'SAY “HEY GWEN”':voiceMode==='active'?'SAY “SEE YOU, GWEN”':voiceConsent?'VOICE OFF':'VOICE CONSENT NEEDED'}</span><button className="button-secondary mode-button" onClick={()=>void toggleExamMode()} disabled={!status.ownerAuthenticated}>{status.examMode?'EXIT EXAM MODE':'EXAM MODE'}</button></div><div className="footer-right"><b>GWEN WEB · DEVELOPMENT BUILD</b><small>{status.authProvider}</small></div></footer>
    {showSettings&&<div className="modal-backdrop"><section className="modal panel"><button className="modal-close" onClick={()=>setShowSettings(false)}>×</button><div className="section-label">GWEN WEB CONFIGURATION</div><h2>AI and integrations</h2><p className="modal-copy">Gemini 3.8 Flash is the default model. Its key is read only by the local server from <code>GEMINI_API_KEY</code>; this page never accepts or stores secrets. Add credentials in the server environment, then restart GWEN.</p><label>API base URL<input value={settings.endpoint} onChange={e=>{setSettings(s=>({...s,endpoint:e.target.value}));setLlmCheck({busy:false,state:'untested',message:'Endpoint changed. Run the connection check again.'});}} placeholder="https://generativelanguage.googleapis.com/v1beta/openai" /></label><label>Model name<input value={settings.model} onChange={e=>{setSettings(s=>({...s,model:e.target.value}));setLlmCheck({busy:false,state:'untested',message:'Model changed. Run the connection check again.'});}} placeholder="gemini-3.8-flash" /></label><div className="integration-list"><div><b>Gemini AI</b><span>{settings.hasApiKey?'KEY PRESENT':'GEMINI_API_KEY REQUIRED'}</span></div><div><b>Gemini natural voice</b><span>{settings.hasGeminiTtsKey?'TTS KEY PRESENT · NOT TESTED':'GEMINI_API_KEY REQUIRED'}</span></div><div><b>Tavily web research</b><span>{status.providers.webResearch?'KEY PRESENT · NOT TESTED':'TAVILY_API_KEY REQUIRED'}</span></div><div><b>Google Maps routes</b><span>{String(status.providers.routePlanning||'GOOGLE_MAPS_API_KEY REQUIRED')}</span></div><div><b>Amadeus flights</b><span>{String(status.providers.flightSearch||'NOT CONFIGURED')}</span></div><div><b>Ticketmaster events</b><span>{String(status.providers.eventSearch||'NOT CONFIGURED')}</span></div><div><b>Email, calendar, live bookings</b><span>OAUTH AND PROVIDER ACCESS NOT CONNECTED</span></div></div><section className={`provider-connection ${llmCheck.state === 'connected' ? 'connected' : llmCheck.state === 'untested' ? '' : 'issue'}`}><div><b>{llmCheck.busy ? 'CHECKING MODEL ACCESS' : llmCheck.state === 'connected' ? 'CONNECTION VERIFIED' : llmCheck.state === 'untested' ? 'CONNECTION NOT TESTED' : `CONNECTION · ${llmCheck.state.toUpperCase()}`}</b><p>{llmCheck.message}</p><small>This sends the server-held API key to the exact endpoint above and checks model metadata. It sends no prompt, file, conversation, or memory text. Test only endpoints you trust.</small></div><button className="button-secondary" onClick={()=>void checkLlmConnection()} disabled={llmCheck.busy||status.stopped||status.examMode}>{llmCheck.busy?'CHECKING…':'TEST MODEL ACCESS'}</button></section><div className="website-config"><div className="section-label">WEBSITE ALLOWLIST</div><p className="modal-copy">Saved HTTPS links open in a new browser tab. Launching Windows apps and accessing local files need the Windows companion.</p><div className="website-add-row"><input value={websiteName} onChange={e=>setWebsiteName(e.target.value)} placeholder="Site name"/><input value={websiteUrl} onChange={e=>setWebsiteUrl(e.target.value)} placeholder="https://example.com"/><button className="button-secondary" onClick={addWebsite}>ADD</button></div>{settings.customWebsites.map((site,i)=><div className="website-entry" key={`${site.name}-${i}`}><span>{site.name}</span><small>{site.url}</small><a className="button-secondary" href={site.url} target="_blank" rel="noopener noreferrer">OPEN</a><button className="button-secondary" onClick={()=>setSettings(s=>({...s,customWebsites:s.customWebsites.filter((_,j)=>j!==i)}))}>REMOVE</button></div>)}<small className="built-in-sites">Built in: LeetCode · LinkedIn · Codolio · YouTube · GitHub · Outlook · Gmail</small></div><label className="consent-row"><input type="checkbox" checked={voiceConsent} onChange={e=>{setVoiceConsent(e.target.checked);if(!e.target.checked)stopBrowserVoice();}}/><span>Enable browser voice recognition after I sign in. Microphone audio may be processed by the browser speech service; listening runs only while this page is open. “Hey Gwen” wakes the conversation but does not authenticate me.</span></label><label className="consent-row"><input type="checkbox" checked={settings.voiceDataAccepted} disabled={!settings.hasGeminiTtsKey||!settings.dataSharingAccepted} onChange={e=>setSettings(s=>({...s,voiceDataAccepted:e.target.checked}))}/><span>Allow GWEN to send her replies to Google Gemini for a natural spoken voice (Gemini 3.8 Flash TTS, Kore voice). This is a separate AI audio request, with a six-replies-per-minute limit. If disabled or unavailable, GWEN uses a voice installed in this browser when possible. {!settings.hasGeminiTtsKey?'GEMINI_API_KEY is required.':!settings.dataSharingAccepted?'Accept the general provider-data notice first.':''}</span></label><label className="consent-row"><input type="checkbox" checked={settings.dataSharingAccepted} onChange={e=>setSettings(s=>({...s,dataSharingAccepted:e.target.checked,voiceDataAccepted:e.target.checked?s.voiceDataAccepted:false}))}/><span>I understand my request text, relevant saved memories and web search results can be sent to the configured LLM provider. Selected file text is sent only after a separate confirmation showing that file and the destination provider.</span></label><div className="provider-status">{settings.hasApiKey?'LLM key is present in the local server environment':'No LLM API key configured in the local server'} · {status.authProvider}</div><p className="modal-copy">This session’s conversation is kept in RAM only. Separately, you can add and erase user-approved encrypted memory from the Memory page.</p><div className="modal-actions"><button className="button-secondary" onClick={()=>void eraseConversationContext()}>ERASE SESSION CONTEXT</button><button className="button-secondary" onClick={()=>setShowSettings(false)}>CANCEL</button><button className="button-primary" onClick={()=>void saveSettings()}>SAVE SETTINGS</button></div></section></div>}
    {serviceReady&&!status.ownerAuthenticated&&<div className="modal-backdrop"><section className="modal panel auth-modal"><div className="section-label">OWNER ACCESS · LOCAL WEB SESSION</div><h2>{status.authConfigured?'Sign in as Cyrus':'Create Cyrus’s recovery password'}</h2><p className="modal-copy">This password is a recovery route for the web build. Camera face recognition, mouth-motion liveness and Windows Hello backup are not connected here, so GWEN does not claim biometric verification.</p>{!status.dbReady&&<p className="auth-error">The local GWEN service is unavailable. Start it with <code>npm run dev</code> from the project folder.</p>}<form onSubmit={e=>void authenticate(e)}><label>Recovery password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete={status.authConfigured?'current-password':'new-password'} minLength={status.authConfigured?1:12} required autoFocus/></label>{!status.authConfigured&&<label>Confirm password<input type="password" value={passwordConfirm} onChange={e=>setPasswordConfirm(e.target.value)} autoComplete="new-password" minLength={12} required/></label>}{authError&&<p className="auth-error">{authError}</p>}<div className="modal-actions"><button className="button-primary" disabled={authBusy||!status.dbReady}>{authBusy?'PLEASE WAIT':status.authConfigured?'SIGN IN':'SET PASSWORD & CONTINUE'}</button></div></form><p className="modal-copy">The password verifier is stored locally as a salted scrypt hash. It is never sent to the LLM or written to the audit log.</p></section></div>}
    {fileReview&&<div className="modal-backdrop"><section className="modal panel file-share-modal"><div className="section-label">ONE-TIME FILE SHARING APPROVAL</div><h2>Review before sending</h2><dl><dt>File</dt><dd>{fileReview.name}</dd><dt>Extracted text</dt><dd>{(fileReview.byteLength / 1024).toFixed(1)} KB</dd><dt>Your question</dt><dd>{fileReview.prompt}</dd><dt>AI provider</dt><dd>{fileReview.provider}</dd><dt>Destination</dt><dd>{fileReview.endpoint}</dd><dt>Model</dt><dd>{fileReview.model}</dd></dl><p className="modal-copy">If you confirm, GWEN sends this file’s extracted text and your question to the provider above once. The file text is not saved in GWEN’s conversation history or personal memory. The provider may process or retain it under its own service policy. No other GWEN tools run for this request. Cancel sends nothing.</p><div className="modal-actions"><button className="button-secondary" onClick={()=>void cancelFileAnalysisReview()}>CANCEL · SEND NOTHING</button><button className="button-primary" onClick={()=>void confirmFileAnalysis()} disabled={busy}>SEND THIS FILE ONCE</button></div></section></div>}
    {approval&&<div className="modal-backdrop"><section className="modal panel approval-modal"><div className="section-label">ACTION APPROVAL · LEVEL {approval.risk}</div><h2>GWEN requests approval</h2><p>{approval.summary}</p><pre>{JSON.stringify(approval.args,null,2)}</pre><p className="modal-copy">Approval applies only to these exact details. If any detail changes, GWEN must ask again. No booking tool is currently enabled.</p><div className="modal-actions"><button className="button-secondary" onClick={()=>answerApproval(false)}>CANCEL</button><button className="button-primary" onClick={()=>answerApproval(true)}>APPROVE THIS ACTION</button></div></section></div>}
  </main>;
}
