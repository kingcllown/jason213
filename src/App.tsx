import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Database,
  Gem,
  Map as MapIcon,
  Settings as SettingsIcon,
} from 'lucide-react';
import type {
  AppSettings,
  CompleteMineralReport,
  NavSection,
  RoutePoint,
  SavedDiscovery,
  ScanRoute,
  SensorSnapshot,
} from './types/mineral.ts';
import { AuthProvider, useAuth } from './contexts/AuthContext.tsx';
import { useOnlineStatus } from './hooks/useOnlineStatus.ts';
import { sensorManager } from './lib/sensors.ts';
import {
  DEFAULT_SETTINGS,
  deleteLocalDiscovery,
  deleteLocalRoute,
  loadLocalDiscoveries,
  loadLocalRoutes,
  loadLocalSettings,
  saveLocalDiscovery,
  saveLocalRoute,
  saveLocalSettings,
} from './lib/localStorageStore.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LiveScannerView } from './components/LiveScannerView.tsx';
import { DiscoveriesView } from './components/DiscoveriesView.tsx';
import { MineralDatabaseView } from './components/MineralDatabaseView.tsx';
import { DiscoveryMapView } from './components/DiscoveryMapView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { MineralReportSheet } from './components/MineralReportSheet.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallBanner.tsx';

function haversineMeters(a: RoutePoint, b: RoutePoint): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

const RockHunterShell: React.FC = () => {
  const { user, getIdToken } = useAuth();
  const isOnline = useOnlineStatus();

  const [activeNav, setActiveNav] = useState<NavSection>('scanner');
  const [settings, setSettings] = useState<AppSettings>(() => loadLocalSettings());
  const [sensors, setSensors] = useState<SensorSnapshot>(() => sensorManager.getSnapshot());
  const [discoveries, setDiscoveries] = useState<SavedDiscovery[]>(() => loadLocalDiscoveries());
  const [routes, setRoutes] = useState<ScanRoute[]>(() => loadLocalRoutes());
  const [activeRoutePoints, setActiveRoutePoints] = useState<RoutePoint[]>([]);
  const [activeReport, setActiveReport] = useState<CompleteMineralReport | null>(null);
  const [aiHealth, setAiHealth] = useState<{
    geminiReady: boolean;
    groqReady: boolean;
    dualAiReady: boolean;
  } | null>(null);

  const activeRouteRef = useRef<RoutePoint[]>([]);
  activeRouteRef.current = activeRoutePoints;

  useEffect(() => {
    const unsub = sensorManager.subscribe(setSensors);
    return () => unsub();
  }, []);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        if (d?.aiPipeline) setAiHealth(d.aiPipeline);
      })
      .catch(() => undefined);
  }, []);

  // Load PostgreSQL records when authenticated
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const token = await getIdToken();
        if (!token || cancelled) return;
        const headers = { Authorization: `Bearer ${token}` };

        const [discRes, routeRes, setRes] = await Promise.all([
          fetch('/api/discoveries', { headers }),
          fetch('/api/routes', { headers }),
          fetch('/api/settings', { headers }),
        ]);
        if (discRes.ok) {
          const data = (await discRes.json()) as { discoveries?: SavedDiscovery[] };
          if (!cancelled && Array.isArray(data.discoveries)) {
            setDiscoveries(data.discoveries);
          }
        }
        if (routeRes.ok) {
          const data = (await routeRes.json()) as { routes?: ScanRoute[] };
          if (!cancelled && Array.isArray(data.routes)) {
            setRoutes(data.routes);
          }
        }
        if (setRes.ok) {
          const data = (await setRes.json()) as { settings?: Partial<AppSettings> | null };
          if (!cancelled && data.settings) {
            const merged = { ...DEFAULT_SETTINGS, ...data.settings };
            setSettings(merged);
            saveLocalSettings(merged);
          }
        }
      } catch (err) {
        console.error('Failed to sync cloud state:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, getIdToken]);

  const handleUpdateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        saveLocalSettings(next);
        if (user) {
          getIdToken().then((token) => {
            if (!token) return;
            fetch('/api/settings', {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify(next),
            }).catch(() => undefined);
          });
        }
        return next;
      });
    },
    [user, getIdToken]
  );

  const handleSaveDiscovery = useCallback(
    async (report: CompleteMineralReport) => {
      const entry: SavedDiscovery = {
        id: `local-${Date.now()}`,
        candidateSignature: report.candidateSignature,
        mineralName: report.mineralName,
        scientificName: report.scientificName,
        mineralFamily: report.mineralFamily,
        decision: report.decision,
        rarityLevel: report.criteria.criterionA_rarity.rarityClassification,
        rarityScore: report.criteria.criterionA_rarity.score,
        marketValueUsd: report.criteria.criterionB_marketValue.estimatedPriceUsd,
        priceCurrency: report.criteria.criterionB_marketValue.currency,
        priceProvisional: report.criteria.criterionB_marketValue.isProvisional,
        marketSource: report.criteria.criterionB_marketValue.marketSource,
        marketDataDate: report.criteria.criterionB_marketValue.marketDataDate,
        findabilityScore: report.criteria.criterionC_findability.score,
        confidence: report.confidence,
        latitude: report.discoveryCoordinates.latitude,
        longitude: report.discoveryCoordinates.longitude,
        altitudeMeters: report.discoveryCoordinates.altitudeMeters,
        magneticReadingUt: report.properties.magneticMeasuredUt,
        thumbnailDataUrl: report.thumbnailDataUrl,
        report,
        discoveredAt: report.discoveryCoordinates.capturedAt || new Date().toISOString(),
      };

      const { list, duplicate } = saveLocalDiscovery(entry);
      if (duplicate) return;
      setDiscoveries(list);

      if (user) {
        try {
          const token = await getIdToken();
          if (!token) return;
          const res = await fetch('/api/discoveries', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(entry),
          });
          if (res.ok) {
            const data = (await res.json()) as { record?: { id: number } };
            if (data.record?.id) {
              setDiscoveries((prev) =>
                prev.map((d) =>
                  d.candidateSignature === entry.candidateSignature
                    ? { ...d, id: data.record!.id, syncedToCloud: true }
                    : d
                )
              );
            }
          }
        } catch {
          // Keeps local copy if network drops
        }
      }
    },
    [user, getIdToken]
  );

  const handleDeleteDiscovery = useCallback(
    async (id: string | number) => {
      setDiscoveries((prev) => {
        const next = prev.filter((d) => String(d.id) !== String(id));
        deleteLocalDiscovery(id);
        return next;
      });
      if (user && typeof id === 'number') {
        const token = await getIdToken();
        if (token) {
          fetch(`/api/discoveries/${id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => undefined);
        }
      }
    },
    [user, getIdToken]
  );

  const handleAppendRoutePoint = useCallback((pt: RoutePoint) => {
    setActiveRoutePoints((prev) => {
      const last = prev[prev.length - 1];
      if (last && haversineMeters(last, pt) < 6) {
        return prev;
      }
      return [...prev.slice(-999), pt];
    });
  }, []);

  // Persist route when switching away from scanner if >= 2 points were recorded
  useEffect(() => {
    if (activeNav !== 'scanner' && activeRouteRef.current.length >= 2) {
      const pts = activeRouteRef.current;
      let dist = 0;
      for (let i = 1; i < pts.length; i++) {
        dist += haversineMeters(pts[i - 1], pts[i]);
      }
      const routeObj: ScanRoute = {
        id: `route-${Date.now()}`,
        title: `Field Survey ${new Date(pts[0].ts).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })}`,
        startedAt: new Date(pts[0].ts).toISOString(),
        endedAt: new Date(pts[pts.length - 1].ts).toISOString(),
        points: pts,
        distanceMeters: dist,
      };
      setRoutes(saveLocalRoute(routeObj));
      setActiveRoutePoints([]);
      if (user) {
        getIdToken().then((token) => {
          if (!token) return;
          fetch('/api/routes', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(routeObj),
          }).catch(() => undefined);
        });
      }
    }
  }, [activeNav, user, getIdToken]);

  const handleDeleteRoute = useCallback(
    async (id: string | number) => {
      setRoutes(deleteLocalRoute(id));
      if (user && typeof id === 'number') {
        const token = await getIdToken();
        if (token) {
          fetch(`/api/routes/${id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => undefined);
        }
      }
    },
    [user, getIdToken]
  );

  const navItems: Array<{
    id: NavSection;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'scanner', label: 'LIVE SCANNER', shortLabel: 'Scanner', icon: Camera },
    { id: 'discoveries', label: 'DISCOVERIES', shortLabel: 'Discoveries', icon: Gem },
    { id: 'database', label: 'MINERAL DATABASE', shortLabel: 'Database', icon: Database },
    { id: 'map', label: 'DISCOVERY MAP', shortLabel: 'Map', icon: MapIcon },
    { id: 'settings', label: 'SETTINGS', shortLabel: 'Settings', icon: SettingsIcon },
  ];

  const isAlreadySaved = Boolean(
    activeReport &&
      discoveries.some((d) => d.candidateSignature === activeReport.candidateSignature)
  );

  return (
    <div className="min-h-screen bg-[#07090B] text-zinc-100 flex flex-col">
      {/* Compact Desktop & Mobile Top Navigation Header (3-zone contract on desktop) */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-[#07090B]/90 backdrop-blur-md border-b border-white/10 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => setActiveNav('scanner')}
          className="text-base sm:text-lg font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          ROCK HUNTER AI
        </button>

        <nav
          aria-label="Primary navigation"
          className="hidden lg:flex items-center gap-6 text-xs font-semibold tracking-wide text-zinc-400"
        >
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveNav(item.id)}
              className={`py-1.5 border-b-2 transition whitespace-nowrap shrink-0 ${
                activeNav === item.id
                  ? 'border-emerald-500 text-white'
                  : 'border-transparent hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <PWAInstallButton compact />
          {activeNav !== 'scanner' && (
            <button
              type="button"
              onClick={() => setActiveNav('scanner')}
              className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 transition whitespace-nowrap shrink-0"
            >
              Live Scanner
            </button>
          )}
        </div>
      </header>

      {/* Main Active Section */}
      <main className="flex-1 flex flex-col">
        {activeNav === 'scanner' && (
          <LiveScannerView
            settings={settings}
            sensors={sensors}
            isOnline={isOnline}
            onDiscoverySaved={handleSaveDiscovery}
            onOpenReport={setActiveReport}
            onAppendRoutePoint={handleAppendRoutePoint}
            onToggleAlarm={() =>
              handleUpdateSettings({ alarmEnabled: !settings.alarmEnabled })
            }
          />
        )}
        {activeNav === 'discoveries' && (
          <DiscoveriesView
            discoveries={discoveries}
            currency={settings.preferredCurrency}
            onDelete={handleDeleteDiscovery}
            onOpenReport={setActiveReport}
          />
        )}
        {activeNav === 'database' && (
          <MineralDatabaseView currency={settings.preferredCurrency} />
        )}
        {activeNav === 'map' && (
          <DiscoveryMapView
            discoveries={discoveries}
            routes={routes}
            activeRoutePoints={activeRoutePoints}
            sensors={sensors}
            currency={settings.preferredCurrency}
            onDeleteDiscoveryLocation={handleDeleteDiscovery}
            onDeleteRoute={handleDeleteRoute}
          />
        )}
        {activeNav === 'settings' && (
          <SettingsView
            settings={settings}
            sensors={sensors}
            aiHealth={aiHealth}
            onUpdateSettings={handleUpdateSettings}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (Thumb Zone, <= 15% sticky height cap) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#0A0D12]/95 backdrop-blur-md border-t border-white/10 grid grid-cols-5 h-16 pb-safe"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveNav(item.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition ${
                active ? 'text-emerald-400' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium tracking-tight whitespace-nowrap">
                {item.shortLabel}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Mineral Report Modal */}
      {activeReport && (
        <MineralReportSheet
          report={activeReport}
          currency={settings.preferredCurrency}
          alreadySaved={isAlreadySaved}
          onSave={() => handleSaveDiscovery(activeReport)}
          onClose={() => setActiveReport(null)}
        />
      )}

      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <RockHunterShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
