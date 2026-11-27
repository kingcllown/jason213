
import 'dotenv/config';

import express, {
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type Response,
} from 'express';

import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  analyzeCandidateWithGemini,
  AiServiceConfigError,
} from './server/geminiAnalyzer.ts';

import { evaluateCandidateWithGroq } from './server/groqAnalyzer.ts';
import { buildUnifiedDecisionReport } from './server/decisionEngine.ts';

import {
  requireAuth,
  type AuthRequest,
} from './src/middleware/auth.ts';

import {
  createDiscoveryForUser,
  deleteDiscoveryForUser,
  deleteRouteForUser,
  getUserSettings,
  listDiscoveriesByUser,
  listRoutesByUser,
  saveRouteForUser,
  upsertUserSettings,
} from './src/db/discoveries.ts';

import { MINERAL_CATALOG } from './src/data/mineralCatalog.ts';

import type {
  CompleteMineralReport,
  RoutePoint,
} from './src/types/mineral.ts';

// ============================================================
// CONFIGURATION
// ============================================================

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

const isProduction = process.env.NODE_ENV === 'production';

const PORT = Number(process.env.PORT || 3000);

const AI_TIMEOUT_MS = 45_000;

const MAX_IMAGE_BASE64_LENGTH = 2_500_000;
const MAX_THUMBNAIL_LENGTH = 180_000;

const MAX_DISCOVERY_REPORT_LENGTH = 2_000_000;
const MAX_ROUTE_POINTS = 5_000;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 28;
const RATE_LIMIT_MAX_CLIENTS = 20_000;

const SUPPORTED_CURRENCIES = [
  'USD',
  'EUR',
  'TRY',
  'GBP',
] as const;

const ALLOWED_DECISIONS = [
  'TAKE',
  'UNCERTAIN',
  'DO_NOT_TAKE',
] as const;

type Currency = (typeof SUPPORTED_CURRENCIES)[number];

type Decision = (typeof ALLOWED_DECISIONS)[number];

type JsonObject = Record<string, unknown>;

const defaultSettings = {
  alarmEnabled: true,
  alarmVolume: 0.8,
  scanIntervalMs: 2200,
  routeTrackingEnabled: false,
  batterySaverMode: false,
  preferredCurrency: 'USD' as Currency,
};

if (
  !Number.isInteger(PORT) ||
  PORT < 1 ||
  PORT > 65535
) {
  throw new Error('PORT must be a valid TCP port between 1 and 65535.');
}

// ============================================================
// EXPRESS CONFIGURATION
// ============================================================

app.disable('x-powered-by');

// Trust only the configured number of reverse-proxy hops.
// Set TRUST_PROXY_HOPS=false when the application is directly exposed.
const trustProxySetting = process.env.TRUST_PROXY_HOPS;

if (trustProxySetting === 'false') {
  app.set('trust proxy', false);
} else if (
  trustProxySetting &&
  Number.isInteger(Number(trustProxySetting)) &&
  Number(trustProxySetting) >= 0
) {
  app.set('trust proxy', Number(trustProxySetting));
} else {
  // Appropriate for a deployment behind one trusted proxy.
  app.set('trust proxy', 1);
}

// Security-related HTTP headers.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  res.setHeader(
    'Permissions-Policy',
    'camera=(self), geolocation=(self), microphone=()',
  );

  next();
});

// JSON request parsing.
app.use(
  express.json({
    limit: '4mb',
    strict: true,
    type: 'application/json',
  }),
);

// Authenticated and user-specific API responses should not be cached.
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// ============================================================
// GENERAL HELPERS
// ============================================================

function isRecord(value: unknown): value is JsonObject {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  );
}

function readString(
  value: unknown,
  maxLength: number,
): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();

  if (!normalized || normalized.length > maxLength) {
    return null;
  }

  return normalized;
}

function readOptionalString(
  value: unknown,
  maxLength: number,
): string | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.trim();

  if (normalized.length > maxLength) {
    return undefined;
  }

  return normalized || null;
}

function readFiniteNumber(
  value: unknown,
  min: number,
  max: number,
): number | null {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    return null;
  }

  return value;
}

function readOptionalNumber(
  value: unknown,
  min: number,
  max: number,
): { valid: boolean; value: number | null } {
  if (value === undefined || value === null) {
    return {
      valid: true,
      value: null,
    };
  }

  const number = readFiniteNumber(value, min, max);

  return {
    valid: number !== null,
    value: number,
  };
}

function readNumberWithDefault(
  value: unknown,
  defaultValue: number,
): number | null {
  if (value === undefined) {
    return defaultValue;
  }

  if (
    typeof value !== 'number' ||
    !Number.isFinite(value)
  ) {
    return null;
  }

  return value;
}

function isValidDate(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 50
  ) {
    return false;
  }

  const timestamp = Date.parse(value);

  return Number.isFinite(timestamp);
}

function toIsoString(value: unknown): string {
  const date =
    value instanceof Date
      ? value
      : new Date(String(value));

  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : new Date(0).toISOString();
}

function getTodayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function getUserId(
  req: AuthRequest,
  res: Response,
): string | null {
  const uid = req.user?.uid;

  if (typeof uid !== 'string' || !uid.trim()) {
    res.status(401).json({
      error: 'Authentication required.',
    });

    return null;
  }

  return uid;
}

function sendInternalError(
  res: Response,
  context: string,
  fallbackMessage: string,
): void {
  console.error(`[ROCK HUNTER] ${context}`);

  res.status(500).json({
    error: fallbackMessage,
  });
}

// ============================================================
// IMAGE VALIDATION
// ============================================================

function detectImageMime(
  buffer: Buffer,
): string | null {
  // JPEG
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }

  // PNG
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(
      Buffer.from([
        0x89,
        0x50,
        0x4e,
        0x47,
        0x0d,
        0x0a,
        0x1a,
        0x0a,
      ]),
    )
  ) {
    return 'image/png';
  }

  // WebP
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

type ImageValidationResult =
  | {
      valid: true;
      base64: string;
      mimeType: string;
    }
  | {
      valid: false;
      status: number;
      error: string;
    };

function validateCandidateImage(
  value: unknown,
  requestedMimeType: unknown,
): ImageValidationResult {
  if (
    typeof value !== 'string' ||
    value.length < 100
  ) {
    return {
      valid: false,
      status: 400,
      error: 'A valid base64 candidate image is required.',
    };
  }

  if (value.length > MAX_IMAGE_BASE64_LENGTH) {
    return {
      valid: false,
      status: 413,
      error: 'Candidate image exceeds the maximum allowed size.',
    };
  }

  // Accept only raw base64, not arbitrary data URLs.
  if (
    value.length % 4 === 1 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  ) {
    return {
      valid: false,
      status: 400,
      error: 'Invalid base64 image encoding.',
    };
  }

  const buffer = Buffer.from(value, 'base64');

  if (!buffer.length) {
    return {
      valid: false,
      status: 400,
      error: 'Empty image payload.',
    };
  }

  // Reject malformed or non-canonical base64.
  const canonicalBase64 = buffer
    .toString('base64')
    .replace(/=+$/, '');

  if (
    canonicalBase64 !== value.replace(/=+$/, '')
  ) {
    return {
      valid: false,
      status: 400,
      error: 'Malformed image encoding.',
    };
  }

  const detectedMime = detectImageMime(buffer);

  if (!detectedMime) {
    return {
      valid: false,
      status: 415,
      error: 'Unsupported or invalid image format.',
    };
  }

  const supportedMimeTypes = [
    'image/jpeg',
    'image/png',
    'image/webp',
  ];

  if (
    requestedMimeType !== undefined &&
    requestedMimeType !== null &&
    (
      typeof requestedMimeType !== 'string' ||
      !supportedMimeTypes.includes(requestedMimeType)
    )
  ) {
    return {
      valid: false,
      status: 415,
      error: 'Unsupported image MIME type.',
    };
  }

  if (
    typeof requestedMimeType === 'string' &&
    requestedMimeType !== detectedMime
  ) {
    return {
      valid: false,
      status: 415,
      error: 'Image MIME type does not match its actual file format.',
    };
  }

  return {
    valid: true,
    base64: value,
    mimeType: detectedMime,
  };
}

function sanitizeThumbnail(
  value: unknown,
): string | undefined {
  if (
    typeof value !== 'string' ||
    value.length > MAX_THUMBNAIL_LENGTH
  ) {
    return undefined;
  }

  const match = value.match(
    /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/,
  );

  if (!match) {
    return undefined;
  }

  const mimeType = match[1];
  const base64 = match[2];

  const buffer = Buffer.from(base64, 'base64');

  if (
    !buffer.length ||
    detectImageMime(buffer) !== mimeType
  ) {
    return undefined;
  }

  return value;
}

// ============================================================
// SENSOR CONTEXT VALIDATION
// ============================================================

function sanitizeSensorContext(
  value: unknown,
) {
  const context = isRecord(value) ? value : {};

  const magnetic = readOptionalNumber(
    context.magneticUt,
    -1_000_000,
    1_000_000,
  );

  const latitude = readOptionalNumber(
    context.latitude,
    -90,
    90,
  );

  const longitude = readOptionalNumber(
    context.longitude,
    -180,
    180,
  );

  const altitude = readOptionalNumber(
    context.altitudeMeters,
    -12_000,
    100_000,
  );

  const accuracy = readOptionalNumber(
    context.accuracyMeters,
    0,
    10_000_000,
  );

  const latitudeLongitudeValid =
    latitude.valid &&
    longitude.valid &&
    (
      (latitude.value === null && longitude.value === null) ||
      (latitude.value !== null && longitude.value !== null)
    );

  return {
    magneticUt: magnetic.value,

    magneticAnomaly:
      typeof context.magneticAnomaly === 'boolean'
        ? context.magneticAnomaly
        : false,

    latitude:
      latitudeLongitudeValid
        ? latitude.value
        : null,

    longitude:
      latitudeLongitudeValid
        ? longitude.value
        : null,

    altitudeMeters: altitude.value,
    accuracyMeters: accuracy.value,

    motionLevel:
      typeof context.motionLevel === 'string'
        ? context.motionLevel.slice(0, 32)
        : 'Steady',
  };
}

// ============================================================
// AI RATE LIMITER
// ============================================================

interface RateBucket {
  timestamps: number[];
  lastSeen: number;
}

const rateBuckets = new Map<string, RateBucket>();

let rateLimitOperations = 0;

function cleanupRateBuckets(now: number): void {
  for (const [key, bucket] of rateBuckets.entries()) {
    if (now - bucket.lastSeen > RATE_LIMIT_WINDOW_MS) {
      rateBuckets.delete(key);
    }
  }
}

function rateLimitAi(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const now = Date.now();

  const ip =
    req.ip ||
    req.socket.remoteAddress ||
    'unknown';

  let bucket = rateBuckets.get(ip);

  if (!bucket) {
    if (rateBuckets.size >= RATE_LIMIT_MAX_CLIENTS) {
      cleanupRateBuckets(now);
    }

    if (rateBuckets.size >= RATE_LIMIT_MAX_CLIENTS) {
      res.status(503).json({
        error: 'AI service is temporarily busy. Please retry shortly.',
      });

      return;
    }

    bucket = {
      timestamps: [],
      lastSeen: now,
    };

    rateBuckets.set(ip, bucket);
  }

  bucket.timestamps = bucket.timestamps.filter(
    (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
  );

  bucket.lastSeen = now;

  if (bucket.timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = bucket.timestamps[0];

    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(
        (oldest + RATE_LIMIT_WINDOW_MS - now) / 1000,
      ),
    );

    res.setHeader(
      'Retry-After',
      String(retryAfterSeconds),
    );

    res.status(429).json({
      error: 'AI scan rate limit reached. Please retry later.',
      retryAfterSeconds,
    });

    return;
  }

  bucket.timestamps.push(now);

  rateLimitOperations += 1;

  // Periodic cleanup prevents abandoned IP entries from accumulating.
  if (rateLimitOperations % 512 === 0) {
    cleanupRateBuckets(now);
  }

  next();
}

// ============================================================
// HEALTH & READINESS
// ============================================================

app.get('/api/health', (_req, res) => {
  const geminiConfigured =
    Boolean(process.env.GEMINI_API_KEY) &&
    process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY';

  const groqConfigured =
    Boolean(process.env.GROQ_API_KEY) &&
    process.env.GROQ_API_KEY !== 'MY_GROQ_API_KEY';

  const databaseConfigured = Boolean(
    process.env.SQL_HOST &&
    process.env.SQL_DB_NAME,
  );

  res.json({
    status: 'ok',

    timestamp: new Date().toISOString(),

    environment: isProduction
      ? 'production'
      : 'development',

    aiPipeline: {
      geminiReady: geminiConfigured,
      groqReady: groqConfigured,
      dualAiReady:
        geminiConfigured && groqConfigured,
    },

    databaseConfigured,
  });
});

// ============================================================
// DUAL-AI MINERAL ANALYSIS
// Gemini -> Groq -> Unified Decision Engine
// ============================================================

app.post(
  '/api/analyze-candidate',
  rateLimitAi,
  async (req, res) => {
    const controller = new AbortController();

    let clientDisconnected = false;
    let timedOut = false;

    const abortOnDisconnect = () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        controller.abort();
      }
    };

    req.once('aborted', abortOnDisconnect);
    res.once('close', abortOnDisconnect);

    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, AI_TIMEOUT_MS);

    timeout.unref();

    try {
      if (!isRecord(req.body)) {
        return res.status(400).json({
          error: 'Invalid request body.',
        });
      }

      const body = req.body;

      // Validate actual image bytes rather than trusting MIME headers.
      const image = validateCandidateImage(
        body.imageBase64,
        body.mimeType,
      );

      if (!image.valid) {
        return res.status(image.status).json({
          error: image.error,
        });
      }

      const candidateSignature =
        typeof body.candidateSignature === 'string' &&
        body.candidateSignature.trim().length > 0
          ? body.candidateSignature.trim().slice(0, 128)
          : `sig-${Date.now()}`;

      const sensorContext = sanitizeSensorContext(
        body.sensorContext,
      );

      const thumbnailDataUrl = sanitizeThumbnail(
        body.thumbnailDataUrl,
      );

      // Stage 1: Gemini image analysis.
      const geminiResult =
        await analyzeCandidateWithGemini({
          imageBase64: image.base64,
          mimeType: image.mimeType,
          sensorContext,
          signal: controller.signal,
        });

      if (controller.signal.aborted) {
        return;
      }

      // Stage 2: Independent Groq evaluation.
      const groqResult =
        await evaluateCandidateWithGroq({
          imageBase64: image.base64,
          mimeType: image.mimeType,
          geminiAnalysis: geminiResult,
          sensorContext,
          signal: controller.signal,
        });

      if (controller.signal.aborted) {
        return;
      }

      // Stage 3: Conservative unified decision.
      const report = buildUnifiedDecisionReport({
        gemini: geminiResult,
        groq: groqResult,
        candidateSignature,
        thumbnailDataUrl,
        sensorContext,
      });

      if (
        !clientDisconnected &&
        !res.destroyed
      ) {
        res.status(200).json({
          report,
        });
      }
    } catch (error) {
      if (clientDisconnected || res.destroyed) {
        return;
      }

      if (timedOut) {
        return res.status(504).json({
          error: 'AI analysis timed out. Please try again.',
          code: 'AI_TIMEOUT',
        });
      }

      if (controller.signal.aborted) {
        return;
      }

      if (error instanceof AiServiceConfigError) {
        console.error(
          '[ROCK HUNTER] AI configuration error:',
          error.message,
        );

        return res.status(503).json({
          error: 'AI services are not properly configured.',
          code: 'AI_KEY_MISSING',
        });
      }

      console.error(
        '[ROCK HUNTER] Dual-AI analysis failed:',
        error,
      );

      return res.status(502).json({
        error: 'AI provider request failed. Please try again.',
        code: 'AI_UPSTREAM_ERROR',
      });
    } finally {
      clearTimeout(timeout);

      req.off('aborted', abortOnDisconnect);
      res.off('close', abortOnDisconnect);
    }
  },
);

// ============================================================
// MINERAL REFERENCE CATALOG
// ============================================================

app.get('/api/minerals', (req, res) => {
  const q =
    typeof req.query.q === 'string'
      ? req.query.q.trim().toLowerCase()
      : '';

  const category =
    typeof req.query.category === 'string'
      ? req.query.category.trim()
      : '';

  if (q.length > 120 || category.length > 100) {
    return res.status(400).json({
      error: 'Search parameters exceed the allowed length.',
    });
  }

  const filtered = MINERAL_CATALOG.filter((item) => {
    const matchesQuery =
      !q ||
      String(item.name ?? '').toLowerCase().includes(q) ||
      String(item.scientificName ?? '').toLowerCase().includes(q) ||
      String(item.family ?? '').toLowerCase().includes(q) ||
      String(item.chemicalFormula ?? '').toLowerCase().includes(q) ||
      String(item.commonLocations ?? '').toLowerCase().includes(q);

    const matchesCategory =
      !category ||
      category === 'All' ||
      item.category === category;

    return matchesQuery && matchesCategory;
  });

  res.setHeader(
    'Cache-Control',
    'public, max-age=300, stale-while-revalidate=60',
  );

  res.json({
    minerals: filtered,
    count: filtered.length,
  });
});

// ============================================================
// DISCOVERIES: GET
// ============================================================

app.get(
  '/api/discoveries',
  requireAuth,
  async (req: AuthRequest, res) => {
    const uid = getUserId(req, res);

    if (!uid) return;

    try {
      const rows = await listDiscoveriesByUser(uid);

      res.json({
        discoveries: rows.map((row) => ({
          id: row.id,

          candidateSignature: row.candidateSignature,

          mineralName: row.mineralName,
          scientificName: row.scientificName || '',
          mineralFamily: row.mineralFamily,

          decision: row.decision,

          rarityLevel: row.rarityLevel,
          rarityScore: row.rarityScore,

          marketValueUsd: row.marketValueUsd,
          priceCurrency: row.priceCurrency,
          priceProvisional: row.priceProvisional,

          marketSource: row.marketSource,
          marketDataDate: row.marketDataDate,

          findabilityScore: row.findabilityScore,
          confidence: row.confidence,

          latitude: row.latitude,
          longitude: row.longitude,
          altitudeMeters: row.altitudeMeters,
          locationLabel: row.locationLabel,

          magneticReadingUt: row.magneticReadingUt,

          thumbnailDataUrl: row.thumbnailDataUrl,

          report: row.reportJson,

          discoveredAt: toIsoString(row.discoveredAt),

          syncedToCloud: true,
        })),

        count: rows.length,
      });
    } catch (error) {
      console.error(
        '[ROCK HUNTER] Failed to load discoveries:',
        error,
      );

      res.status(500).json({
        error: 'Failed to fetch discoveries.',
      });
    }
  },
);

// ============================================================
// DISCOVERIES: CREATE
// ============================================================

app.post(
  '/api/discoveries',
  requireAuth,
  async (req: AuthRequest, res) => {
    const uid = getUserId(req, res);

    if (!uid) return;

    try {
      if (!isRecord(req.body)) {
        return res.status(400).json({
          error: 'Invalid discovery payload.',
        });
      }

      const body = req.body;

      const mineralName = readString(
        body.mineralName,
        160,
      );

      if (!mineralName) {
        return res.status(400).json({
          error: 'A valid mineral name is required.',
        });
      }

      if (!isRecord(body.report)) {
        return res.status(400).json({
          error: 'A valid mineral report is required.',
        });
      }

      const serializedReport = JSON.stringify(body.report);

      if (
        serializedReport.length >
        MAX_DISCOVERY_REPORT_LENGTH
      ) {
        return res.status(413).json({
          error: 'Mineral report exceeds the maximum allowed size.',
        });
      }

      const decision =
        body.decision === undefined
          ? 'UNCERTAIN'
          : body.decision;

      if (
        typeof decision !== 'string' ||
        !ALLOWED_DECISIONS.includes(decision as Decision)
      ) {
        return res.status(400).json({
          error: 'Invalid mineral decision.',
        });
      }

      const rarityScore = readNumberWithDefault(
        body.rarityScore,
        0,
      );

      const marketValueUsd = readNumberWithDefault(
        body.marketValueUsd,
        0,
      );

      const findabilityScore = readNumberWithDefault(
        body.findabilityScore,
        0,
      );

      const confidence = readNumberWithDefault(
        body.confidence,
        0,
      );

      if (
        rarityScore === null ||
        rarityScore < 0 ||
        rarityScore > 100 ||
        marketValueUsd === null ||
        marketValueUsd < 0 ||
        marketValueUsd > 1_000_000_000_000 ||
        findabilityScore === null ||
        findabilityScore < 0 ||
        findabilityScore > 100 ||
        confidence === null ||
        confidence < 0 ||
        confidence > 100
      ) {
        return res.status(400).json({
          error: 'Invalid rarity, valuation, findability, or confidence values.',
        });
      }

      const latitude = readOptionalNumber(
        body.latitude,
        -90,
        90,
      );

      const longitude = readOptionalNumber(
        body.longitude,
        -180,
        180,
      );

      const altitudeMeters = readOptionalNumber(
        body.altitudeMeters,
        -12_000,
        100_000,
      );

      const magneticReadingUt = readOptionalNumber(
        body.magneticReadingUt,
        -1_000_000,
        1_000_000,
      );

      if (
        !latitude.valid ||
        !longitude.valid ||
        !altitudeMeters.valid ||
        !magneticReadingUt.valid
      ) {
        return res.status(400).json({
          error: 'Invalid geographic or sensor values.',
        });
      }

      if (
        (latitude.value === null) !==
        (longitude.value === null)
      ) {
        return res.status(400).json({
          error: 'Latitude and longitude must be supplied together.',
        });
      }

      const scientificName = readOptionalString(
        body.scientificName,
        200,
      );

      const mineralFamily =
        body.mineralFamily === undefined
          ? 'Unknown'
          : readString(body.mineralFamily, 120);

      const rarityLevel =
        body.rarityLevel === undefined
          ? 'Unknown'
          : readString(body.rarityLevel, 80);

      const locationLabel = readOptionalString(
        body.locationLabel,
        200,
      );

      const marketSource =
        body.marketSource === undefined
          ? 'Reference'
          : readString(body.marketSource, 200);

      const priceCurrency =
        body.priceCurrency === undefined
          ? 'USD'
          : body.priceCurrency;

      if (
        scientificName === undefined ||
        locationLabel === undefined ||
        !mineralFamily ||
        !rarityLevel ||
        !marketSource ||
        typeof priceCurrency !== 'string' ||
        !SUPPORTED_CURRENCIES.includes(priceCurrency as Currency)
      ) {
        return res.status(400).json({
          error: 'Invalid discovery metadata.',
        });
      }

      const priceProvisional =
        body.priceProvisional === undefined
          ? true
          : body.priceProvisional;

      if (typeof priceProvisional !== 'boolean') {
        return res.status(400).json({
          error: 'Invalid price provisional status.',
        });
      }

      let marketDataDate = getTodayUtc();

      if (body.marketDataDate !== undefined) {
        if (
          typeof body.marketDataDate !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(body.marketDataDate) ||
          !isValidDate(body.marketDataDate) ||
          new Date(body.marketDataDate).toISOString().slice(0, 10) !==
            body.marketDataDate
        ) {
          return res.status(400).json({
            error: 'Invalid market data date.',
          });
        }

        marketDataDate = body.marketDataDate;
      }

      const candidateSignature =
        typeof body.candidateSignature === 'string' &&
        body.candidateSignature.trim()
          ? body.candidateSignature.trim().slice(0, 128)
          : `sig-${Date.now()}`;

      const thumbnailDataUrl =
        sanitizeThumbnail(body.thumbnailDataUrl) ?? null;

      const report =
        body.report as unknown as CompleteMineralReport;

      const result = await createDiscoveryForUser(uid, {
        candidateSignature,

        mineralName,
        scientificName,
        mineralFamily,

        decision: decision as Decision,

        rarityLevel,
        rarityScore,

        marketValueUsd,
        priceCurrency: priceCurrency as Currency,
        priceProvisional,

        marketSource,
        marketDataDate,

        findabilityScore,
        confidence,

        latitude: latitude.value,
        longitude: longitude.value,
        altitudeMeters: altitudeMeters.value,

        locationLabel,
        magneticReadingUt: magneticReadingUt.value,

        thumbnailDataUrl,

        report,
      });

      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (error) {
      sendInternalError(
        res,
        'Failed to save discovery.',
        'Failed to save discovery.',
      );
    }
  },
);

// ============================================================
// DISCOVERIES: DELETE
// ============================================================

app.delete(
  '/api/discoveries/:id',
  requireAuth,
  async (req: AuthRequest, res) => {
    const uid = getUserId(req, res);

    if (!uid) return;

    const id = Number(req.params.id);

    if (
      !Number.isSafeInteger(id) ||
      id <= 0
    ) {
      return res.status(400).json({
        error: 'Invalid discovery ID.',
      });
    }

    try {
      const deleted = await deleteDiscoveryForUser(uid, id);

      if (!deleted) {
        return res.status(404).json({
          error: 'Discovery not found.',
        });
      }

      res.json({
        deleted: true,
        id,
      });
    } catch (error) {
      sendInternalError(
        res,
        'Failed to delete discovery.',
        'Failed to delete discovery.',
      );
    }
  },
);

// ============================================================
// ROUTE POINT VALIDATION
// ============================================================

function validateRoutePoint(
  value: unknown,
): RoutePoint | null {
  if (!isRecord(value)) {
    return null;
  }

  const lat = readFiniteNumber(
    value.lat,
    -90,
    90,
  );

  const lng = readFiniteNumber(
    value.lng,
    -180,
    180,
  );

  const ts = readFiniteNumber(
    value.ts,
    1,
    Number.MAX_SAFE_INTEGER,
  );

  const alt = readOptionalNumber(
    value.alt,
    -12_000,
    100_000,
  );

  if (
    lat === null ||
    lng === null ||
    ts === null ||
    !alt.valid
  ) {
    return null;
  }

  return {
    lat,
    lng,
    alt: alt.value,
    ts,
  };
}

// ============================================================
// ROUTES: GET
// ============================================================

app.get(
  '/api/routes',
  requireAuth,
  async (req: AuthRequest, res) => {
    const uid = getUserId(req, res);

    if (!uid) return;

    try {
      const rows = await listRoutesByUser(uid);

      res.json({
        routes: rows.map((row) => ({
          id: row.id,
          title: row.title,

          startedAt: toIsoString(row.startedAt),

          endedAt: row.endedAt
            ? toIsoString(row.endedAt)
            : null,

          points: row.pointsJson,

          distanceMeters: row.distanceMeters,
        })),

        count: rows.length,
      });
    } catch (error) {
      console.error(
        '[ROCK HUNTER] Failed to load routes:',
        error,
      );

      res.status(500).json({
        error: 'Failed to fetch scan routes.',
      });
    }
  },
);

// ============================================================
// ROUTES: CREATE
// ============================================================

app.post(
  '/api/routes',
  requireAuth,
  async (req: AuthRequest, res) => {
    const uid = getUserId(req, res);

    if (!uid) return;

    try {
      if (!isRecord(req.body)) {
        return res.status(400).json({
          error: 'Invalid route payload.',
        });
      }

      const body = req.body;

      if (
        !Array.isArray(body.points) ||
        body.points.length === 0 ||
        body.points.length > MAX_ROUTE_POINTS
      ) {
        return res.status(400).json({
          error: `Route must contain between 1 and ${MAX_ROUTE_POINTS} points.`,
        });
      }

      const points: RoutePoint[] = [];

      for (const rawPoint of body.points) {
        const point = validateRoutePoint(rawPoint);

        if (!point) {
          return res.status(400).json({
            error: 'Route contains invalid coordinates or timestamps.',
          });
        }

        points.push(point);
      }

      const title =
        body.title === undefined
          ? 'Field Survey Route'
          : readString(body.title, 120);

      if (!title) {
        return res.status(400).json({
          error: 'Invalid route title.',
        });
      }

      const startedAt =
        body.startedAt === undefined
          ? new Date().toISOString()
          : body.startedAt;

      if (!isValidDate(startedAt)) {
        return res.status(400).json({
          error: 'Invalid route start date.',
        });
      }

      let endedAt: string | null = null;

      if (
        body.endedAt !== undefined &&
        body.endedAt !== null
      ) {
        if (!isValidDate(body.endedAt)) {
          return res.status(400).json({
            error: 'Invalid route end date.',
          });
        }

        if (
          Date.parse(body.endedAt) <
          Date.parse(startedAt)
        ) {
          return res.status(400).json({
            error: 'Route end date cannot precede its start date.',
          });
        }

        endedAt = body.endedAt;
      }

      const distanceMeters = readNumberWithDefault(
        body.distanceMeters,
        0,
      );

      if (
        distanceMeters === null ||
        distanceMeters < 0 ||
        distanceMeters > 1_000_000_000
      ) {
        return res.status(400).json({
          error: 'Invalid route distance.',
        });
      }

      const created = await saveRouteForUser(uid, {
        title,
        startedAt,
        endedAt,
        points,
        distanceMeters,
      });

      res.status(201).json({
        route: created,
      });
    } catch (error) {
      sendInternalError(
        res,
        'Failed to save route.',
        'Failed to save scan route.',
      );
    }
  },
);

// ============================================================
// ROUTES: DELETE
// ============================================================

app.delete(
  '/api/routes/:id',
  requireAuth,
  async (req: AuthRequest, res) => {
    const uid = getUserId(req, res);

    if (!uid) return;

    const id = Number(req.params.id);

    if (
      !Number.isSafeInteger(id) ||
      id <= 0
    ) {
      return res.status(400).json({
        error: 'Invalid route ID.',
      });
    }

    try {
      const deleted = await deleteRouteForUser(uid, id);

      if (!deleted) {
        return res.status(404).json({
          error: 'Route not found.',
        });
      }

      res.json({
        deleted: true,
        id,
      });
    } catch (error) {
      sendInternalError(
        res,
        'Failed to delete route.',
        'Failed to delete scan route.',
      );
    }
  },
);

// ============================================================
// SETTINGS: GET
// ============================================================

app.get(
  '/api/settings',
  requireAuth,
  async (req: AuthRequest, res) => {
    const uid = getUserId(req, res);

    if (!uid) return;

    try {
      const settings = await getUserSettings(uid);

      res.json({
        settings,
      });
    } catch (error) {
      console.error(
        '[ROCK HUNTER] Failed to load settings:',
        error,
      );

      res.status(500).json({
        error: 'Failed to fetch settings.',
      });
    }
  },
);

// ============================================================
// SETTINGS: UPDATE
// ============================================================

app.put(
  '/api/settings',
  requireAuth,
  async (req: AuthRequest, res) => {
    const uid = getUserId(req, res);

    if (!uid) return;

    try {
      if (!isRecord(req.body)) {
        return res.status(400).json({
          error: 'Invalid settings payload.',
        });
      }

      const body = req.body;

      const alarmEnabled =
        body.alarmEnabled ?? defaultSettings.alarmEnabled;

      const routeTrackingEnabled =
        body.routeTrackingEnabled ??
        defaultSettings.routeTrackingEnabled;

      const batterySaverMode =
        body.batterySaverMode ??
        defaultSettings.batterySaverMode;

      if (
        typeof alarmEnabled !== 'boolean' ||
        typeof routeTrackingEnabled !== 'boolean' ||
        typeof batterySaverMode !== 'boolean'
      ) {
        return res.status(400).json({
          error: 'Boolean settings contain invalid values.',
        });
      }

      const alarmVolume = readNumberWithDefault(
        body.alarmVolume,
        defaultSettings.alarmVolume,
      );

      const scanIntervalMs = readNumberWithDefault(
        body.scanIntervalMs,
        defaultSettings.scanIntervalMs,
      );

      if (
        alarmVolume === null ||
        alarmVolume < 0 ||
        alarmVolume > 1 ||
        scanIntervalMs === null ||
        scanIntervalMs < 0
      ) {
        return res.status(400).json({
          error: 'Invalid alarm volume or scanning interval.',
        });
      }

      const currency =
        body.preferredCurrency ??
        defaultSettings.preferredCurrency;

      if (
        typeof currency !== 'string' ||
        !SUPPORTED_CURRENCIES.includes(currency as Currency)
      ) {
        return res.status(400).json({
          error: 'Unsupported preferred currency.',
        });
      }

      const saved = await upsertUserSettings(uid, {
        alarmEnabled,

        alarmVolume,

        scanIntervalMs: Math.max(
          1000,
          Math.min(10_000, Math.round(scanIntervalMs)),
        ),

        routeTrackingEnabled,

        batterySaverMode,

        preferredCurrency: currency as Currency,
      });

      res.json({
        settings: saved,
      });
    } catch (error) {
      sendInternalError(
        res,
        'Failed to save settings.',
        'Failed to save settings.',
      );
    }
  },
);

// ============================================================
// API 404 HANDLER
// ============================================================

app.use('/api', (req, res) => {
  res.status(404).json({
    error: 'API endpoint not found.',
    path: req.path,
  });
});

// ============================================================
// SPA & VITE
// ============================================================

async function startServer(): Promise<void> {
  let closeVite: (() => Promise<void>) | undefined;

  if (!isProduction) {
    const { createServer: createViteServer } =
      await import('vite');

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
      },
      appType: 'spa',
    });

    closeVite = () => vite.close();

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');

    if (existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          index: false,
          fallthrough: true,
          etag: true,
          maxAge: '1h',

          setHeaders(res, filePath) {
            if (filePath.endsWith('.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        }),
      );

      // Express 4 and Express 5 compatible SPA fallback.
      app.get(/.*/, (req, res, next) => {
        if (req.path.startsWith('/api')) {
          return next();
        }

        res.sendFile(
          path.join(distPath, 'index.html'),
          (error) => {
            if (error) {
              next(error);
            }
          },
        );
      });
    } else {
      console.error(
        `[ROCK HUNTER] Production build directory not found: ${distPath}`,
      );
    }
  }

  // General 404 handler.
  app.use((_req, res) => {
    res.status(404).json({
      error: 'Resource not found.',
    });
  });

  // ==========================================================
  // GLOBAL ERROR HANDLER
  // ==========================================================

  const errorHandler: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    _next,
  ) => {
    if (res.headersSent) {
      return;
    }

    const parserError = error as {
      type?: string;
      status?: number;
    };

    if (parserError.type === 'entity.too.large') {
      res.status(413).json({
        error: 'Request body exceeds the maximum allowed size.',
      });

      return;
    }

    if (
      error instanceof SyntaxError &&
      parserError.status === 400
    ) {
      res.status(400).json({
        error: 'Malformed JSON request body.',
      });

      return;
    }

    console.error(
      '[ROCK HUNTER] Unhandled Express error:',
      error,
    );

    res.status(500).json({
      error: 'An unexpected server error occurred.',
    });
  };

  app.use(errorHandler);

  // ==========================================================
  // HTTP SERVER
  // ==========================================================

  const server = app.listen(
    PORT,
    '0.0.0.0',
    () => {
      console.log(
        `[ROCK HUNTER] Server running on port ${PORT}`,
      );

      console.log(
        `[ROCK HUNTER] Environment: ${
          isProduction ? 'production' : 'development'
        }`,
      );
    },
  );

  // ==========================================================
  // GRACEFUL SHUTDOWN
  // ==========================================================

  let shuttingDown = false;

  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;

    console.log(
      `[ROCK HUNTER] ${signal} received. Shutting down gracefully.`,
    );

    const forceCloseTimer = setTimeout(() => {
      server.closeAllConnections();
    }, 10_000);

    forceCloseTimer.unref();

    server.close(async (error) => {
      clearTimeout(forceCloseTimer);

      try {
        await closeVite?.();
      } catch (viteError) {
        console.error(
          '[ROCK HUNTER] Vite shutdown failed:',
          viteError,
        );
      }

      if (error) {
        console.error(
          '[ROCK HUNTER] HTTP server shutdown failed:',
          error,
        );

        process.exitCode = 1;
        return;
      }

      console.log(
        '[ROCK HUNTER] Server shutdown completed.',
      );
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

// ============================================================
// START APPLICATION
// ============================================================

startServer().catch((error: unknown) => {
  console.error(
    '[ROCK HUNTER] Failed to start server:',
    error,
  );

  process.exitCode = 1;
});
