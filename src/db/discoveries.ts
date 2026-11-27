import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { discoveries, scanRoutes, userSettings } from './schema.ts';
import type { CompleteMineralReport, RoutePoint } from '../types/mineral.ts';

export async function listDiscoveriesByUser(uid: string) {
  try {
    return await db
      .select()
      .from(discoveries)
      .where(eq(discoveries.userUid, uid))
      .orderBy(desc(discoveries.discoveredAt));
  } catch (error) {
    console.error('Failed to list discoveries:', error);
    throw new Error('Could not retrieve mineral discoveries.', { cause: error });
  }
}

export async function createDiscoveryForUser(
  uid: string,
  input: {
    candidateSignature: string;
    mineralName: string;
    scientificName?: string | null;
    mineralFamily: string;
    decision: string;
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
  }
) {
  try {
    const existing = await db
      .select({ id: discoveries.id })
      .from(discoveries)
      .where(
        and(
          eq(discoveries.userUid, uid),
          eq(discoveries.candidateSignature, input.candidateSignature)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      return { duplicate: true, id: existing[0].id };
    }

    const inserted = await db
      .insert(discoveries)
      .values({
        userUid: uid,
        candidateSignature: input.candidateSignature,
        mineralName: input.mineralName,
        scientificName: input.scientificName ?? null,
        mineralFamily: input.mineralFamily,
        decision: input.decision,
        rarityLevel: input.rarityLevel,
        rarityScore: Math.round(input.rarityScore),
        marketValueUsd: input.marketValueUsd,
        priceCurrency: input.priceCurrency || 'USD',
        priceProvisional: input.priceProvisional,
        marketSource: input.marketSource,
        marketDataDate: input.marketDataDate,
        findabilityScore: Math.round(input.findabilityScore),
        confidence: Math.round(input.confidence),
        latitude: input.latitude,
        longitude: input.longitude,
        altitudeMeters: input.altitudeMeters,
        locationLabel: input.locationLabel ?? null,
        magneticReadingUt: input.magneticReadingUt,
        thumbnailDataUrl: input.thumbnailDataUrl ?? null,
        reportJson: input.report,
      })
      .returning();

    return { duplicate: false, record: inserted[0] };
  } catch (error) {
    console.error('Failed to insert discovery:', error);
    throw new Error('Could not save discovery to database.', { cause: error });
  }
}

export async function deleteDiscoveryForUser(uid: string, discoveryId: number) {
  try {
    const deleted = await db
      .delete(discoveries)
      .where(and(eq(discoveries.id, discoveryId), eq(discoveries.userUid, uid)))
      .returning({ id: discoveries.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to delete discovery:', error);
    throw new Error('Could not delete discovery.', { cause: error });
  }
}

export async function listRoutesByUser(uid: string) {
  try {
    return await db
      .select()
      .from(scanRoutes)
      .where(eq(scanRoutes.userUid, uid))
      .orderBy(desc(scanRoutes.startedAt));
  } catch (error) {
    console.error('Failed to list routes:', error);
    throw new Error('Could not retrieve scanning routes.', { cause: error });
  }
}

export async function saveRouteForUser(
  uid: string,
  input: {
    title: string;
    startedAt: string;
    endedAt?: string | null;
    points: RoutePoint[];
    distanceMeters: number;
  }
) {
  try {
    const inserted = await db
      .insert(scanRoutes)
      .values({
        userUid: uid,
        title: input.title,
        startedAt: new Date(input.startedAt),
        endedAt: input.endedAt ? new Date(input.endedAt) : new Date(),
        pointsJson: input.points,
        distanceMeters: input.distanceMeters,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Failed to save route:', error);
    throw new Error('Could not save scanning route.', { cause: error });
  }
}

export async function deleteRouteForUser(uid: string, routeId: number) {
  try {
    const deleted = await db
      .delete(scanRoutes)
      .where(and(eq(scanRoutes.id, routeId), eq(scanRoutes.userUid, uid)))
      .returning({ id: scanRoutes.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to delete route:', error);
    throw new Error('Could not delete scanning route.', { cause: error });
  }
}

export async function getUserSettings(uid: string) {
  try {
    const rows = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userUid, uid))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Failed to fetch user settings:', error);
    throw new Error('Could not retrieve settings.', { cause: error });
  }
}

export async function upsertUserSettings(
  uid: string,
  settings: {
    alarmEnabled: boolean;
    alarmVolume: number;
    scanIntervalMs: number;
    routeTrackingEnabled: boolean;
    batterySaverMode: boolean;
    preferredCurrency: string;
  }
) {
  try {
    const rows = await db
      .insert(userSettings)
      .values({
        userUid: uid,
        ...settings,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: userSettings.userUid,
        set: {
          ...settings,
          updatedAt: new Date(),
        },
      })
      .returning();
    return rows[0];
  } catch (error) {
    console.error('Failed to save user settings:', error);
    throw new Error('Could not save settings.', { cause: error });
  }
}
