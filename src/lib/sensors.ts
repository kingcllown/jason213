import type { SensorAvailability, SensorSnapshot } from '../types/mineral.ts';

type SensorListener = (snapshot: SensorSnapshot) => void;

interface GenericSensorLike {
  x?: number;
  y?: number;
  z?: number;
  pressure?: number;
  addEventListener: (event: string, cb: () => void) => void;
  removeEventListener: (event: string, cb: () => void) => void;
  start: () => void;
  stop: () => void;
}

declare global {
  interface Window {
    Magnetometer?: new (opts?: { frequency?: number }) => GenericSensorLike;
    Barometer?: new (opts?: { frequency?: number }) => GenericSensorLike;
  }
}

export class HardwareSensorManager {
  private listeners = new Set<SensorListener>();
  private magSensor: GenericSensorLike | null = null;
  private baroSensor: GenericSensorLike | null = null;
  private geoWatchId: number | null = null;
  private baselineUt: number | null = null;
  private baselinePressureHpa: number | null = null;
  private prevOrientation: { alpha: number; beta: number; gamma: number; ts: number } | null = null;
  private isRunning = false;

  private snapshot: SensorSnapshot = {
    magnetometer: {
      status: 'unavailable',
      magnitudeUt: null,
      baselineUt: null,
      deltaUt: null,
      anomalyDetected: false,
      note: 'Checking sensor availability...',
    },
    gyroscope: {
      status: 'unavailable',
      alpha: null,
      beta: null,
      gamma: null,
      angularRateDegPerSec: 0,
    },
    accelerometer: {
      status: 'unavailable',
      magnitudeMs2: null,
      isStable: true,
      motionLevel: 'Steady',
    },
    gps: {
      status: 'permission_required',
      latitude: null,
      longitude: null,
      altitudeMeters: null,
      accuracyMeters: null,
      updatedAt: null,
    },
    barometer: {
      status: 'unavailable',
      pressureHpa: null,
      relativeElevationDeltaM: null,
      note: 'Barometer not exposed by this browser/device.',
    },
    deviceHealth: {
      batteryLevelPct: null,
      isCharging: null,
      thermalState: 'Nominal',
      adaptiveIntervalMs: 2200,
    },
  };

  public subscribe(listener: SensorListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(): SensorSnapshot {
    return this.snapshot;
  }

  private emit() {
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  public calibrateMagnetometerBaseline() {
    if (this.snapshot.magnetometer.magnitudeUt !== null) {
      this.baselineUt = this.snapshot.magnetometer.magnitudeUt;
      this.snapshot = {
        ...this.snapshot,
        magnetometer: {
          ...this.snapshot.magnetometer,
          baselineUt: this.baselineUt,
          deltaUt: 0,
          anomalyDetected: false,
        },
      };
      this.emit();
    }
  }

  public updateAdaptiveHealth(params: {
    thermalState: 'Nominal' | 'Elevated' | 'Throttled';
    adaptiveIntervalMs: number;
  }) {
    this.snapshot = {
      ...this.snapshot,
      deviceHealth: {
        ...this.snapshot.deviceHealth,
        thermalState: params.thermalState,
        adaptiveIntervalMs: params.adaptiveIntervalMs,
      },
    };
    this.emit();
  }

  public async requestMotionPermissionsFromUserGesture(): Promise<void> {
    // iOS 13+ requires explicit requestPermission on DeviceMotionEvent / DeviceOrientationEvent
    try {
      const dm = DeviceMotionEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof dm?.requestPermission === 'function') {
        const res = await dm.requestPermission();
        if (res === 'denied') {
          this.snapshot.accelerometer.status = 'denied';
        }
      }
    } catch {
      // Ignored on non-iOS browsers
    }

    try {
      const dorient = DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof dorient?.requestPermission === 'function') {
        const res = await dorient.requestPermission();
        if (res === 'denied') {
          this.snapshot.gyroscope.status = 'denied';
        }
      }
    } catch {
      // Ignored on non-iOS browsers
    }
  }

  public startSensors() {
    if (this.isRunning || typeof window === 'undefined') return;
    this.isRunning = true;

    this.initMagnetometer();
    this.initBarometer();
    this.initMotionAndOrientation();
    this.initBatteryMonitor();
  }

  public stopSensors() {
    this.isRunning = false;
    try {
      this.magSensor?.stop();
    } catch {
      // ignore
    }
    this.magSensor = null;

    try {
      this.baroSensor?.stop();
    } catch {
      // ignore
    }
    this.baroSensor = null;

    window.removeEventListener('deviceorientation', this.handleOrientation);
    window.removeEventListener('devicemotion', this.handleMotion);
    this.stopGps();
  }

  public async requestGps(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      this.snapshot = {
        ...this.snapshot,
        gps: { ...this.snapshot.gps, status: 'unavailable' },
      };
      this.emit();
      return false;
    }

    if (this.geoWatchId !== null) return true;

    return new Promise((resolve) => {
      let resolved = false;
      this.geoWatchId = navigator.geolocation.watchPosition(
        (pos) => {
          this.snapshot = {
            ...this.snapshot,
            gps: {
              status: 'active',
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              altitudeMeters: pos.coords.altitude,
              accuracyMeters: pos.coords.accuracy,
              updatedAt: pos.timestamp,
            },
          };
          this.emit();
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        },
        (err) => {
          const status: SensorAvailability =
            err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable';
          this.snapshot = {
            ...this.snapshot,
            gps: { ...this.snapshot.gps, status },
          };
          this.emit();
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        },
        {
          enableHighAccuracy: true,
          maximumAge: 4000,
          timeout: 12000,
        }
      );
    });
  }

  public stopGps() {
    if (this.geoWatchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.geoWatchId);
      this.geoWatchId = null;
    }
  }

  private initMagnetometer() {
    if (!window.Magnetometer) {
      this.snapshot.magnetometer = {
        status: 'unavailable',
        magnitudeUt: null,
        baselineUt: null,
        deltaUt: null,
        anomalyDetected: false,
        note: 'Web Magnetometer API unsupported on this browser/device.',
      };
      this.emit();
      return;
    }

    try {
      const sensor = new window.Magnetometer({ frequency: 5 });
      sensor.addEventListener('reading', () => {
        const x = sensor.x ?? 0;
        const y = sensor.y ?? 0;
        const z = sensor.z ?? 0;
        const mag = Math.sqrt(x * x + y * y + z * z);
        if (this.baselineUt === null) {
          this.baselineUt = mag;
        }
        const delta = mag - this.baselineUt;
        const anomaly = Math.abs(delta) >= 22; // >= 22 uT deviation indicates local magnetic target
        this.snapshot = {
          ...this.snapshot,
          magnetometer: {
            status: 'active',
            magnitudeUt: Number(mag.toFixed(1)),
            baselineUt: Number(this.baselineUt.toFixed(1)),
            deltaUt: Number(delta.toFixed(1)),
            anomalyDetected: anomaly,
            note: anomaly
              ? 'Local magnetic anomaly detected near sensor'
              : 'Ambient geomagnetic field nominal',
          },
        };
        this.emit();
      });
      sensor.addEventListener('error', () => {
        this.snapshot = {
          ...this.snapshot,
          magnetometer: {
            status: 'unavailable',
            magnitudeUt: null,
            baselineUt: null,
            deltaUt: null,
            anomalyDetected: false,
            note: 'Magnetometer hardware permission denied or unavailable.',
          },
        };
        this.emit();
      });
      sensor.start();
      this.magSensor = sensor;
    } catch {
      this.snapshot.magnetometer = {
        status: 'unavailable',
        magnitudeUt: null,
        baselineUt: null,
        deltaUt: null,
        anomalyDetected: false,
        note: 'Magnetometer initialization requires HTTPS or native sensor access.',
      };
      this.emit();
    }
  }

  private initBarometer() {
    if (!window.Barometer) {
      this.snapshot.barometer = {
        status: 'unavailable',
        pressureHpa: null,
        relativeElevationDeltaM: null,
        note: 'Barometer not supported on this browser/device.',
      };
      this.emit();
      return;
    }
    try {
      const baro = new window.Barometer({ frequency: 1 });
      baro.addEventListener('reading', () => {
        if (typeof baro.pressure !== 'number') return;
        if (this.baselinePressureHpa === null) {
          this.baselinePressureHpa = baro.pressure;
        }
        // Barometric formula approximation for relative elevation change (~8.43 m per hPa near sea level)
        const deltaM = (this.baselinePressureHpa - baro.pressure) * 8.43;
        this.snapshot = {
          ...this.snapshot,
          barometer: {
            status: 'active',
            pressureHpa: Number(baro.pressure.toFixed(1)),
            relativeElevationDeltaM: Number(deltaM.toFixed(1)),
            note: 'Live barometric pressure active',
          },
        };
        this.emit();
      });
      baro.addEventListener('error', () => {
        this.snapshot.barometer.status = 'unavailable';
        this.emit();
      });
      baro.start();
      this.baroSensor = baro;
    } catch {
      this.snapshot.barometer.status = 'unavailable';
      this.emit();
    }
  }

  private handleOrientation = (e: DeviceOrientationEvent) => {
    if (e.alpha === null && e.beta === null && e.gamma === null) return;
    const now = performance.now();
    const alpha = e.alpha ?? 0;
    const beta = e.beta ?? 0;
    const gamma = e.gamma ?? 0;

    let rate = 0;
    if (this.prevOrientation) {
      const dt = Math.max(0.02, (now - this.prevOrientation.ts) / 1000);
      const dA = Math.abs(alpha - this.prevOrientation.alpha);
      const dB = Math.abs(beta - this.prevOrientation.beta);
      const dG = Math.abs(gamma - this.prevOrientation.gamma);
      rate = Math.min(360, (Math.min(dA, 360 - dA) + dB + dG) / dt);
    }
    this.prevOrientation = { alpha, beta, gamma, ts: now };

    this.snapshot = {
      ...this.snapshot,
      gyroscope: {
        status: 'active',
        alpha: Number(alpha.toFixed(1)),
        beta: Number(beta.toFixed(1)),
        gamma: Number(gamma.toFixed(1)),
        angularRateDegPerSec: Number(rate.toFixed(1)),
      },
    };
    this.emit();
  };

  private handleMotion = (e: DeviceMotionEvent) => {
    const acc = e.accelerationIncludingGravity || e.acceleration;
    if (!acc) return;
    const x = acc.x ?? 0;
    const y = acc.y ?? 0;
    const z = acc.z ?? 0;
    const mag = Math.sqrt(x * x + y * y + z * z);

    // Linear acceleration delta from ~9.81 m/s^2 gravity when using accelerationIncludingGravity
    const deltaG = e.acceleration ? mag : Math.abs(mag - 9.81);
    const motionLevel: 'Steady' | 'Walking' | 'Shaking' =
      deltaG > 4.2 ? 'Shaking' : deltaG > 1.3 ? 'Walking' : 'Steady';

    this.snapshot = {
      ...this.snapshot,
      accelerometer: {
        status: 'active',
        magnitudeMs2: Number(mag.toFixed(2)),
        isStable: motionLevel !== 'Shaking',
        motionLevel,
      },
    };
    this.emit();
  };

  private initMotionAndOrientation() {
    if ('DeviceOrientationEvent' in window) {
      window.addEventListener('deviceorientation', this.handleOrientation, { passive: true });
    }
    if ('DeviceMotionEvent' in window) {
      window.addEventListener('devicemotion', this.handleMotion, { passive: true });
    }
  }

  private async initBatteryMonitor() {
    try {
      const nav = navigator as unknown as {
        getBattery?: () => Promise<{
          level: number;
          charging: boolean;
          addEventListener: (e: string, cb: () => void) => void;
        }>;
      };
      if (!nav.getBattery) return;
      const battery = await nav.getBattery();
      const update = () => {
        this.snapshot = {
          ...this.snapshot,
          deviceHealth: {
            ...this.snapshot.deviceHealth,
            batteryLevelPct: Math.round(battery.level * 100),
            isCharging: battery.charging,
          },
        };
        this.emit();
      };
      update();
      battery.addEventListener('levelchange', update);
      battery.addEventListener('chargingchange', update);
    } catch {
      // Battery API unsupported on Safari/Firefox
    }
  }
}

export const sensorManager = new HardwareSensorManager();
