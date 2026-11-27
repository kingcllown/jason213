import type { AppSettings, SavedDiscovery, ScanRoute } from '../types/mineral.ts';

const DISCOVERIES_KEY = 'rockhunter_discoveries_v1';
const ROUTES_KEY = 'rockhunter_routes_v1';
const SETTINGS_KEY = 'rockhunter_settings_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  alarmEnabled: true,
  alarmVolume: 0.8,
  scanIntervalMs: 2200,
  routeTrackingEnabled: false,
  batterySaverMode: false,
  preferredCurrency: 'USD',
  highContrastSunlight: false,
};

export function loadLocalDiscoveries(): SavedDiscovery[] {
  try {
    const raw = localStorage.getItem(DISCOVERIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalDiscovery(item: SavedDiscovery): {
  list: SavedDiscovery[];
  duplicate: boolean;
} {
  const current = loadLocalDiscoveries();
  const exists = current.some(
    (d) =>
      d.candidateSignature === item.candidateSignature ||
      (d.mineralName === item.mineralName &&
        Math.abs(new Date(d.discoveredAt).getTime() - new Date(item.discoveredAt).getTime()) < 20_000)
  );
  if (exists) {
    return { list: current, duplicate: true };
  }
  const next = [item, ...current].slice(0, 150);
  try {
    localStorage.setItem(DISCOVERIES_KEY, JSON.stringify(next));
  } catch {
    // Strip oldest thumbnails if storage quota approached
    const compact = next.map((d, idx) => (idx > 20 ? { ...d, thumbnailDataUrl: null } : d));
    localStorage.setItem(DISCOVERIES_KEY, JSON.stringify(compact));
  }
  return { list: next, duplicate: false };
}

export function deleteLocalDiscovery(id: string | number): SavedDiscovery[] {
  const next = loadLocalDiscoveries().filter((d) => String(d.id) !== String(id));
  localStorage.setItem(DISCOVERIES_KEY, JSON.stringify(next));
  return next;
}

export function loadLocalRoutes(): ScanRoute[] {
  try {
    const raw = localStorage.getItem(ROUTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalRoute(route: ScanRoute): ScanRoute[] {
  const current = loadLocalRoutes();
  const next = [route, ...current].slice(0, 50);
  localStorage.setItem(ROUTES_KEY, JSON.stringify(next));
  return next;
}

export function deleteLocalRoute(id: string | number): ScanRoute[] {
  const next = loadLocalRoutes().filter((r) => String(r.id) !== String(id));
  localStorage.setItem(ROUTES_KEY, JSON.stringify(next));
  return next;
}

export function loadLocalSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveLocalSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}
