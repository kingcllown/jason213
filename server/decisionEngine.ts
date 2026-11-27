import { MINERAL_CATALOG, MINERAL_SYNONYMS } from '../src/data/mineralCatalog.ts';
import type {
  CompleteMineralReport,
  DecisionType,
  MineralReferenceEntry,
} from '../src/types/mineral.ts';
import type { GeminiMineralAnalysis } from './geminiAnalyzer.ts';
import type { GroqMineralAssessment } from './groqAnalyzer.ts';

function normalizeName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return MINERAL_SYNONYMS[cleaned] ?? cleaned;
}

function findCatalogReference(nameA: string, nameB: string): MineralReferenceEntry | undefined {
  const normA = normalizeName(nameA);
  const normB = normalizeName(nameB);
  return MINERAL_CATALOG.find((entry) => {
    const entryNorm = normalizeName(entry.name);
    const sciNorm = normalizeName(entry.scientificName);
    return (
      entryNorm === normA ||
      entryNorm === normB ||
      sciNorm === normA ||
      normA.includes(entryNorm) ||
      entryNorm.includes(normA) ||
      normB.includes(entryNorm)
    );
  });
}

function checkModelAgreement(
  gemini: GeminiMineralAnalysis,
  groq: GroqMineralAssessment
): { agrees: boolean; status: CompleteMineralReport['agreementStatus'] } {
  const normG = normalizeName(gemini.primaryCandidateName);
  const normQ = normalizeName(groq.suggestedMineralName);
  const famG = gemini.mineralFamily.toLowerCase().trim();
  const famQ = groq.mineralFamily.toLowerCase().trim();

  const exactOrPartialNameMatch =
    normG === normQ || normG.includes(normQ) || normQ.includes(normG);
  const familyMatch =
    famG === famQ || famG.includes(famQ) || famQ.includes(famG);

  const combinedConfidence = Math.round((gemini.visualConfidence + groq.confidence) / 2);

  if (!groq.agreesWithVisualEvidence || (!exactOrPartialNameMatch && !familyMatch)) {
    return { agrees: false, status: 'Model Disagreement' };
  }
  if (combinedConfidence < 62) {
    return { agrees: false, status: 'Low Confidence' };
  }
  if (exactOrPartialNameMatch && combinedConfidence >= 72) {
    return { agrees: true, status: 'Strong Consensus' };
  }
  return { agrees: exactOrPartialNameMatch || familyMatch, status: 'Moderate Consensus' };
}

export function buildUnifiedDecisionReport(params: {
  gemini: GeminiMineralAnalysis;
  groq: GroqMineralAssessment;
  candidateSignature: string;
  thumbnailDataUrl?: string;
  sensorContext: {
    magneticUt: number | null;
    magneticAnomaly: boolean;
    latitude: number | null;
    longitude: number | null;
    altitudeMeters: number | null;
    accuracyMeters: number | null;
  };
}): CompleteMineralReport {
  const { gemini, groq, sensorContext } = params;
  const catalogRef = findCatalogReference(
    gemini.primaryCandidateName,
    groq.suggestedMineralName
  );
  const agreement = checkModelAgreement(gemini, groq);
  const combinedConfidence = Math.max(
    0,
    Math.min(100, Math.round(gemini.visualConfidence * 0.5 + groq.confidence * 0.5))
  );

  // Use catalog anchors when verified, otherwise structured AI reference data
  const mineralName = catalogRef?.name || gemini.primaryCandidateName;
  const scientificName = catalogRef?.scientificName || gemini.scientificName;
  const mineralFamily = catalogRef?.family || gemini.mineralFamily;

  const protectedWarning =
    groq.protectedOrHazardousWarning || catalogRef?.protectedOrHazardNote || null;

  // Enforce strict Three-Criteria Discovery Filter
  const rarityPasses =
    Boolean(groq.criterionA_rarity.passes) &&
    groq.criterionA_rarity.score >= 60 &&
    (catalogRef ? catalogRef.rarityScore >= 60 : true);

  const estimatedPriceUsd = Math.max(
    0,
    Math.round(groq.criterionB_marketValue.estimatedPriceUsd)
  );
  const marketValuePasses =
    Boolean(groq.criterionB_marketValue.passes) && estimatedPriceUsd >= 45;

  const findabilityPasses =
    Boolean(groq.criterionC_findability.passes) &&
    Boolean(groq.criterionC_findability.accessibleSurfaceExposure) &&
    Boolean(groq.criterionC_findability.fieldCollectorDiscoverable) &&
    groq.criterionC_findability.score >= 45 &&
    !protectedWarning;

  const allThreePassed = rarityPasses && marketValuePasses && findabilityPasses;

  // Conservative Final Decision Engine
  let decision: DecisionType = 'DO_NOT_TAKE';
  let decisionHeadline = 'DO NOT TAKE!';
  let decisionReason = 'Common, low-value, or non-qualifying geological material.';

  if (!gemini.isMineralOrRock) {
    decision = 'DO_NOT_TAKE';
    decisionHeadline = 'DO NOT TAKE!';
    decisionReason = 'Candidate does not appear to be a natural rock or mineral specimen.';
  } else if (protectedWarning) {
    decision = 'DO_NOT_TAKE';
    decisionHeadline = 'DO NOT TAKE!';
    decisionReason = protectedWarning;
  } else if (!agreement.agrees || combinedConfidence < 62) {
    decision = 'UNCERTAIN';
    decisionHeadline = 'UNCERTAIN - DO NOT TAKE.';
    decisionReason =
      agreement.status === 'Model Disagreement'
        ? 'Insufficient consensus across evaluation evidence.'
        : 'Insufficient identification confidence from camera view.';
  } else if (allThreePassed && combinedConfidence >= 68) {
    decision = 'TAKE';
    decisionHeadline = 'TAKE!';
    decisionReason = `Rare, high-value (${estimatedPriceUsd} USD est.), field-accessible specimen.`;
  } else if (allThreePassed && combinedConfidence < 68) {
    decision = 'UNCERTAIN';
    decisionHeadline = 'UNCERTAIN - DO NOT TAKE.';
    decisionReason = 'Potentially collectible, but visual confidence is below take threshold.';
  } else {
    decision = 'DO_NOT_TAKE';
    decisionHeadline = 'DO NOT TAKE!';
    if (!rarityPasses) {
      decisionReason = 'Common mineral or rock; does not meet rarity threshold.';
    } else if (!marketValuePasses) {
      decisionReason = 'Low realistic specimen market value.';
    } else {
      decisionReason = 'Unlikely accessible natural surface find at current criteria.';
    }
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const magneticMeasured = sensorContext.magneticUt !== null;

  const evidenceUsed = [
    `Visual appearance: ${gemini.visualFeatures.color}, ${gemini.visualFeatures.luster} luster, ${gemini.visualFeatures.texture} texture`,
    `Observed crystal habit: ${gemini.visualFeatures.crystalHabit} (${gemini.visualFeatures.crystalSystemObserved})`,
    ...gemini.unusualOrCollectibleSignals.slice(0, 2),
    magneticMeasured
      ? `Measured magnetic field: ${sensorContext.magneticUt!.toFixed(1)} uT${
          sensorContext.magneticAnomaly ? ' (local magnetic anomaly detected)' : ' (nominal)'
        }`
      : 'Magnetometer: not available on current device/browser',
    `Dual-model consensus: ${agreement.status} (${combinedConfidence}% confidence)`,
  ];

  const uncertainties = Array.from(
    new Set([
      ...gemini.uncertainties,
      'Camera imagery cannot verify internal crystal lattice, exact carat/gram weight, or laboratory chemical composition.',
      'Estimated price is provisional until specimen weight, natural origin, and damage-free condition are physically verified.',
    ])
  );

  return {
    mineralName,
    scientificName,
    mineralFamily,
    decision,
    decisionHeadline,
    decisionReason,
    confidence: combinedConfidence,
    agreementStatus: agreement.status,
    criteria: {
      criterionA_rarity: {
        passes: rarityPasses,
        score: Math.round(groq.criterionA_rarity.score),
        rarityClassification:
          catalogRef?.rarityTier || groq.criterionA_rarity.rarityClassification,
        geologicalRarity: groq.criterionA_rarity.geologicalRarity,
        occurrenceFrequency: groq.criterionA_rarity.occurrenceFrequency,
        specimenQualityRarity: groq.criterionA_rarity.specimenQualityRarity,
        collectibility: groq.criterionA_rarity.collectibility,
        marketAvailability: groq.criterionA_rarity.marketAvailability,
      },
      criterionB_marketValue: {
        passes: marketValuePasses,
        estimatedPriceUsd,
        priceRangeLowUsd: Math.round(groq.criterionB_marketValue.priceRangeLowUsd),
        priceRangeHighUsd: Math.round(groq.criterionB_marketValue.priceRangeHighUsd),
        currency: 'USD',
        isProvisional: true,
        marketDataDate: todayIso,
        marketSource:
          catalogRef?.marketSource ||
          groq.criterionB_marketValue.marketSource ||
          'Comparable Mineral Specimen Sales Reference',
        comparableSalesSummary:
          catalogRef?.priceRangeNote || groq.criterionB_marketValue.comparableSalesSummary,
        askingVsSoldNote:
          groq.criterionB_marketValue.askingVsSoldNote ||
          'Estimate weighted toward completed auction/dealer sales rather than high retail asking listings.',
        qualityAndClarityNotes: groq.criterionB_marketValue.qualityAndClarityNotes,
        naturalVsSynthetic:
          groq.criterionB_marketValue.naturalVsSynthetic || gemini.naturalVsSyntheticNotes,
      },
      criterionC_findability: {
        passes: findabilityPasses,
        score: Math.round(groq.criterionC_findability.score),
        findabilityAssessment: groq.criterionC_findability.findabilityAssessment,
        regionalOccurrenceProbability:
          groq.criterionC_findability.regionalOccurrenceProbability,
        accessibleSurfaceExposure: groq.criterionC_findability.accessibleSurfaceExposure,
        fieldCollectorDiscoverable: groq.criterionC_findability.fieldCollectorDiscoverable,
        localGeologicalContext: groq.criterionC_findability.localGeologicalContext,
      },
      allThreePassed,
      protectedOrHazardousWarning: protectedWarning,
    },
    properties: {
      chemicalFormula: catalogRef?.chemicalFormula || gemini.chemicalFormulaRef,
      chemicalComposition:
        catalogRef?.scientificName || `${gemini.scientificName} (${gemini.chemicalFormulaRef})`,
      chemicalSourceTag: 'Reference Database',
      mohsHardness: catalogRef?.mohsHardness || gemini.mohsHardnessRef,
      hardnessSourceTag: 'Reference Database',
      densityGcm3: catalogRef?.densityGcm3 || gemini.densityRef,
      densitySourceTag: 'Reference Database',
      crystalSystem: catalogRef?.crystalSystem || gemini.visualFeatures.crystalSystemObserved,
      crystalHabit: catalogRef?.crystalHabit || gemini.visualFeatures.crystalHabit,
      streakColor: catalogRef?.streakColor || gemini.streakColorRef,
      luster: catalogRef?.luster || gemini.visualFeatures.luster,
      transparency: catalogRef?.transparency || gemini.visualFeatures.transparency,
      magneticProperties:
        catalogRef?.magneticProperties || gemini.magneticPlausibility,
      magneticMeasuredUt: sensorContext.magneticUt,
      magneticSourceTag: magneticMeasured ? 'Measured (Sensor)' : 'Reference Database',
      electricalConductivity:
        catalogRef?.electricalConductivity || gemini.electricalConductivityRef,
      geologicalFormation: catalogRef?.geologicalFormation || gemini.geologicalFormationRef,
      typicalEnvironments: catalogRef?.typicalEnvironments || gemini.typicalEnvironmentsRef,
      commonLocations: catalogRef?.commonLocations || gemini.commonLocationsRef,
      industrialApplications:
        catalogRef?.industrialApplications || gemini.industrialApplicationsRef,
      collectibleValueNotes: groq.criterionA_rarity.collectibility,
      naturalOrSynthetic: gemini.naturalVsSyntheticNotes,
    },
    evidenceUsed,
    uncertainties,
    discoveryCoordinates: {
      latitude: sensorContext.latitude,
      longitude: sensorContext.longitude,
      altitudeMeters: sensorContext.altitudeMeters,
      accuracyMeters: sensorContext.accuracyMeters,
      capturedAt: new Date().toISOString(),
    },
    candidateSignature: params.candidateSignature,
    thumbnailDataUrl: params.thumbnailDataUrl,
  };
}
