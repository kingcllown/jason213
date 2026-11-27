import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const discoveries = pgTable('discoveries', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  candidateSignature: text('candidate_signature').notNull(),
  mineralName: text('mineral_name').notNull(),
  scientificName: text('scientific_name'),
  mineralFamily: text('mineral_family').notNull(),
  decision: text('decision').notNull(), // 'TAKE' | 'DO_NOT_TAKE' | 'UNCERTAIN'
  rarityLevel: text('rarity_level').notNull(),
  rarityScore: integer('rarity_score').notNull(),
  marketValueUsd: doublePrecision('market_value_usd').notNull(),
  priceCurrency: text('price_currency').notNull().default('USD'),
  priceProvisional: boolean('price_provisional').notNull().default(true),
  marketSource: text('market_source').notNull(),
  marketDataDate: text('market_data_date').notNull(),
  findabilityScore: integer('findability_score').notNull(),
  confidence: integer('confidence').notNull(),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  altitudeMeters: doublePrecision('altitude_meters'),
  locationLabel: text('location_label'),
  magneticReadingUt: doublePrecision('magnetic_reading_ut'),
  thumbnailDataUrl: text('thumbnail_data_url'),
  reportJson: jsonb('report_json').notNull(),
  discoveredAt: timestamp('discovered_at').defaultNow().notNull(),
});

export const scanRoutes = pgTable('scan_routes', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  endedAt: timestamp('ended_at'),
  pointsJson: jsonb('points_json').notNull(),
  distanceMeters: doublePrecision('distance_meters').notNull().default(0),
});

export const userSettings = pgTable('user_settings', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  alarmEnabled: boolean('alarm_enabled').notNull().default(true),
  alarmVolume: doublePrecision('alarm_volume').notNull().default(0.8),
  scanIntervalMs: integer('scan_interval_ms').notNull().default(2200),
  routeTrackingEnabled: boolean('route_tracking_enabled').notNull().default(false),
  batterySaverMode: boolean('battery_saver_mode').notNull().default(false),
  preferredCurrency: text('preferred_currency').notNull().default('USD'),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  discoveries: many(discoveries),
  scanRoutes: many(scanRoutes),
  settings: one(userSettings, {
    fields: [users.uid],
    references: [userSettings.userUid],
  }),
}));

export const discoveriesRelations = relations(discoveries, ({ one }) => ({
  user: one(users, {
    fields: [discoveries.userUid],
    references: [users.uid],
  }),
}));

export const scanRoutesRelations = relations(scanRoutes, ({ one }) => ({
  user: one(users, {
    fields: [scanRoutes.userUid],
    references: [users.uid],
  }),
}));
