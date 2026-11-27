import type { GeminiMineralAnalysis } from './geminiAnalyzer.ts';
import { AiServiceConfigError } from './geminiAnalyzer.ts';

export interface GroqMineralAssessment {
  groqMode: 'vision-multimodal' | 'structured-verification';
  groqModelUsed: string;
  suggestedMineralName: string;
  mineralFamily: string;
  confidence: number;
  agreesWithVisualEvidence: boolean;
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
  protectedOrHazardousWarning: string | null;
  reasoningSummary: string;
}

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1) {
    throw new Error('Groq response did not contain a valid JSON object.');
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
}

async function callGroqChatCompletion(
  apiKey: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal
): Promise<{ content: string; model: string }> {
  const maxAttempts = 2;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 16000);
    const onParentAbort = () => controller.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const res = await fetch(GROQ_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const err = new Error(`Groq API error (${res.status}): ${errBody.slice(0, 300)}`);
        (err as Error & { status?: number }).status = res.status;
        throw err;
      }

      const data = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content ?? '';
      if (!content.trim()) {
        throw new Error('Groq returned empty completion content.');
      }
      return { content, model: data.model || String(payload.model) };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const status = (err as { status?: number })?.status;
      if (signal?.aborted || (status && status >= 400 && status < 429)) {
        throw lastError;
      }
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  throw lastError ?? new Error('Groq request failed.');
}

export async function evaluateCandidateWithGroq(params: {
  imageBase64: string;
  mimeType: string;
  geminiAnalysis: GeminiMineralAnalysis;
  sensorContext: {
    magneticUt: number | null;
    magneticAnomaly: boolean;
    latitude: number | null;
    longitude: number | null;
    altitudeMeters: number | null;
  };
  signal?: AbortSignal;
}): Promise<GroqMineralAssessment> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey || apiKey === 'MY_GROQ_API_KEY') {
    throw new AiServiceConfigError(
      'GROQ_API_KEY is not configured on the server. Add your Groq API key in Settings > Secrets.'
    );
  }

  const visionModel =
    process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct';
  const reasoningModel =
    process.env.GROQ_REASONING_MODEL || 'llama-3.3-70b-versatile';

  const systemPrompt = `You are an independent geological appraiser, mineral market researcher, and field discovery auditor for ROCK HUNTER AI.
Evaluate the specimen independently and conservatively.
You MUST evaluate ALL THREE mandatory discovery criteria separately:
1. Criterion A (Rarity): Geological rarity, specimen quality rarity, collectibility, market availability. Do NOT pass common rocks (basalt, granite, river quartz pebble, limestone, slag, concrete) or common massive pyrite/magnetite without rare crystal habit.
2. Criterion B (Market Value): Realistic completed-sale specimen market value in USD (distinguish completed sales from inflated retail asking prices). Only pass if realistic field-specimen completed-sale value is >= $45 USD.
3. Criterion C (Findability): Known geological occurrences, whether it can naturally occur near the user's GPS region (or surface exposures accessible to field collectors if GPS is absent). Do not confuse global rarity with local field probability. Flag protected sites or hazardous minerals (e.g. cinnabar/mercury, asbestos, uranium ores) in protectedOrHazardousWarning and fail Criterion C.

Return ONLY valid JSON matching this exact schema:
{
  "suggestedMineralName": "string",
  "mineralFamily": "string",
  "confidence": 0-100,
  "agreesWithVisualEvidence": true/false,
  "criterionA_rarity": {
    "passes": boolean,
    "score": 0-100,
    "rarityClassification": "Ultra-Rare|Very Rare|Rare|Uncommon|Common|Very Common",
    "geologicalRarity": "string",
    "occurrenceFrequency": "string",
    "specimenQualityRarity": "string",
    "collectibility": "string",
    "marketAvailability": "string"
  },
  "criterionB_marketValue": {
    "passes": boolean,
    "estimatedPriceUsd": number,
    "priceRangeLowUsd": number,
    "priceRangeHighUsd": number,
    "marketSource": "string",
    "comparableSalesSummary": "string",
    "askingVsSoldNote": "string",
    "qualityAndClarityNotes": "string",
    "naturalVsSynthetic": "string"
  },
  "criterionC_findability": {
    "passes": boolean,
    "score": 0-100,
    "findabilityAssessment": "string",
    "regionalOccurrenceProbability": "string",
    "accessibleSurfaceExposure": boolean,
    "fieldCollectorDiscoverable": boolean,
    "localGeologicalContext": "string"
  },
  "protectedOrHazardousWarning": "string or null",
  "reasoningSummary": "string"
}`;

  const userSummary = `Independent audit context:
- Preliminary visual evidence summary: ${JSON.stringify({
    isMineralOrRock: params.geminiAnalysis.isMineralOrRock,
    candidate: params.geminiAnalysis.primaryCandidateName,
    family: params.geminiAnalysis.mineralFamily,
    visualFeatures: params.geminiAnalysis.visualFeatures,
    lookalikes: params.geminiAnalysis.lookalikes,
    qualityGrade: params.geminiAnalysis.estimatedQualityGrade,
    visualConfidence: params.geminiAnalysis.visualConfidence,
    uncertainties: params.geminiAnalysis.uncertainties,
  })}
- Hardware Magnetometer: ${
    params.sensorContext.magneticUt !== null
      ? `${params.sensorContext.magneticUt.toFixed(1)} uT (anomaly=${params.sensorContext.magneticAnomaly})`
      : 'Unavailable'
  }
- GPS Region: ${
    params.sensorContext.latitude !== null && params.sensorContext.longitude !== null
      ? `${params.sensorContext.latitude.toFixed(3)}, ${params.sensorContext.longitude.toFixed(3)} (alt ${params.sensorContext.altitudeMeters ?? 'unknown'}m)`
      : 'GPS unavailable'
  }

Inspect the specimen independently, verify consistency against mineralogical & market evidence, and output the JSON object.`;

  // Try vision-capable Groq model first; if rejected due to model/image support, fall back to reasoning verification model.
  try {
    const visionResult = await callGroqChatCompletion(
      apiKey,
      {
        model: visionModel,
        temperature: 0.15,
        max_tokens: 1100,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: [
              { type: 'text', text: userSummary },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${params.mimeType || 'image/jpeg'};base64,${params.imageBase64}`,
                },
              },
            ],
          },
        ],
      },
      params.signal
    );

    const parsed = extractJsonObject(visionResult.content) as Omit<
      GroqMineralAssessment,
      'groqMode' | 'groqModelUsed'
    >;
    return {
      ...parsed,
      groqMode: 'vision-multimodal',
      groqModelUsed: visionResult.model,
    };
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 401 || status === 403) {
      throw new AiServiceConfigError('GROQ_API_KEY was rejected by Groq (401/403). Verify your key.');
    }
    if (params.signal?.aborted) {
      throw err;
    }

    // Fallback to text-only Groq geological & market verification layer using structured visual evidence
    const textResult = await callGroqChatCompletion(
      apiKey,
      {
        model: reasoningModel,
        temperature: 0.15,
        max_tokens: 1100,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `${userSummary}\nNote: Direct image input unavailable on fallback model; perform strict geological, market, and lookalike consistency audit on the extracted visual attributes.`,
          },
        ],
      },
      params.signal
    );

    const parsed = extractJsonObject(textResult.content) as Omit<
      GroqMineralAssessment,
      'groqMode' | 'groqModelUsed'
    >;
    return {
      ...parsed,
      groqMode: 'structured-verification',
      groqModelUsed: textResult.model,
    };
  }
}
