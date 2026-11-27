
import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';

import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  Cpu,
  FileSearch,
  MapPin,
  Magnet,
  Play,
  Square,
  Upload,
  Volume2,
  VolumeX,
  XOctagon,
} from 'lucide-react';

import type {
  AppSettings,
  CompleteMineralReport,
  RoutePoint,
  SensorSnapshot,
  TrackedCandidate,
} from '../types/mineral.ts';

import { VisionCandidateTracker } from '../lib/visionTracker.ts';
import { discoveryAlarm } from '../lib/alarmAudio.ts';
import { sensorManager } from '../lib/sensors.ts';
import { formatMoney } from './MineralReportSheet.tsx';

interface Props {
  settings: AppSettings;
  sensors: SensorSnapshot;
  isOnline: boolean;
  onDiscoverySaved: (report: CompleteMineralReport) => void;
  onOpenReport: (report: CompleteMineralReport) => void;
  onAppendRoutePoint: (pt: RoutePoint) => void;
  onToggleAlarm: () => void;
}

type CameraState =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'denied'
  | 'error';

type AIStatus =
  | 'Idle'
  | 'Analyzing'
  | 'Cooldown'
  | 'Error';

const MIN_CAMERA_READY_STATE = 2;
const MAX_IMAGE_DIMENSION = 640;
const THUMBNAIL_MAX_DIMENSION = 320;
const DEFAULT_SCAN_INTERVAL = 1000;

const clampPercent = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(100, Math.max(0, value * 100));
};

const getErrorMessage = (
  error: unknown,
  fallback: string,
): string => {
  return error instanceof Error
    ? error.message
    : fallback;
};

const isPermissionError = (error: unknown): boolean => {
  const name =
    typeof error === 'object' &&
    error !== null &&
    'name' in error
      ? String(error.name)
      : '';

  return (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError'
  );
};

export const LiveScannerView: React.FC<Props> = ({
  settings,
  sensors,
  isOnline,
  onDiscoverySaved,
  onOpenReport,
  onAppendRoutePoint,
  onToggleAlarm,
}) => {
  // --------------------------------------------------
  // REFERENCES
  // --------------------------------------------------

  const videoRef = useRef<HTMLVideoElement | null>(null);

  const streamRef = useRef<MediaStream | null>(null);

  const trackerRef = useRef<VisionCandidateTracker | null>(null);

  const inFlightAbortRef = useRef<AbortController | null>(null);

  const isAnalyzingRef = useRef(false);

  const lastAiDispatchAtRef = useRef(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const frameLatencyWindowRef = useRef<number[]>([]);

  const startAttemptRef = useRef(0);

  const startInProgressRef = useRef(false);

  const mountedRef = useRef(false);

  const alarmTimeoutRef = useRef<ReturnType<
    typeof window.setTimeout
  > | null>(null);

  // --------------------------------------------------
  // STATE
  // --------------------------------------------------

  const [isScanning, setIsScanning] = useState(false);

  const [cameraState, setCameraState] =
    useState<CameraState>('idle');

  const [cameraError, setCameraError] =
    useState<string | null>(null);

  const [cameraResolution, setCameraResolution] =
    useState('');

  const [tracks, setTracks] = useState<TrackedCandidate[]>([]);

  const [aiStatus, setAiStatus] =
    useState<AIStatus>('Idle');

  const [aiError, setAiError] =
    useState<string | null>(null);

  const [latestReport, setLatestReport] =
    useState<CompleteMineralReport | null>(null);

  const [alarmMessage, setAlarmMessage] =
    useState<string | null>(null);

  // --------------------------------------------------
  // INITIALIZATION & RESOURCE CLEANUP
  // --------------------------------------------------

  useEffect(() => {
    mountedRef.current = true;

    if (!trackerRef.current) {
      trackerRef.current = new VisionCandidateTracker();
    }

    return () => {
      mountedRef.current = false;

      // Invalidate pending camera startup.
      startAttemptRef.current += 1;
      startInProgressRef.current = false;

      // Abort any pending AI request.
      inFlightAbortRef.current?.abort();
      inFlightAbortRef.current = null;
      isAnalyzingRef.current = false;

      // Stop the camera stream.
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => {
          track.stop();
        });

        streamRef.current = null;
      }

      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }

      // Stop pending alarm timeout.
      if (alarmTimeoutRef.current !== null) {
        window.clearTimeout(alarmTimeoutRef.current);
        alarmTimeoutRef.current = null;
      }

      // Clear tracking resources.
      trackerRef.current?.reset();
      frameLatencyWindowRef.current = [];
    };
  }, []);

  // --------------------------------------------------
  // ALARM MESSAGE
  // --------------------------------------------------

  const showAlarmMessage = useCallback((message: string) => {
    if (!mountedRef.current) {
      return;
    }

    setAlarmMessage(message);

    if (alarmTimeoutRef.current !== null) {
      window.clearTimeout(alarmTimeoutRef.current);
    }

    alarmTimeoutRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setAlarmMessage(null);
      }

      alarmTimeoutRef.current = null;
    }, 4500);
  }, []);

  // --------------------------------------------------
  // GPS ROUTE TRACKING
  // --------------------------------------------------

  useEffect(() => {
    const gps = sensors.gps;

    const hasValidGps =
      typeof gps.latitude === 'number' &&
      Number.isFinite(gps.latitude) &&
      typeof gps.longitude === 'number' &&
      Number.isFinite(gps.longitude);

    if (
      !isScanning ||
      !settings.routeTrackingEnabled ||
      gps.status !== 'active' ||
      !hasValidGps
    ) {
      return;
    }

    onAppendRoutePoint({
      lat: gps.latitude!,
      lng: gps.longitude!,
      alt: gps.altitudeMeters,
      ts: Date.now(),
    });
  }, [
    isScanning,
    settings.routeTrackingEnabled,
    sensors.gps.status,
    sensors.gps.latitude,
    sensors.gps.longitude,
    sensors.gps.altitudeMeters,
    onAppendRoutePoint,
  ]);

  // --------------------------------------------------
  // CAMERA STOP
  // --------------------------------------------------

  const stopCamera = useCallback(() => {
    // Cancel a pending camera initialization.
    startAttemptRef.current += 1;
    startInProgressRef.current = false;

    // Abort current AI request.
    const controller = inFlightAbortRef.current;

    inFlightAbortRef.current = null;
    isAnalyzingRef.current = false;

    if (controller) {
      controller.abort();
    }

    // Stop camera tracks.
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        track.stop();
      });

      streamRef.current = null;
    }

    // Detach camera from video element.
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }

    // Reset scanner.
    trackerRef.current?.reset();

    frameLatencyWindowRef.current = [];

    setTracks([]);
    setIsScanning(false);
    setCameraState('idle');
    setCameraError(null);
    setCameraResolution('');

    setAiStatus('Idle');
    setAiError(null);
  }, []);

  // --------------------------------------------------
  // DUAL-AI CANDIDATE ANALYSIS
  // --------------------------------------------------

  const dispatchCandidateToDualAi = useCallback(
    async (
      imageBase64: string,
      thumbnailDataUrl: string,
      candidateSignature: string,
      trackId?: string,
    ) => {
      if (!mountedRef.current) {
        return;
      }

      // Prevent concurrent requests.
      if (isAnalyzingRef.current) {
        return;
      }

      // Offline protection and request throttling.
      if (!isOnline) {
        lastAiDispatchAtRef.current = Date.now();

        setAiStatus('Error');

        setAiError(
          'Offline: AI mineral evaluation requires an internet connection.',
        );

        return;
      }

      if (!imageBase64 || imageBase64.length < 120) {
        setAiStatus('Error');
        setAiError('Invalid image data. Please try another image.');
        return;
      }

      const controller = new AbortController();

      inFlightAbortRef.current = controller;
      isAnalyzingRef.current = true;

      setAiStatus('Analyzing');
      setAiError(null);

      if (trackId) {
        trackerRef.current?.markTrackAnalyzing(trackId);
      }

      try {
        const snap = sensorManager.getSnapshot();

        const response = await fetch('/api/analyze-candidate', {
          method: 'POST',

          headers: {
            'Content-Type': 'application/json',
          },

          signal: controller.signal,

          body: JSON.stringify({
            imageBase64,
            mimeType: 'image/jpeg',
            candidateSignature,
            thumbnailDataUrl,

            sensorContext: {
              magneticUt: snap.magnetometer.magnitudeUt,
              magneticAnomaly: snap.magnetometer.anomalyDetected,

              latitude: snap.gps.latitude,
              longitude: snap.gps.longitude,
              altitudeMeters: snap.gps.altitudeMeters,
              accuracyMeters: snap.gps.accuracyMeters,

              motionLevel: snap.accelerometer.motionLevel,
            },
          }),
        });

        const data = (await response.json()) as {
          report?: CompleteMineralReport;
          error?: string;
        };

        if (!response.ok || !data?.report) {
          throw new Error(
            data?.error ||
              `Analysis failed (${response.status})`,
          );
        }

        if (controller.signal.aborted) {
          return;
        }

        const report = data.report;

        if (!mountedRef.current) {
          return;
        }

        // Save the latest analysis.
        setLatestReport(report);
        setAiStatus('Cooldown');

        // Update visual tracking result.
        if (trackId) {
          trackerRef.current?.applyAnalysisResult(
            trackId,
            candidateSignature,
            {
              decision: report.decision,
              shortLabel: report.mineralName,
              confidence: report.confidence,
              report,
            },
          );

          setTracks([
            ...(trackerRef.current?.getTracks() || []),
          ]);
        }

        // Automatically save qualified TAKE discoveries.
        if (report.decision === 'TAKE') {
          onDiscoverySaved(report);

          // Alarm failures must not invalidate successful AI analysis.
          try {
            const alarmResult =
              await discoveryAlarm.triggerFiveBeepDiscoveryAlarm({
                enabled: settings.alarmEnabled,
                volume: settings.alarmVolume,
                signature: report.candidateSignature,
              });

            if (alarmResult.played) {
              showAlarmMessage(
                '5-Beep Discovery Alarm Triggered',
              );
            } else if (alarmResult.reason) {
              showAlarmMessage(alarmResult.reason);
            }
          } catch (alarmError) {
            showAlarmMessage(
              'Discovery saved. Alarm playback was unavailable.',
            );
          }
        }
      } catch (error) {
        const aborted =
          controller.signal.aborted ||
          (error instanceof Error && error.name === 'AbortError');

        if (aborted) {
          return;
        }

        const message = getErrorMessage(
          error,
          'Dual-AI request failed.',
        );

        if (mountedRef.current) {
          setAiError(message);
          setAiStatus('Error');
        }

        // Return failed candidates to the processing queue.
        if (trackId) {
          trackerRef.current?.releaseTrackToQueue(trackId);

          if (mountedRef.current) {
            setTracks([
              ...(trackerRef.current?.getTracks() || []),
            ]);
          }
        }
      } finally {
        // Critical race-condition protection:
        // an older request must never clear a newer request.
        if (inFlightAbortRef.current === controller) {
          inFlightAbortRef.current = null;
          isAnalyzingRef.current = false;

          lastAiDispatchAtRef.current = Date.now();
        }
      }
    },
    [
      isOnline,
      onDiscoverySaved,
      settings.alarmEnabled,
      settings.alarmVolume,
      showAlarmMessage,
    ],
  );

  // --------------------------------------------------
  // CAMERA START
  // --------------------------------------------------

  const startScanning = useCallback(async () => {
    if (
      startInProgressRef.current ||
      isScanning ||
      !mountedRef.current
    ) {
      return;
    }

    startInProgressRef.current = true;

    const attemptId = ++startAttemptRef.current;

    let acquiredStream: MediaStream | null = null;

    setCameraError(null);
    setAiError(null);
    setCameraResolution('');
    setCameraState('requesting');

    try {
      // Unlock audio inside the user interaction.
      try {
        await discoveryAlarm.unlock();
      } catch {
        // Audio failure must not prevent camera initialization.
      }

      // Request motion permissions where required.
      try {
        await sensorManager.requestMotionPermissionsFromUserGesture();
      } catch {
        // Camera scanning can continue without motion permissions.
      }

      try {
        sensorManager.startSensors();
      } catch {
        // Sensor failure must not prevent camera startup.
      }

      try {
        void Promise.resolve(sensorManager.requestGps()).catch(
          () => undefined,
        );
      } catch {
        // GPS is optional for optical scanning.
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        throw new Error(
          'Camera API unavailable. Ensure HTTPS or use Analyze Photo instead.',
        );
      }

      // Prefer the rear-facing camera.
      try {
        acquiredStream =
          await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: {
                ideal: 'environment',
              },
              width: {
                ideal: 1280,
              },
              height: {
                ideal: 720,
              },
            },
          });
      } catch (firstError) {
        // Do not retry permission-denied requests.
        if (isPermissionError(firstError)) {
          throw firstError;
        }

        // Fallback for devices without the requested camera configuration.
        acquiredStream =
          await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: true,
          });
      }

      // Ignore stale camera initialization attempts.
      if (
        !mountedRef.current ||
        attemptId !== startAttemptRef.current
      ) {
        acquiredStream.getTracks().forEach((track) => {
          track.stop();
        });

        return;
      }

      streamRef.current = acquiredStream;

      const video = videoRef.current;

      if (!video) {
        throw new Error(
          'Camera video element is unavailable.',
        );
      }

      video.srcObject = acquiredStream;

      await video.play();

      // Check again after the asynchronous play operation.
      if (
        !mountedRef.current ||
        attemptId !== startAttemptRef.current
      ) {
        acquiredStream.getTracks().forEach((track) => {
          track.stop();
        });

        if (streamRef.current === acquiredStream) {
          streamRef.current = null;
        }

        if (video.srcObject === acquiredStream) {
          video.srcObject = null;
        }

        return;
      }

      const videoSettings =
        acquiredStream.getVideoTracks()[0]?.getSettings();

      if (videoSettings?.width && videoSettings?.height) {
        setCameraResolution(
          `${videoSettings.width}×${videoSettings.height}`,
        );
      }

      setCameraState('active');
      setIsScanning(true);
    } catch (error) {
      if (
        !mountedRef.current ||
        attemptId !== startAttemptRef.current
      ) {
        return;
      }

      if (acquiredStream) {
        acquiredStream.getTracks().forEach((track) => {
          track.stop();
        });
      }

      if (streamRef.current === acquiredStream) {
        streamRef.current = null;
      }

      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }

      const denied = isPermissionError(error);

      setCameraState(denied ? 'denied' : 'error');

      setCameraError(
        getErrorMessage(
          error,
          'Camera permission was denied or no camera device was found.',
        ),
      );

      setIsScanning(false);
    } finally {
      if (attemptId === startAttemptRef.current) {
        startInProgressRef.current = false;
      }
    }
  }, [isScanning]);

  // --------------------------------------------------
  // CONTINUOUS VIDEO TRACKING & ADAPTIVE AI PIPELINE
  // --------------------------------------------------

  useEffect(() => {
    if (
      !isScanning ||
      cameraState !== 'active'
    ) {
      return;
    }

    let timerId: number | null = null;
    let cancelled = false;
    let frameErrorReported = false;

    const tick = () => {
      if (cancelled || !mountedRef.current) {
        return;
      }

      const video = videoRef.current;
      const tracker = trackerRef.current;

      if (
        video &&
        tracker &&
        video.readyState >= MIN_CAMERA_READY_STATE
      ) {
        try {
          const startTime = performance.now();

          const snap = sensorManager.getSnapshot();

          const updated = tracker.processVideoFrame(
            video,
            {
              alpha: snap.gyroscope.alpha,
              beta: snap.gyroscope.beta,
            },
          );

          setTracks([...updated]);

          const frameDuration =
            performance.now() - startTime;

          const latencyWindow =
            frameLatencyWindowRef.current;

          latencyWindow.push(frameDuration);

          if (latencyWindow.length > 20) {
            latencyWindow.shift();
          }

          const averageLatency =
            latencyWindow.reduce(
              (total, value) => total + value,
              0,
            ) / latencyWindow.length;

          // Thermal and battery adaptation.
          const batteryLevel =
            snap.deviceHealth.batteryLevelPct;

          const lowBattery =
            batteryLevel !== null &&
            batteryLevel < 20 &&
            !snap.deviceHealth.isCharging;

          const highLoad = averageLatency > 38;

          const thermalState:
            | 'Nominal'
            | 'Elevated'
            | 'Throttled' =
            highLoad ||
            settings.batterySaverMode ||
            lowBattery
              ? highLoad && lowBattery
                ? 'Throttled'
                : 'Elevated'
              : 'Nominal';

          const configuredInterval =
            Number.isFinite(settings.scanIntervalMs) &&
            settings.scanIntervalMs > 0
              ? settings.scanIntervalMs
              : DEFAULT_SCAN_INTERVAL;

          const adaptiveInterval =
            thermalState === 'Throttled'
              ? Math.max(configuredInterval * 2, 5000)
              : thermalState === 'Elevated'
                ? Math.max(configuredInterval * 1.5, 3600)
                : configuredInterval;

          if (
            snap.deviceHealth.thermalState !== thermalState
          ) {
            try {
              sensorManager.updateAdaptiveHealth({
                thermalState,
                adaptiveIntervalMs: adaptiveInterval,
              });
            } catch {
              // Telemetry adaptation must not stop video scanning.
            }
          }

          const now = Date.now();

          // Return the AI status to idle after cooldown.
          if (
            aiStatus === 'Cooldown' &&
            !isAnalyzingRef.current &&
            now - lastAiDispatchAtRef.current >= adaptiveInterval
          ) {
            setAiStatus('Idle');
          }

          // Dispatch the next eligible visual candidate.
          const readyForAi =
            !isAnalyzingRef.current &&
            snap.accelerometer.isStable &&
            now - lastAiDispatchAtRef.current >= adaptiveInterval;

          if (readyForAi) {
            const nextCandidate =
              tracker.getNextCandidateForAi();

            if (nextCandidate) {
              const crop = tracker.captureCandidateCrop(
                video,
                nextCandidate.box,
              );

              if (
                crop &&
                crop.imageBase64.length > 120
              ) {
                void dispatchCandidateToDualAi(
                  crop.imageBase64,
                  crop.thumbnailDataUrl,
                  nextCandidate.signature,
                  nextCandidate.trackId,
                );
              }
            }
          }
        } catch (error) {
          if (!frameErrorReported) {
            frameErrorReported = true;

            setAiError(
              getErrorMessage(
                error,
                'Video frame processing failed.',
              ),
            );

            setAiStatus('Error');
          }
        }
      }

      const frameInterval =
        settings.batterySaverMode ? 140 : 90;

      timerId = window.setTimeout(tick, frameInterval);
    };

    timerId = window.setTimeout(tick, 120);

    return () => {
      cancelled = true;

      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    isScanning,
    cameraState,
    settings.scanIntervalMs,
    settings.batterySaverMode,
    aiStatus,
    dispatchCandidateToDualAi,
  ]);

  // --------------------------------------------------
  // MANUAL SNAPSHOT SCAN
  // --------------------------------------------------

  const handleManualSnapshotScan = useCallback(() => {
    const video = videoRef.current;
    const tracker = trackerRef.current;

    if (!video || !tracker) {
      setAiError('Camera scanner is not initialized.');
      return;
    }

    if (video.readyState < MIN_CAMERA_READY_STATE) {
      setAiError('Camera is not ready. Please try again.');
      return;
    }

    if (isAnalyzingRef.current) {
      setAiError('An AI analysis is already in progress.');
      return;
    }

    const topTrack = tracks[0] ?? {
      trackId: 'manual',
      signature: `manual-${Date.now()}`,
      box: {
        x: 0.24,
        y: 0.22,
        width: 0.52,
        height: 0.52,
      },
    };

    const crop = tracker.captureCandidateCrop(
      video,
      topTrack.box,
    );

    if (!crop) {
      setAiError(
        'Unable to capture the selected target. Try again.',
      );
      return;
    }

    void dispatchCandidateToDualAi(
      crop.imageBase64,
      crop.thumbnailDataUrl,
      `manual-${Date.now()}`,
      topTrack.trackId,
    );
  }, [tracks, dispatchCandidateToDualAi]);

  // --------------------------------------------------
  // PHOTO UPLOAD & IMAGE PROCESSING
  // --------------------------------------------------

  const handlePhotoUpload = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const file = input.files?.[0];

      // Reset immediately so the same file can be selected again.
      input.value = '';

      if (!file) {
        return;
      }

      if (file.type && !file.type.startsWith('image/')) {
        setAiStatus('Error');
        setAiError('Please select a valid image file.');
        return;
      }

      if (isAnalyzingRef.current) {
        setAiError(
          'An AI analysis is already in progress. Please wait.',
        );
        return;
      }

      // Unlock audio while still inside the user interaction.
      void discoveryAlarm.unlock().catch(() => undefined);

      let objectUrl: string;

      try {
        objectUrl = URL.createObjectURL(file);
      } catch {
        setAiStatus('Error');
        setAiError('Unable to read the selected image.');
        return;
      }

      const image = new Image();

      const releaseObjectUrl = () => {
        URL.revokeObjectURL(objectUrl);
      };

      image.onload = () => {
        try {
          if (!mountedRef.current) {
            return;
          }

          const imageWidth = image.naturalWidth;
          const imageHeight = image.naturalHeight;

          if (imageWidth <= 0 || imageHeight <= 0) {
            throw new Error('The selected image is invalid.');
          }

          // Main analysis image.
          const scale = Math.min(
            1,
            MAX_IMAGE_DIMENSION /
              Math.max(imageWidth, imageHeight),
          );

          const canvas = document.createElement('canvas');

          canvas.width = Math.max(
            1,
            Math.round(imageWidth * scale),
          );

          canvas.height = Math.max(
            1,
            Math.round(imageHeight * scale),
          );

          const context = canvas.getContext('2d');

          if (!context) {
            throw new Error(
              'Unable to initialize image processing.',
            );
          }

          context.drawImage(
            image,
            0,
            0,
            canvas.width,
            canvas.height,
          );

          const imageDataUrl = canvas.toDataURL(
            'image/jpeg',
            0.82,
          );

          const base64 = imageDataUrl.split(',')[1] || '';

          if (base64.length < 120) {
            throw new Error(
              'Image processing produced invalid data.',
            );
          }

          // Generate a smaller thumbnail independently.
          const thumbnailScale = Math.min(
            1,
            THUMBNAIL_MAX_DIMENSION /
              Math.max(imageWidth, imageHeight),
          );

          const thumbnailCanvas =
            document.createElement('canvas');

          thumbnailCanvas.width = Math.max(
            1,
            Math.round(imageWidth * thumbnailScale),
          );

          thumbnailCanvas.height = Math.max(
            1,
            Math.round(imageHeight * thumbnailScale),
          );

          const thumbnailContext =
            thumbnailCanvas.getContext('2d');

          if (!thumbnailContext) {
            throw new Error(
              'Unable to create image thumbnail.',
            );
          }

          thumbnailContext.drawImage(
            image,
            0,
            0,
            thumbnailCanvas.width,
            thumbnailCanvas.height,
          );

          const thumbnailDataUrl =
            thumbnailCanvas.toDataURL('image/jpeg', 0.65);

          // Release temporary canvas memory.
          canvas.width = 0;
          canvas.height = 0;

          thumbnailCanvas.width = 0;
          thumbnailCanvas.height = 0;

          void dispatchCandidateToDualAi(
            base64,
            thumbnailDataUrl,
            `upload-${file.name}-${file.size}-${Date.now()}`,
          );
        } catch (error) {
          setAiStatus('Error');

          setAiError(
            getErrorMessage(
              error,
              'Unable to process the selected image.',
            ),
          );
        } finally {
          releaseObjectUrl();
        }
      };

      image.onerror = () => {
        releaseObjectUrl();

        if (mountedRef.current) {
          setAiStatus('Error');
          setAiError(
            'Unable to load this image. Please select another file.',
          );
        }
      };

      image.src = objectUrl;
    },
    [dispatchCandidateToDualAi],
  );

  // --------------------------------------------------
  // REPORT DISPLAY HELPERS
  // --------------------------------------------------

  const estimatedPrice =
    latestReport?.criteria?.criterionB_marketValue
      ?.estimatedPriceUsd;

  const safeEstimatedPrice =
    typeof estimatedPrice === 'number' &&
    Number.isFinite(estimatedPrice)
      ? estimatedPrice
      : 0;

  const rarityClassification =
    latestReport?.criteria?.criterionA_rarity
      ?.rarityClassification ?? 'Unrated';

  // --------------------------------------------------
  // DECISION BANNER STYLE
  // --------------------------------------------------

  const bannerTone =
    latestReport?.decision === 'TAKE'
      ? 'bg-emerald-600/95 border-emerald-300/60 text-white'
      : latestReport?.decision === 'UNCERTAIN'
        ? 'bg-amber-500/95 border-amber-200/70 text-zinc-950'
        : latestReport?.decision === 'DO_NOT_TAKE'
          ? 'bg-rose-700/95 border-rose-300/60 text-white'
          : 'bg-[#101418]/90 border-white/15 text-zinc-100';

  const hasValidGps =
    typeof sensors.gps.latitude === 'number' &&
    Number.isFinite(sensors.gps.latitude) &&
    typeof sensors.gps.longitude === 'number' &&
    Number.isFinite(sensors.gps.longitude);

  const gpsDisplay = hasValidGps
    ? `${sensors.gps.latitude!.toFixed(3)},${sensors.gps.longitude!.toFixed(3)}`
    : sensors.gps.status === 'denied'
      ? 'Denied'
      : 'Off';

  // --------------------------------------------------
  // RENDER
  // --------------------------------------------------

  return (
    <div className="relative flex-1 flex flex-col bg-black overflow-hidden min-h-[calc(100vh-8rem)] lg:min-h-[calc(100vh-4.5rem)]">

      {/* MAIN CAMERA VIEWPORT */}

      <div className="relative flex-1 w-full bg-[#050709] overflow-hidden">

        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="absolute inset-0 w-full h-full object-cover"
        />

        {/* Outdoor readability overlays */}

        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/80 via-black/35 to-transparent" />

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-52 bg-gradient-to-t from-black/95 via-black/60 to-transparent" />

        {/* TOP DECISION BANNER */}

        <div className="absolute top-3 inset-x-3 sm:inset-x-6 z-20 flex flex-col items-center gap-2">

          <div
            className={`w-full max-w-2xl rounded-2xl border backdrop-blur-md px-4 py-3 shadow-xl transition-colors ${bannerTone}`}
          >
            <div className="flex items-center justify-between gap-3">

              <div className="flex items-center gap-3 min-w-0">

                {latestReport?.decision === 'TAKE' ? (
                  <CheckCircle2 className="w-7 h-7 shrink-0" />
                ) : latestReport?.decision === 'UNCERTAIN' ? (
                  <AlertTriangle className="w-7 h-7 shrink-0" />
                ) : latestReport?.decision === 'DO_NOT_TAKE' ? (
                  <XOctagon className="w-7 h-7 shrink-0" />
                ) : (
                  <Compass className="w-6 h-6 shrink-0 text-emerald-400" />
                )}

                <div className="min-w-0">

                  <div className="text-lg sm:text-xl font-display font-bold tracking-tight leading-tight truncate">
                    {latestReport
                      ? latestReport.decisionHeadline
                      : isScanning
                        ? 'SCANNING SURROUNDINGS'
                        : 'READY TO SCAN'}
                  </div>

                  <p
                    className={`text-xs sm:text-sm truncate ${
                      latestReport?.decision === 'UNCERTAIN'
                        ? 'text-zinc-900 font-medium'
                        : 'text-white/90'
                    }`}
                  >
                    {latestReport
                      ? `${latestReport.mineralName} — ${latestReport.decisionReason}`
                      : isScanning
                        ? 'Point rear camera at rocks or outcrops while walking.'
                        : 'Tap Start Scan to activate rear camera, sensors, and Dual-AI filter.'}
                  </p>
                </div>
              </div>

              {latestReport && (
                <button
                  type="button"
                  onClick={() => onOpenReport(latestReport)}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition ${
                    latestReport.decision === 'UNCERTAIN'
                      ? 'bg-zinc-950 text-white border-zinc-950'
                      : 'bg-black/35 text-white border-white/25 hover:bg-black/55'
                  }`}
                >
                  Full Report
                </button>
              )}
            </div>
          </div>

          {/* ALARM STATUS */}

          {alarmMessage && (
            <div
              role="status"
              className="rounded-xl bg-emerald-950/95 border border-emerald-400/50 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 shadow-lg"
            >
              {alarmMessage}
            </div>
          )}
        </div>

        {/* LIVE TRACKING BOUNDING BOXES */}

        {isScanning && cameraState === 'active' && (
          <div className="absolute inset-0 z-10 pointer-events-none">

            {tracks.map((track) => {
              const left = clampPercent(track.box.x);
              const top = clampPercent(track.box.y);

              const width = Math.min(
                100 - left,
                clampPercent(track.box.width),
              );

              const height = Math.min(
                100 - top,
                clampPercent(track.box.height),
              );

              const colorClass =
                track.decision === 'TAKE'
                  ? 'border-emerald-400 bg-emerald-500/10'
                  : track.decision === 'DO_NOT_TAKE'
                    ? 'border-rose-500 bg-rose-500/10'
                    : track.decision === 'UNCERTAIN'
                      ? 'border-amber-400 bg-amber-500/10'
                      : track.status === 'analyzing'
                        ? 'border-cyan-400 bg-cyan-500/10'
                        : 'border-white/60 bg-white/5';

              const labelBg =
                track.decision === 'TAKE'
                  ? 'bg-emerald-600 text-white'
                  : track.decision === 'DO_NOT_TAKE'
                    ? 'bg-rose-700 text-white'
                    : track.decision === 'UNCERTAIN'
                      ? 'bg-amber-500 text-zinc-950'
                      : track.status === 'analyzing'
                        ? 'bg-cyan-700 text-white'
                        : 'bg-zinc-900/90 text-zinc-200';

              const decisionLabel =
                track.decision === 'TAKE'
                  ? 'TAKE'
                  : track.decision === 'UNCERTAIN'
                    ? 'UNCERTAIN'
                    : track.decision === 'DO_NOT_TAKE'
                      ? 'SKIP'
                      : null;

              return (
                <button
                  key={track.trackId}
                  type="button"
                  disabled={!track.report}
                  aria-label={
                    track.report
                      ? `Open report for ${track.shortLabel || track.trackId}`
                      : `${track.shortLabel || track.trackId} candidate`
                  }
                  onClick={() => {
                    if (track.report) {
                      onOpenReport(track.report);
                    }
                  }}
                  style={{
                    left: `${left}%`,
                    top: `${top}%`,
                    width: `${width}%`,
                    height: `${height}%`,
                  }}
                  className={`pointer-events-auto absolute border-2 rounded-xl transition-all duration-150 disabled:cursor-default ${colorClass}`}
                >
                  {/* Corner reticles */}

                  <span className="absolute -top-1 -left-1 w-3 h-3 border-t-2 border-l-2 border-current rounded-tl" />

                  <span className="absolute -top-1 -right-1 w-3 h-3 border-t-2 border-r-2 border-current rounded-tr" />

                  <span className="absolute -bottom-1 -left-1 w-3 h-3 border-b-2 border-l-2 border-current rounded-bl" />

                  <span className="absolute -bottom-1 -right-1 w-3 h-3 border-b-2 border-r-2 border-current rounded-br" />

                  {/* Candidate label */}

                  <span
                    className={`absolute -top-6 left-0 px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap shadow ${labelBg}`}
                  >
                    {track.shortLabel
                      ? `${track.shortLabel} · ${decisionLabel || (track.status === 'analyzing' ? 'ANALYZING' : 'CANDIDATE')}`
                      : track.status === 'analyzing'
                        ? `${track.trackId} · Analyzing`
                        : `${track.trackId} · Candidate`}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* CAMERA IDLE / ERROR / PERMISSION STATE */}

        {cameraState !== 'active' && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-6">

            <div className="max-w-md w-full rounded-2xl bg-[#0D1116]/95 border border-white/15 p-6 text-center space-y-4 backdrop-blur-md">

              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                <Camera className="w-7 h-7" />
              </div>

              <div className="space-y-1.5">

                <h2 className="text-xl font-display font-bold text-white">
                  {cameraState === 'denied'
                    ? 'Camera Permission Required'
                    : cameraState === 'error'
                      ? 'Camera Unavailable'
                      : 'Field Mineral Optical Scanner'}
                </h2>

                <p className="text-sm text-zinc-300 leading-relaxed">
                  {cameraError
                    ? cameraError
                    : cameraState === 'requesting'
                      ? 'Requesting camera and sensor permissions...'
                      : 'ROCK HUNTER AI uses your camera to detect visible surface rocks and evaluates candidates against rarity, value, and field findability.'}
                </p>
              </div>

              <p className="text-xs text-zinc-400">
                Standard smartphone optics inspect visible surface minerals only and cannot see underground deposits.
              </p>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">

                <button
                  type="button"
                  onClick={startScanning}
                  disabled={cameraState === 'requesting'}
                  aria-busy={cameraState === 'requesting'}
                  className="flex-1 min-h-[48px] rounded-xl bg-emerald-600 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-50 disabled:cursor-wait transition"
                >
                  <Play className="w-4 h-4" />

                  <span>
                    {cameraState === 'requesting'
                      ? 'Starting Camera...'
                      : 'Start Live Scan'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[48px] px-4 rounded-xl bg-white/5 border border-white/15 text-zinc-200 font-medium text-sm inline-flex items-center justify-center gap-2 hover:bg-white/10 transition"
                >
                  <Upload className="w-4 h-4" />

                  <span>Analyze Photo</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* BOTTOM HUD */}

        <div className="absolute bottom-0 inset-x-0 z-20 p-3 sm:p-5 space-y-2.5">

          {/* AI ERROR */}

          {aiError && (
            <div
              role="alert"
              className="max-w-3xl mx-auto rounded-xl bg-rose-950/90 border border-rose-500/40 px-3.5 py-2 text-xs text-rose-100 flex items-center justify-between gap-2"
            >
              <span className="break-words">
                {aiError}
              </span>

              <button
                type="button"
                onClick={() => setAiError(null)}
                className="text-rose-300 hover:text-white font-semibold shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* LATEST DISCOVERY CARD */}

          {latestReport && (
            <div className="max-w-3xl mx-auto rounded-2xl bg-[#0D1116]/90 backdrop-blur-md border border-white/15 px-4 py-3 flex items-center justify-between gap-3">

              <div className="flex items-center gap-3 min-w-0">

                {latestReport.thumbnailDataUrl && (
                  <img
                    src={latestReport.thumbnailDataUrl}
                    alt={`${latestReport.mineralName} specimen`}
                    className="w-12 h-12 rounded-xl object-cover border border-white/10 shrink-0"
                  />
                )}

                <div className="min-w-0">

                  <div className="text-sm font-display font-bold text-white truncate">
                    {latestReport.mineralName}{' '}

                    <span className="text-xs font-normal text-zinc-400">
                      · {latestReport.mineralFamily}
                    </span>
                  </div>

                  <div className="text-xs text-zinc-300 font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5">

                    <span>
                      Est.{' '}
                      {formatMoney(
                        safeEstimatedPrice,
                        settings.preferredCurrency,
                      )}{' '}
                      (Provisional)
                    </span>

                    <span aria-hidden="true">·</span>

                    <span>{rarityClassification}</span>

                    <span aria-hidden="true">·</span>

                    <span>{latestReport.confidence}% conf</span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenReport(latestReport)}
                className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
              >
                <FileSearch className="w-4 h-4 text-emerald-400" />

                <span>Report</span>
              </button>
            </div>
          )}

          {/* LIVE SENSOR TELEMETRY */}

          <div className="max-w-3xl mx-auto rounded-xl bg-[#0D1116]/85 backdrop-blur-md border border-white/10 px-3 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] font-mono-tabular text-zinc-300">

            {/* AI */}

            <div className="flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-emerald-400" />

              <span>
                AI: {aiStatus}

                {sensors.deviceHealth.thermalState !== 'Nominal'
                  ? ` (${sensors.deviceHealth.thermalState})`
                  : ''}
              </span>
            </div>

            {/* MAGNETOMETER */}

            <div className="flex items-center gap-1.5">

              <Magnet
                className={`w-3.5 h-3.5 ${
                  sensors.magnetometer.anomalyDetected
                    ? 'text-amber-400'
                    : sensors.magnetometer.status === 'active'
                      ? 'text-emerald-400'
                      : 'text-zinc-500'
                }`}
              />

              <span>
                Mag:{' '}

                {sensors.magnetometer.magnitudeUt !== null &&
                Number.isFinite(sensors.magnetometer.magnitudeUt)
                  ? `${sensors.magnetometer.magnitudeUt}µT`
                  : 'N/A'}
              </span>
            </div>

            {/* ACCELEROMETER */}

            <div className="flex items-center gap-1.5">

              <Activity
                className={`w-3.5 h-3.5 ${
                  sensors.accelerometer.status === 'active'
                    ? 'text-emerald-400'
                    : 'text-zinc-500'
                }`}
              />

              <span>
                Motion: {sensors.accelerometer.motionLevel}
              </span>
            </div>

            {/* GPS */}

            <div className="flex items-center gap-1.5">

              <MapPin
                className={`w-3.5 h-3.5 ${
                  sensors.gps.status === 'active'
                    ? 'text-emerald-400'
                    : 'text-zinc-500'
                }`}
              />

              <span>
                GPS: {gpsDisplay}
              </span>
            </div>

            {/* CAMERA RESOLUTION */}

            {cameraResolution && (
              <span className="hidden sm:inline text-zinc-400">
                {cameraResolution}
              </span>
            )}
          </div>

          {/* PRIMARY CONTROLS */}

          <div className="max-w-3xl mx-auto flex items-center gap-2.5">

            {isScanning ? (
              <button
                type="button"
                onClick={stopCamera}
                className="flex-1 min-h-[48px] rounded-xl bg-rose-700 hover:bg-rose-600 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition shadow-lg"
              >
                <Square className="w-4 h-4 fill-current" />

                <span>Stop Scan</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={startScanning}
                disabled={cameraState === 'requesting'}
                className="flex-1 min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50 disabled:cursor-wait transition shadow-lg"
              >
                <Play className="w-4 h-4 fill-current" />

                <span>
                  {cameraState === 'requesting'
                    ? 'Starting...'
                    : 'Start Scan'}
                </span>
              </button>
            )}

            {/* MANUAL TARGET SCAN */}

            {isScanning && cameraState === 'active' && (
              <button
                type="button"
                onClick={handleManualSnapshotScan}
                disabled={aiStatus === 'Analyzing'}
                className="min-h-[48px] px-4 rounded-xl bg-[#141A21] border border-white/15 text-zinc-100 text-sm font-medium hover:bg-white/10 disabled:opacity-50 transition whitespace-nowrap"
              >
                Scan Target
              </button>
            )}

            {/* PHOTO UPLOAD */}

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Upload rock photo for Dual-AI analysis"
              className="min-h-[48px] min-w-[48px] px-3 rounded-xl bg-[#141A21] border border-white/15 text-zinc-200 hover:bg-white/10 inline-flex items-center justify-center transition"
            >
              <Upload className="w-5 h-5" />
            </button>

            {/* DISCOVERY ALARM */}

            <button
              type="button"
              onClick={onToggleAlarm}
              aria-label={
                settings.alarmEnabled
                  ? 'Mute 5-beep alarm'
                  : 'Enable 5-beep alarm'
              }
              aria-pressed={settings.alarmEnabled}
              className={`min-h-[48px] min-w-[48px] px-3 rounded-xl border inline-flex items-center justify-center transition ${
                settings.alarmEnabled
                  ? 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300'
                  : 'bg-[#141A21] border-white/15 text-zinc-400'
              }`}
            >
              {settings.alarmEnabled ? (
                <Volume2 className="w-5 h-5" />
              ) : (
                <VolumeX className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* HIDDEN PHOTO INPUT */}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoUpload}
        className="hidden"
        aria-label="Select a mineral specimen photograph"
      />
    </div>
  );
};
