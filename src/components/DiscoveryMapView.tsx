import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Compass, MapPin, Route as RouteIcon, Trash2 } from 'lucide-react';
import type { SavedDiscovery, ScanRoute, SensorSnapshot } from '../types/mineral.ts';
import { sensorManager } from '../lib/sensors.ts';
import { formatMoney } from './MineralReportSheet.tsx';

interface Props {
  discoveries: SavedDiscovery[];
  routes: ScanRoute[];
  activeRoutePoints: Array<{ lat: number; lng: number }>;
  sensors: SensorSnapshot;
  currency: 'USD' | 'EUR' | 'TRY' | 'GBP';
  onDeleteDiscoveryLocation: (id: string | number) => void;
  onDeleteRoute: (id: string | number) => void;
}

export const DiscoveryMapView: React.FC<Props> = ({
  discoveries,
  routes,
  activeRoutePoints,
  sensors,
  currency,
  onDeleteDiscoveryLocation,
  onDeleteRoute,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [filterMode, setFilterMode] = useState<'all' | 'take' | 'routes'>('all');
  const [gpsLoading, setGpsLoading] = useState(false);

  const geotaggedDiscoveries = useMemo(
    () =>
      discoveries.filter((d) => {
        if (d.latitude === null || d.longitude === null) return false;
        if (filterMode === 'take') return d.decision === 'TAKE';
        return true;
      }),
    [discoveries, filterMode]
  );

  const handleEnableGps = async () => {
    setGpsLoading(true);
    await sensorManager.requestGps();
    setGpsLoading(false);
  };

  // Initialize Leaflet OpenStreetMap instance
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialLat = sensors.gps.latitude ?? 39.5;
    const initialLng = sensors.gps.longitude ?? -105.5;
    const initialZoom = sensors.gps.latitude !== null ? 14 : 3;

    const map = L.map(mapContainerRef.current, {
      center: [initialLat, initialLng],
      zoom: initialZoom,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Sync user GPS marker, discovery markers, and route polylines
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    if (sensors.gps.latitude !== null && sensors.gps.longitude !== null) {
      const userMarker = L.circleMarker([sensors.gps.latitude, sensors.gps.longitude], {
        radius: 8,
        color: '#34D399',
        fillColor: '#10B981',
        fillOpacity: 0.9,
        weight: 2,
      }).bindPopup('Your Current Field Location (Private)');
      userMarker.addTo(group);

      if (sensors.gps.accuracyMeters) {
        L.circle([sensors.gps.latitude, sensors.gps.longitude], {
          radius: Math.min(250, sensors.gps.accuracyMeters),
          color: '#10B981',
          fillColor: '#10B981',
          fillOpacity: 0.1,
          weight: 1,
        }).addTo(group);
      }
    }

    if (filterMode !== 'routes') {
      geotaggedDiscoveries.forEach((d) => {
        if (d.latitude === null || d.longitude === null) return;
        const color =
          d.decision === 'TAKE'
            ? '#10B981'
            : d.decision === 'UNCERTAIN'
            ? '#F59E0B'
            : '#E11D48';

        const marker = L.circleMarker([d.latitude, d.longitude], {
          radius: 9,
          color: '#FFFFFF',
          fillColor: color,
          fillOpacity: 0.95,
          weight: 2,
        });

        const popupHtml = document.createElement('div');
        popupHtml.className = 'text-xs space-y-1';
        const titleEl = document.createElement('div');
        titleEl.className = 'font-bold text-sm';
        titleEl.textContent = d.mineralName;
        const priceEl = document.createElement('div');
        priceEl.textContent = `Est: ${formatMoney(d.marketValueUsd, currency)} · ${d.decision}`;
        const dateEl = document.createElement('div');
        dateEl.textContent = new Date(d.discoveredAt).toLocaleString();
        popupHtml.append(titleEl, priceEl, dateEl);

        marker.bindPopup(popupHtml);
        marker.addTo(group);
      });
    }

    routes.forEach((route) => {
      if (route.points.length < 2) return;
      L.polyline(
        route.points.map((p) => [p.lat, p.lng] as [number, number]),
        {
          color: '#34D399',
          weight: 3,
          opacity: 0.75,
        }
      )
        .bindPopup(`${route.title} (${Math.round(route.distanceMeters)} m)`)
        .addTo(group);
    });

    if (activeRoutePoints.length >= 2) {
      L.polyline(
        activeRoutePoints.map((p) => [p.lat, p.lng] as [number, number]),
        {
          color: '#10B981',
          weight: 4,
          dashArray: '6 4',
        }
      ).addTo(group);
    }
  }, [
    sensors.gps.latitude,
    sensors.gps.longitude,
    sensors.gps.accuracyMeters,
    geotaggedDiscoveries,
    routes,
    activeRoutePoints,
    filterMode,
    currency,
  ]);

  const centerOnUser = () => {
    if (
      mapRef.current &&
      sensors.gps.latitude !== null &&
      sensors.gps.longitude !== null
    ) {
      mapRef.current.setView([sensors.gps.latitude, sensors.gps.longitude], 15);
    }
  };

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-6 pb-24 lg:pb-10 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-white">
            Private Discovery Map
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            OpenStreetMap geological survey view. Precise coordinates remain private to your device and account.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sensors.gps.status !== 'active' ? (
            <button
              type="button"
              onClick={handleEnableGps}
              className="min-h-[44px] px-4 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-emerald-500 transition"
            >
              <MapPin className="w-4 h-4" />
              <span>{gpsLoading ? 'Requesting GPS...' : 'Enable GPS Location'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={centerOnUser}
              className="min-h-[44px] px-4 rounded-xl bg-emerald-950/70 border border-emerald-500/40 text-emerald-200 text-xs font-semibold inline-flex items-center gap-2 hover:bg-emerald-900/60 transition"
            >
              <Compass className="w-4 h-4" />
              <span>Center on Me</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#101418] border border-white/10 w-fit">
        {(
          [
            ['all', 'All Markers & Routes'],
            ['take', 'TAKE Discoveries Only'],
            ['routes', 'Scanning Routes'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilterMode(key)}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-medium transition ${
              filterMode === key
                ? 'bg-emerald-600 text-white'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Interactive Map Stage */}
      <div className="rounded-2xl overflow-hidden border border-white/10 bg-[#0D1116] h-[380px] sm:h-[460px] relative">
        <div ref={mapContainerRef} className="w-full h-full z-10" />
      </div>

      {/* Saved Location & Route History with Delete Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-[#101418] border border-white/10 p-4 space-y-3">
          <h2 className="text-base font-display font-semibold text-white">
            Saved Discovery Coordinates ({geotaggedDiscoveries.length})
          </h2>
          {geotaggedDiscoveries.length === 0 ? (
            <p className="text-xs text-zinc-400">
              No geotagged discoveries recorded yet. Grant GPS permission during live scanning to tag locations privately.
            </p>
          ) : (
            <div className="divide-y divide-white/10">
              {geotaggedDiscoveries.map((d) => (
                <div
                  key={String(d.id)}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {d.mineralName}
                    </div>
                    <div className="text-xs text-zinc-400 font-mono-tabular">
                      {d.latitude?.toFixed(5)}, {d.longitude?.toFixed(5)} ·{' '}
                      {formatMoney(d.marketValueUsd, currency)} ·{' '}
                      {new Date(d.discoveredAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteDiscoveryLocation(d.id)}
                    aria-label={`Delete saved location for ${d.mineralName}`}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-rose-950/40 border border-rose-500/20 text-rose-300 hover:bg-rose-900/50 inline-flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[#101418] border border-white/10 p-4 space-y-3">
          <h2 className="text-base font-display font-semibold text-white flex items-center gap-2">
            <RouteIcon className="w-4 h-4 text-emerald-400" />
            <span>Saved Scanning Routes ({routes.length})</span>
          </h2>
          {routes.length === 0 ? (
            <p className="text-xs text-zinc-400">
              Enable GPS Route Tracking in Settings to log walking survey paths privately.
            </p>
          ) : (
            <div className="divide-y divide-white/10">
              {routes.map((route) => (
                <div
                  key={String(route.id)}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {route.title}
                    </div>
                    <div className="text-xs text-zinc-400 font-mono-tabular">
                      {new Date(route.startedAt).toLocaleString()} · {route.points.length} pts ·{' '}
                      {Math.round(route.distanceMeters)} m
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteRoute(route.id)}
                    aria-label={`Delete route ${route.title}`}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-rose-950/40 border border-rose-500/20 text-rose-300 hover:bg-rose-900/50 inline-flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
