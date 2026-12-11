import React, { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type { AppPage, AppSettings, HardwareInfo, DownloadTask, InstalledModel, Conversation, ActivityEvent, CatalogModel } from '../types';
import { loadSettings, saveSettings, getAllModels, getAllDownloads, getAllConversations, getActivities, addActivity } from '../storage/db';
import { defaultSettings } from '../storage/db';
import { getHardwareInfo, getLightHardwareInfo } from '../hardware/HardwareManager';
import { downloadManager } from '../downloads/DownloadManager';
import { modelManager } from '../models/ModelManager';
import { chatManager } from '../chat/ChatManager';
import { engineManager } from '../engines/core/EngineManager';
import { uid, now } from '../utils/id';

interface AppState {
  page: AppPage;
  setPage: (p: AppPage) => void;
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  hardware: HardwareInfo | null;
  refreshHardware: () => Promise<void>;
  models: InstalledModel[];
  refreshModels: () => Promise<void>;
  downloads: DownloadTask[];
  refreshDownloads: () => Promise<void>;
  conversations: Conversation[];
  refreshConversations: () => Promise<void>;
  activities: ActivityEvent[];
  log: (type: ActivityEvent['type'], message: string, detail?: string, source?: string) => Promise<void>;
  activeConversationId: string | null;
  setActiveConversationId: (id: string | null) => void;
  selectedCatalogModel: CatalogModel | null;
  setSelectedCatalogModel: (m: CatalogModel | null) => void;
  busy: string | null;
  setBusy: (s: string | null) => void;
  engineTick: number;
  pendingLoadModelId: string | null;
  setPendingLoadModelId: (id: string | null) => void;
}

const Ctx = createContext<AppState | null>(null);

/* Roteamento por hash: cada aba tem sua própria URL (funciona em GitHub Pages sem rewrite de servidor). */
export const ROUTES: Record<AppPage, string> = {
  chat: '#/chat',
  'model-server': '#/model-server',
  library: '#/library',
  'lm-link': '#/lm-link',
  'model-search': '#/model-search',
  cli: '#/CLI',
};

export function pageFromHash(hash: string): AppPage {
  const h = hash.replace(/^#\/?/, '').toLowerCase();
  const found = (Object.keys(ROUTES) as AppPage[]).find(p => p.toLowerCase() === h);
  return found || 'chat';
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [page, setPageState] = useState<AppPage>(() => (typeof window !== 'undefined' ? pageFromHash(window.location.hash) : 'chat'));
  const setPage = useCallback((p: AppPage) => {
    setPageState(p);
    const target = ROUTES[p];
    if (typeof window !== 'undefined' && window.location.hash !== target) window.location.hash = target;
  }, []);
  const [pendingLoadModelId, setPendingLoadModelId] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [hardware, setHardware] = useState<HardwareInfo | null>(null);
  const [models, setModels] = useState<InstalledModel[]>([]);
  const [downloads, setDownloads] = useState<DownloadTask[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activities, setActivities] = useState<ActivityEvent[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [selectedCatalogModel, setSelectedCatalogModel] = useState<CatalogModel | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [engineTick, setEngineTick] = useState(0);

  const refreshModels = useCallback(async () => { setModels(await getAllModels()); }, []);
  const refreshDownloads = useCallback(async () => { setDownloads(downloadManager.getAll()); }, []);
  const refreshConversations = useCallback(async () => { setConversations(await getAllConversations()); }, []);
  const hardwareRef = useRef<HardwareInfo | null>(null);
  const refreshHardware = useCallback(async () => {
    const next = await getHardwareInfo();
    hardwareRef.current = next;
    setHardware(next);
  }, []);
  const refreshHardwareLight = useCallback(async () => {
    const next = await getLightHardwareInfo(hardwareRef.current);
    hardwareRef.current = next;
    setHardware(next);
  }, []);
  const refreshActivities = useCallback(async () => { setActivities(await getActivities(80)); }, []);

  const log = useCallback(async (type: ActivityEvent['type'], message: string, detail?: string, source?: string) => {
    const evt: ActivityEvent = { id: uid('act'), type, message, detail, createdAt: now(), source };
    await addActivity(evt);
    setActivities(prev => [evt, ...prev].slice(0, 80));
  }, []);

  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      setSettings(s);
      await downloadManager.init();
      downloadManager.setMaxConcurrent(s.maxConcurrentDownloads);
      await refreshModels();
      await refreshDownloads();
      await chatManager.cleanupEmptyConversations();
      await refreshConversations();
      await refreshActivities();
      await refreshHardware();
      void log('info', 'Vessie AI Studio inicializado.', undefined, 'app');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Sincroniza com voltar/avançar do navegador e normaliza a URL inicial */
  useEffect(() => {
    if (!window.location.hash) window.history.replaceState(null, '', ROUTES.chat);
    const onHash = () => setPageState(pageFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /* Métricas (storage/heap/GPU) sempre atuais: re-detecta periodicamente com a aba visível */
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === 'visible') void refreshHardwareLight(); }, 8000);
    return () => clearInterval(id);
  }, [refreshHardwareLight]);

  useEffect(() => { const unsub = downloadManager.subscribe(() => { void refreshDownloads(); void refreshModels(); }); return () => { unsub(); }; }, [refreshDownloads, refreshModels]);
  useEffect(() => { const unsub = modelManager.subscribe(() => { void refreshModels(); }); return () => { unsub(); }; }, [refreshModels]);
  useEffect(() => { const unsub = chatManager.subscribe(() => { void refreshConversations(); }); return () => { unsub(); }; }, [refreshConversations]);
  useEffect(() => engineManager.subscribe(() => setEngineTick(t => t + 1)), []);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    setSettings(prev => {
      const next = { ...prev, ...patch, telemetryEnabled: false as const };
      void saveSettings(next);
      downloadManager.setMaxConcurrent(next.maxConcurrentDownloads);
      return next;
    });
  }, []);

  const value = useMemo<AppState>(() => ({
    page, setPage, settings, updateSettings,
    hardware, refreshHardware,
    models, refreshModels,
    downloads, refreshDownloads,
    conversations, refreshConversations,
    activities, log,
    activeConversationId, setActiveConversationId,
    selectedCatalogModel, setSelectedCatalogModel,
    busy, setBusy, engineTick,
    pendingLoadModelId, setPendingLoadModelId,
  }), [page, settings, updateSettings, hardware, refreshHardware, models, refreshModels, downloads, refreshDownloads, conversations, refreshConversations, activities, log, activeConversationId, selectedCatalogModel, busy, engineTick, pendingLoadModelId]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}

