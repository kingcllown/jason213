import { GoogleGenAI, Type } from '@google/genai';

export interface GeminiMineralAnalysis {
  isMineralOrRock: boolean;
  primaryCandidateName: string;
  scientificName: string;
  mineralFamily: string;
  visualFeatures: {
    color: string;
    crystalSystemObserved: string;
    crystalHabit: string;
    luster: string;
    texture: string;
    transparency: string;
    cleavageOrFracture: string;
  };
  lookalikes: string[];
  visualConfidence: number;
  magneticPlausibility: string;
  estimatedQualityGrade: 'Facet/Gem' | 'Specimen' | 'Massive/Ore' | 'Common Matrix' | 'Indeterminate';
  unusualOrCollectibleSignals: string[];
  uncertainties: string[];
  naturalVsSyntheticNotes: string;
  chemicalFormulaRef: string;
  mohsHardnessRef: string;
  densityRef: string;
  streakColorRef: string;
  electricalConductivityRef: string;
  geologicalFormationRef: string;
  typicalEnvironmentsRef: string;
  commonLocationsRef: string;
  industrialApplicationsRef: string;
}

export class AiServiceConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiServiceConfigError';
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiServiceConfigError(
      'GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function analyzeCandidateWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  sensorContext: {
    magneticUt: number | null;
    magneticAnomaly: boolean;
    latitude: number | null;
    longitude: number | null;
    altitudeMeters: number | null;
    motionLevel: string;
  };
  signal?: AbortSignal;
}): Promise<GeminiMineralAnalysis> {
  const ai = getGeminiClient();

  const sensorText = [
    `Magnetometer: ${
      params.sensorContext.magneticUt !== null
        ? `${params.sensorContext.magneticUt.toFixed(1)} uT (anomalyDetected=${params.sensorContext.magneticAnomaly})`
        : 'Not measured / unavailable on device'
    }`,
    `GPS Coordinates: ${
      params.sensorContext.latitude !== null && params.sensorContext.longitude !== null
        ? `lat ${params.sensorContext.latitude.toFixed(3)}, lng ${params.sensorContext.longitude.toFixed(3)}, alt ${params.sensorContext.altitudeMeters ?? 'unknown'}m`
        : 'Not available'
    }`,
    `Camera Motion Stability: ${params.sensorContext.motionLevel}`,
  ].join('\n');

  const prompt = [
    'Analyze this cropped live-camera candidate region for ROCK HUNTER AI.',
    'Identify whether it shows a genuine naturally occurring rock, mineral, gemstone, crystal, ore, fossil, or meteorite candidate.',
    'Do NOT invent confidence or fake rarity. If the object is man-made (asphalt, concrete, glass, plastic, brick, trash), foliage, or too blurry/dark to identify, set isMineralOrRock=false or keep visualConfidence low (<45) and list the uncertainties explicitly.',
    'Examine color, crystal symmetry/faces, cleavage, fracture, luster, texture, matrix association, and possible common lookalikes (e.g., pyrite vs gold, glass slag vs obsidian/emerald, milky quartz vs beryl, basalt vs meteorite).',
    'Sensor & Field Context:',
    sensorText,
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType || 'image/jpeg',
            data: params.imageBase64,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      systemInstruction:
        'You are an expert field mineralogist, gemologist, and petrologist. Prioritize scientific accuracy and conservative identification from visual evidence alone. Always distinguish visual clues from physical laboratory measurements.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isMineralOrRock: { type: Type.BOOLEAN },
          primaryCandidateName: { type: Type.STRING },
          scientificName: { type: Type.STRING },
          mineralFamily: { type: Type.STRING },
          visualFeatures: {
            type: Type.OBJECT,
            properties: {
              color: { type: Type.STRING },
              crystalSystemObserved: { type: Type.STRING },
              crystalHabit: { type: Type.STRING },
              luster: { type: Type.STRING },
              texture: { type: Type.STRING },
              transparency: { type: Type.STRING },
              cleavageOrFracture: { type: Type.STRING },
            },
            required: [
              'color',
              'crystalSystemObserved',
              'crystalHabit',
              'luster',
              'texture',
              'transparency',
              'cleavageOrFracture',
            ],
          },
          lookalikes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          visualConfidence: { type: Type.NUMBER },
          magneticPlausibility: { type: Type.STRING },
          estimatedQualityGrade: { type: Type.STRING },
          unusualOrCollectibleSignals: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          uncertainties: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          naturalVsSyntheticNotes: { type: Type.STRING },
          chemicalFormulaRef: { type: Type.STRING },
          mohsHardnessRef: { type: Type.STRING },
          densityRef: { type: Type.STRING },
          streakColorRef: { type: Type.STRING },
          electricalConductivityRef: { type: Type.STRING },
          geologicalFormationRef: { type: Type.STRING },
          typicalEnvironmentsRef: { type: Type.STRING },
          commonLocationsRef: { type: Type.STRING },
          industrialApplicationsRef: { type: Type.STRING },
        },
        required: [
          'isMineralOrRock',
          'primaryCandidateName',
          'scientificName',
          'mineralFamily',
          'visualFeatures',
          'lookalikes',
          'visualConfidence',
          'magneticPlausibility',
          'estimatedQualityGrade',
          'unusualOrCollectibleSignals',
          'uncertainties',
          'naturalVsSyntheticNotes',
          'chemicalFormulaRef',
          'mohsHardnessRef',
          'densityRef',
          'streakColorRef',
          'electricalConductivityRef',
          'geologicalFormationRef',
          'typicalEnvironmentsRef',
          'commonLocationsRef',
          'industrialApplicationsRef',
        ],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty mineral analysis response.');
  }
  return JSON.parse(rawText) as GeminiMineralAnalysis;
}
