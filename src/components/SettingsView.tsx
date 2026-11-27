import React, { useState } from 'react';
import {
  Bell,
  Cloud,
  Compass,
  LogOut,
  Magnet,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { AppSettings, SensorSnapshot } from '../types/mineral.ts';
import { discoveryAlarm } from '../lib/alarmAudio.ts';
import { sensorManager } from '../lib/sensors.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import { PWAInstallButton } from './PWAInstallBanner.tsx';

interface Props {
  settings: AppSettings;
  sensors: SensorSnapshot;
  aiHealth: { geminiReady: boolean; groqReady: boolean; dualAiReady: boolean } | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

export const SettingsView: React.FC<Props> = ({
  settings,
  sensors,
  aiHealth,
  onUpdateSettings,
}) => {
  const { user, signInWithGoogle, logout, authError } = useAuth();
  const [alarmTestMsg, setAlarmTestMsg] = useState<string | null>(null);

  const handleTestAlarm = async () => {
    await discoveryAlarm.unlock();
    const res = await discoveryAlarm.triggerFiveBeepDiscoveryAlarm({
      enabled: true,
      volume: settings.alarmVolume,
      signature: `test-${Date.now()}`,
      force: true,
    });
    setAlarmTestMsg(
      res.played
        ? 'Played 5-beep discovery alarm.'
        : res.reason || 'Audio playback blocked by device policy.'
    );
    setTimeout(() => setAlarmTestMsg(null), 4000);
  };

  const handleEnableAllSensors = async () => {
    await sensorManager.requestMotionPermissionsFromUserGesture();
    sensorManager.startSensors();
    await sensorManager.requestGps();
  };

  return (
    <div className="max-w-4xl mx-auto w-full px-4 sm:px-6 py-6 pb-24 lg:pb-10 space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-display font-bold text-white">
          Instrument Settings &amp; Hardware Diagnostics
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Configure audio alerts, scanning cadence, hardware sensor permissions, cloud sync, and mobile installation.
        </p>
      </div>

      {/* Account & Cloud Sync */}
      <section className="rounded-2xl bg-[#101418] border border-white/10 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-display font-semibold text-white flex items-center gap-2">
              <Cloud className="w-4 h-4 text-emerald-400" />
              <span>Account &amp; PostgreSQL Cloud Sync</span>
            </h2>
            <p className="text-xs text-zinc-400">
              {user
                ? `Signed in as ${user.email}. Discoveries, routes, and preferences sync to Cloud SQL.`
                : 'Guest Field Mode active. Data saves locally on this device; sign in optionally to sync across devices.'}
            </p>
          </div>
          {user ? (
            <button
              type="button"
              onClick={logout}
              className="min-h-[44px] px-4 rounded-xl bg-white/5 border border-white/15 text-zinc-200 text-xs font-semibold inline-flex items-center gap-2 hover:bg-white/10 transition shrink-0"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={signInWithGoogle}
              className="min-h-[44px] px-4 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-emerald-500 transition shrink-0"
            >
              <Cloud className="w-4 h-4" />
              <span>Sign in with Google</span>
            </button>
          )}
        </div>
        {authError && <p className="text-xs text-rose-400">{authError}</p>}
      </section>

      {/* Five-Beep Discovery Alarm */}
      <section className="rounded-2xl bg-[#101418] border border-white/10 p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-display font-semibold text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-emerald-400" />
              <span>Five-Beep Discovery Alarm</span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Sounds exactly five short beeps only when all three discovery criteria pass. Respects OS silent/Do Not Disturb mode.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onUpdateSettings({ alarmEnabled: !settings.alarmEnabled })}
            className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold transition ${
              settings.alarmEnabled
                ? 'bg-emerald-600 text-white'
                : 'bg-zinc-800 text-zinc-300'
            }`}
          >
            {settings.alarmEnabled ? 'Enabled' : 'Muted'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-4 pt-2 border-t border-white/10">
          <label className="flex-1 text-xs text-zinc-300 space-y-1.5">
            <div className="flex justify-between">
              <span>Alarm Volume</span>
              <span className="font-mono-tabular">{Math.round(settings.alarmVolume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={settings.alarmVolume}
              onChange={(e) => onUpdateSettings({ alarmVolume: Number(e.target.value) })}
              className="w-full accent-emerald-500"
            />
          </label>

          <button
            type="button"
            onClick={handleTestAlarm}
            className="min-h-[44px] px-4 rounded-xl bg-white/5 border border-white/15 text-xs font-semibold text-white hover:bg-white/10 transition whitespace-nowrap"
          >
            Test 5-Beep Alarm
          </button>
        </div>
        {alarmTestMsg && <p className="text-xs text-emerald-300">{alarmTestMsg}</p>}
      </section>

      {/* Scanning Performance & Privacy */}
      <section className="rounded-2xl bg-[#101418] border border-white/10 p-5 space-y-4">
        <h2 className="text-base font-display font-semibold text-white">
          Scanning Cadence, Battery &amp; Privacy
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">
              AI Sampling Interval
            </label>
            <select
              value={settings.scanIntervalMs}
              onChange={(e) => onUpdateSettings({ scanIntervalMs: Number(e.target.value) })}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0E12] border border-white/10 text-sm text-white"
            >
              <option value={1500}>Fast Field Walk (1.5s)</option>
              <option value={2200}>Balanced (2.2s)</option>
              <option value={4000}>Battery &amp; Thermal Saver (4.0s)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">
              Display Currency
            </label>
            <select
              value={settings.preferredCurrency}
              onChange={(e) =>
                onUpdateSettings({
                  preferredCurrency: e.target.value as AppSettings['preferredCurrency'],
                })
              }
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0E12] border border-white/10 text-sm text-white"
            >
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
              <option value="TRY">TRY (₺)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-white/10">
          <div>
            <div className="text-sm font-medium text-white">GPS Route Tracking</div>
            <div className="text-xs text-zinc-400">
              Record walking survey path on your private Discovery Map while scanning.
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({ routeTrackingEnabled: !settings.routeTrackingEnabled })
            }
            className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold shrink-0 ${
              settings.routeTrackingEnabled
                ? 'bg-emerald-600 text-white'
                : 'bg-zinc-800 text-zinc-300'
            }`}
          >
            {settings.routeTrackingEnabled ? 'Tracking On' : 'Tracking Off'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-white/10">
          <div>
            <div className="text-sm font-medium text-white">Adaptive Battery-Saver Mode</div>
            <div className="text-xs text-zinc-400">
              Reduces frame sampling &amp; AI cadence during long outdoor hunts.
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({ batterySaverMode: !settings.batterySaverMode })
            }
            className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold shrink-0 ${
              settings.batterySaverMode
                ? 'bg-emerald-600 text-white'
                : 'bg-zinc-800 text-zinc-300'
            }`}
          >
            {settings.batterySaverMode ? 'Active' : 'Standard'}
          </button>
        </div>
      </section>

      {/* Hardware Sensor Diagnostics */}
      <section className="rounded-2xl bg-[#101418] border border-white/10 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-semibold text-white flex items-center gap-2">
              <Compass className="w-4 h-4 text-emerald-400" />
              <span>Smartphone Hardware Sensors</span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Automatic hardware detection. Unavailable sensors are explicitly reported and never simulated.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleEnableAllSensors}
              className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 transition"
            >
              Activate Sensors &amp; GPS
            </button>
            <button
              type="button"
              onClick={() => sensorManager.calibrateMagnetometerBaseline()}
              disabled={sensors.magnetometer.status !== 'active'}
              className="min-h-[40px] px-3.5 rounded-xl bg-white/5 border border-white/15 text-xs font-semibold text-zinc-200 disabled:opacity-40 inline-flex items-center gap-1.5"
            >
              <Magnet className="w-3.5 h-3.5" />
              <span>Zero Magnetometer</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-white/10 text-xs font-mono-tabular">
          {[
            [
              'Magnetometer',
              sensors.magnetometer.status === 'active'
                ? `${sensors.magnetometer.magnitudeUt} µT (Δ ${sensors.magnetometer.deltaUt} µT)`
                : sensors.magnetometer.note,
            ],
            [
              'Gyroscope',
              sensors.gyroscope.status === 'active'
                ? `α ${sensors.gyroscope.alpha}° · β ${sensors.gyroscope.beta}° · ${sensors.gyroscope.angularRateDegPerSec}°/s`
                : 'Unavailable or awaiting motion permission',
            ],
            [
              'Accelerometer',
              sensors.accelerometer.status === 'active'
                ? `${sensors.accelerometer.magnitudeMs2} m/s² (${sensors.accelerometer.motionLevel})`
                : 'Unavailable or awaiting motion permission',
            ],
            [
              'GPS Receiver',
              sensors.gps.status === 'active' && sensors.gps.latitude !== null
                ? `${sensors.gps.latitude.toFixed(5)}, ${sensors.gps.longitude?.toFixed(5)} (±${Math.round(sensors.gps.accuracyMeters || 0)}m)`
                : `Status: ${sensors.gps.status}`,
            ],
            [
              'Barometer',
              sensors.barometer.status === 'active'
                ? `${sensors.barometer.pressureHpa} hPa (Δh ${sensors.barometer.relativeElevationDeltaM} m)`
                : sensors.barometer.note,
            ],
            [
              'Battery & Thermal',
              sensors.deviceHealth.batteryLevelPct !== null
                ? `${sensors.deviceHealth.batteryLevelPct}%${sensors.deviceHealth.isCharging ? ' (Charging)' : ''} · ${sensors.deviceHealth.thermalState}`
                : `Thermal: ${sensors.deviceHealth.thermalState}`,
            ],
          ].map(([label, value]) => (
            <div key={label} className="py-2.5 flex flex-col sm:flex-row sm:justify-between gap-1">
              <span className="text-zinc-400">{label}</span>
              <span className="text-zinc-200">{value}</span>
            </div>
          ))}
        </div>
      </section>

      {/* PWA Install + Server-Side Dual AI Status + Mobile Build Notes */}
      <section className="rounded-2xl bg-[#101418] border border-white/10 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-display font-semibold text-white flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-400" />
              <span>PWA &amp; Native Mobile Deployment</span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Install ROCK HUNTER AI directly on iOS Safari or Android Chrome, or bundle with Capacitor.
            </p>
          </div>
          <PWAInstallButton />
        </div>

        <div className="rounded-xl bg-[#0B0E12] border border-white/10 p-4 space-y-2 text-xs text-zinc-300">
          <div className="flex items-center gap-2 font-semibold text-white">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Dual-AI Server Pipeline Status</span>
          </div>
          <div className="font-mono-tabular text-zinc-400">
            Gemini API: {aiHealth?.geminiReady ? 'Configured' : 'Requires GEMINI_API_KEY in Settings > Secrets'} ·{' '}
            Groq API: {aiHealth?.groqReady ? 'Configured' : 'Requires GROQ_API_KEY in Settings > Secrets'}
          </div>
          <p className="text-zinc-400 leading-relaxed">
            Both API keys remain strictly on the Node.js server via environment variables and are never sent to browser clients.
          </p>
        </div>
      </section>
    </div>
  );
};
