export type DecisionType = 'TAKE' | 'DO_NOT_TAKE' | 'UNCERTAIN';

export type NavSection =
  | 'scanner'
  | 'discoveries'
  | 'database'
  | 'map'
  | 'settings';

export type PropertyMethodTag =
  | 'Measured (Sensor)'
  | 'Visual Estimate'
  | 'Reference Database'
  | 'Unverified (Camera Only)';

export interface ThreeCriteriaEvaluation {
  criterionA_rarity: {
    passes: boolean;
    score: number;
    rarityClassification: string;
    geologicalRarity: string;
    occurrenceFrequency: string;
    specimenQualityRarity: string;
    collectibility: string;
    marketAvailability: string;
  };
  criterionB_marketValue: {
    passes: boolean;
    estimatedPriceUsd: number;
    priceRangeLowUsd: number;
    priceRangeHighUsd: number;
    currency: string;
    isProvisional: boolean;
    marketDataDate: string;
    marketSource: string;
    comparableSalesSummary: string;
    askingVsSoldNote: string;
    qualityAndClarityNotes: string;
    naturalVsSynthetic: string;
  };
  criterionC_findability: {
    passes: boolean;
    score: number;
    findabilityAssessment: string;
    regionalOccurrenceProbability: string;
    accessibleSurfaceExposure: boolean;
    fieldCollectorDiscoverable: boolean;
    localGeologicalContext: string;
  };
  allThreePassed: boolean;
  protectedOrHazardousWarning: string | null;
}

export interface CompleteMineralReport {
  id?: string;
  mineralName: string;
  scientificName: string;
  mineralFamily: string;
  decision: DecisionType;
  decisionHeadline: string;
  decisionReason: string;
  confidence: number;
  agreementStatus: 'Strong Consensus' | 'Moderate Consensus' | 'Model Disagreement' | 'Low Confidence';
  criteria: ThreeCriteriaEvaluation;
  properties: {
    chemicalFormula: string;
    chemicalComposition: string;
    chemicalSourceTag: PropertyMethodTag;
    mohsHardness: string;
    hardnessSourceTag: PropertyMethodTag;
    densityGcm3: string;
    densitySourceTag: PropertyMethodTag;
    crystalSystem: string;
    crystalHabit: string;
    streakColor: string;
    luster: string;
    transparency: string;
    magneticProperties: string;
    magneticMeasuredUt: number | null;
    magneticSourceTag: PropertyMethodTag;
    electricalConductivity: string;
    geologicalFormation: string;
    typicalEnvironments: string;
    commonLocations: string;
    industrialApplications: string;
    collectibleValueNotes: string;
    naturalOrSynthetic: string;
  };
  evidenceUsed: string[];
  uncertainties: string[];
  discoveryCoordinates: {
    latitude: number | null;
    longitude: number | null;
    altitudeMeters: number | null;
    accuracyMeters: number | null;
    capturedAt: string;
  };
  candidateSignature: string;
  thumbnailDataUrl?: string;
}

export interface BoundingBox {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
}

export interface TrackedCandidate {
  trackId: string;
  signature: string;
  box: BoundingBox;
  salienceScore: number;
  status: 'queued' | 'analyzing' | 'evaluated' | 'cooldown';
  decision?: DecisionType;
  shortLabel?: string;
  confidence?: number;
  report?: CompleteMineralReport;
  lastSeenAt: number;
  lastAnalyzedAt?: number;
}

export type SensorAvailability = 'active' | 'permission_required' | 'unavailable' | 'denied';

export interface SensorSnapshot {
  magnetometer: {
    status: SensorAvailability;
    magnitudeUt: number | null;
    baselineUt: number | null;
    deltaUt: number | null;
    anomalyDetected: boolean;
    note: string;
  };
  gyroscope: {
    status: SensorAvailability;
    alpha: number | null;
    beta: number | null;
    gamma: number | null;
    angularRateDegPerSec: number;
  };
  accelerometer: {
    status: SensorAvailability;
    magnitudeMs2: number | null;
    isStable: boolean;
    motionLevel: 'Steady' | 'Walking' | 'Shaking';
  };
  gps: {
    status: SensorAvailability;
    latitude: number | null;
    longitude: number | null;
    altitudeMeters: number | null;
    accuracyMeters: number | null;
    updatedAt: number | null;
  };
  barometer: {
    status: SensorAvailability;
    pressureHpa: number | null;
    relativeElevationDeltaM: number | null;
    note: string;
  };
  deviceHealth: {
    batteryLevelPct: number | null;
    isCharging: boolean | null;
    thermalState: 'Nominal' | 'Elevated' | 'Throttled';
    adaptiveIntervalMs: number;
  };
}

export interface SavedDiscovery {
  id: string | number;
  candidateSignature: string;
  mineralName: string;
  scientificName: string;
  mineralFamily: string;
  decision: DecisionType;
  rarityLevel: string;
  rarityScore: number;
  marketValueUsd: number;
  priceCurrency: string;
  priceProvisional: boolean;
  marketSource: string;
  marketDataDate: string;
  findabilityScore: number;
  confidence: number;
  latitude: number | null;
  longitude: number | null;
  altitudeMeters: number | null;
  locationLabel?: string | null;
  magneticReadingUt: number | null;
  thumbnailDataUrl?: string | null;
  report: CompleteMineralReport;
  discoveredAt: string;
  syncedToCloud?: boolean;
}

export interface RoutePoint {
  lat: number;
  lng: number;
  alt?: number | null;
  ts: number;
}

export interface ScanRoute {
  id: string | number;
  title: string;
  startedAt: string;
  endedAt?: string | null;
  points: RoutePoint[];
  distanceMeters: number;
}

export interface AppSettings {
  alarmEnabled: boolean;
  alarmVolume: number;
  scanIntervalMs: number;
  routeTrackingEnabled: boolean;
  batterySaverMode: boolean;
  preferredCurrency: 'USD' | 'EUR' | 'TRY' | 'GBP';
  highContrastSunlight: boolean;
}

export interface MineralReferenceEntry {
  id: string;
  name: string;
  scientificName: string;
  family: string;
  category:
    | 'Precious Gemstone'
    | 'Semi-Precious Gemstone'
    | 'Rare Mineral'
    | 'Metallic / Ore'
    | 'Crystal Specimen'
    | 'Meteorite'
    | 'Fossil / Organic'
    | 'Industrial Mineral'
    | 'Common Rock';
  chemicalFormula: string;
  mohsHardness: string;
  densityGcm3: string;
  crystalSystem: string;
  crystalHabit: string;
  streakColor: string;
  luster: string;
  transparency: string;
  magneticProperties: string;
  electricalConductivity: string;
  rarityTier: 'Ultra-Rare' | 'Very Rare' | 'Rare' | 'Uncommon' | 'Common' | 'Very Common';
  rarityScore: number;
  typicalSoldPriceUsd: number;
  priceRangeNote: string;
  marketSource: string;
  fieldFindabilityScore: number;
  qualifiesForTakeWhenAuthentic: boolean;
  geologicalFormation: string;
  typicalEnvironments: string;
  commonLocations: string;
  industrialApplications: string;
  protectedOrHazardNote?: string;
}
