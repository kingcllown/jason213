import React, { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Search, ShieldAlert, X } from 'lucide-react';

import { MINERAL_CATALOG } from '../data/mineralCatalog.ts';
import type { MineralReferenceEntry } from '../types/mineral.ts';
import { formatMoney } from './MineralReportSheet.tsx';

const CATEGORIES = [
  'All',
  'Precious Gemstone',
  'Semi-Precious Gemstone',
  'Rare Mineral',
  'Metallic / Ore',
  'Crystal Specimen',
  'Meteorite',
  'Fossil / Organic',
  'Common Rock',
] as const;

type Category = (typeof CATEGORIES)[number];

interface MineralDatabaseViewProps {
  currency: 'USD' | 'EUR' | 'TRY' | 'GBP';
}

interface DetailRow {
  label: string;
  value: ReactNode;
}

/**
 * Mineralin kristal sistemine göre basit bir şema oluşturur.
 */
const CrystalDiagram: React.FC<{
  system: string;
  qualifies: boolean;
}> = ({ system, qualifies }) => {
  const normalizedSystem = system.toLowerCase();

  const stroke = qualifies ? '#10B981' : '#71717A';
  const fill = qualifies
    ? 'rgba(16,185,129,0.14)'
    : 'rgba(113,113,122,0.12)';

  if (
    normalizedSystem.includes('hex') ||
    normalizedSystem.includes('trig')
  ) {
    return (
      <svg
        viewBox="0 0 64 64"
        className="w-12 h-12 shrink-0"
        aria-hidden="true"
      >
        <g>
          <polygon
            points="32,6 52,18 52,46 32,58 12,46 12,18"
            fill={fill}
            stroke={stroke}
            strokeWidth="2.2"
          />

          <line
            x1="32"
            y1="6"
            x2="32"
            y2="58"
            stroke={stroke}
            strokeWidth="1.2"
            opacity="0.6"
          />

          <line
            x1="12"
            y1="18"
            x2="52"
            y2="46"
            stroke={stroke}
            strokeWidth="1.2"
            opacity="0.6"
          />
        </g>
      </svg>
    );
  }

  if (normalizedSystem.includes('cub')) {
    return (
      <svg
        viewBox="0 0 64 64"
        className="w-12 h-12 shrink-0"
        aria-hidden="true"
      >
        <g>
          <rect
            x="14"
            y="14"
            width="36"
            height="36"
            fill={fill}
            stroke={stroke}
            strokeWidth="2.2"
          />

          <line
            x1="14"
            y1="14"
            x2="50"
            y2="50"
            stroke={stroke}
            strokeWidth="1.2"
            opacity="0.55"
          />

          <line
            x1="50"
            y1="14"
            x2="14"
            y2="50"
            stroke={stroke}
            strokeWidth="1.2"
            opacity="0.55"
          />
        </g>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 64 64"
      className="w-12 h-12 shrink-0"
      aria-hidden="true"
    >
      <g>
        <polygon
          points="32,8 54,28 42,54 22,54 10,28"
          fill={fill}
          stroke={stroke}
          strokeWidth="2.2"
        />

        <line
          x1="10"
          y1="28"
          x2="54"
          y2="28"
          stroke={stroke}
          strokeWidth="1.2"
          opacity="0.6"
        />
      </g>
    </svg>
  );
};

export const MineralDatabaseView: React.FC<
  MineralDatabaseViewProps
> = ({ currency }) => {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] =
    useState<Category>('All');

  const [selectedEntry, setSelectedEntry] =
    useState<MineralReferenceEntry | null>(null);

  /**
   * Seçili mineral açıkken Escape tuşuyla modalı kapatır.
   * Modal açıkken arka plan sayfasının kaydırılmasını engeller.
   */
  useEffect(() => {
    if (!selectedEntry) {
      return;
    }

    const previousOverflow = document.body.style.overflow;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedEntry(null);
      }
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedEntry]);

  /**
   * Arama ve kategori filtreleme.
   */
  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return MINERAL_CATALOG.filter((mineral) => {
      const searchableFields = [
        mineral.name,
        mineral.scientificName,
        mineral.family,
        mineral.chemicalFormula,
        mineral.commonLocations,
      ];

      const matchesQuery =
        normalizedQuery.length === 0 ||
        searchableFields.some((field) =>
          String(field ?? '')
            .toLowerCase()
            .includes(normalizedQuery)
        );

      const matchesCategory =
        selectedCategory === 'All' ||
        mineral.category === selectedCategory;

      return matchesQuery && matchesCategory;
    });
  }, [query, selectedCategory]);

  /**
   * Seçili mineralin detay satırları.
   * Açıkça belirtilen tür, TypeScript tuple çıkarımı sorunlarını önler.
   */
  const detailRows: DetailRow[] = selectedEntry
    ? [
        {
          label: 'Formula',
          value: selectedEntry.chemicalFormula,
        },
        {
          label: 'Mohs Hardness',
          value: selectedEntry.mohsHardness,
        },
        {
          label: 'Density',
          value: `${selectedEntry.densityGcm3} g/cm³`,
        },
        {
          label: 'Crystal System / Habit',
          value: `${selectedEntry.crystalSystem} · ${selectedEntry.crystalHabit}`,
        },
        {
          label: 'Streak / Luster',
          value: `${selectedEntry.streakColor} · ${selectedEntry.luster}`,
        },
        {
          label: 'Magnetism',
          value: selectedEntry.magneticProperties,
        },
        {
          label: 'Conductivity',
          value: selectedEntry.electricalConductivity,
        },
        {
          label: 'Formation',
          value: selectedEntry.geologicalFormation,
        },
        {
          label: 'Environments',
          value: selectedEntry.typicalEnvironments,
        },
        {
          label: 'Known Localities',
          value: selectedEntry.commonLocations,
        },
        {
          label: 'Market Reference',
          value: `${selectedEntry.priceRangeNote} (${selectedEntry.marketSource})`,
        },
      ]
    : [];

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-6 pb-24 lg:pb-10 space-y-6">

      {/* Header */}
      <header>
        <h1 className="text-2xl sm:text-3xl font-display font-bold text-white">
          Mineral &amp; Stone Reference Database
        </h1>

        <p className="mt-1 text-sm text-zinc-400">
          Verified mineralogical constants, completed-sale market
          benchmarks, and Three-Criteria qualification anchors.
          Live camera scanning recognizes any geological specimen
          worldwide beyond this catalog.
        </p>
      </header>

      {/* Search and Category Filters */}
      <section className="space-y-3" aria-label="Mineral filters">

        {/* Search */}
        <div className="relative max-w-xl">
          <Search
            className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />

          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by mineral, chemical formula, family, or locality..."
            aria-label="Search minerals"
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-[#101418] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/60"
          />
        </div>

        {/* Categories */}
        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
          role="group"
          aria-label="Mineral categories"
        >
          {CATEGORIES.map((category) => {
            const isSelected = selectedCategory === category;

            return (
              <button
                key={category}
                type="button"
                onClick={() => setSelectedCategory(category)}
                aria-pressed={isSelected}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition ${
                  isSelected
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#101418] border border-white/10 text-zinc-300 hover:text-white'
                }`}
              >
                {category}
              </button>
            );
          })}
        </div>
      </section>

      {/* Results Count */}
      <div className="text-xs text-zinc-400" aria-live="polite">
        {filtered.length} mineral{filtered.length === 1 ? '' : 's'} found
      </div>

      {/* Mineral Grid */}
      {filtered.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setSelectedEntry(entry)}
              aria-label={`View details for ${entry.name}`}
              className="text-left rounded-2xl bg-[#101418] border border-white/10 p-4 hover:border-emerald-500/40 transition flex flex-col justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <div className="flex items-start gap-3.5">
                <CrystalDiagram
                  system={entry.crystalSystem}
                  qualifies={entry.qualifiesForTakeWhenAuthentic}
                />

                <div className="min-w-0 flex-1">
                  <div className="text-xs text-zinc-400 truncate">
                    {entry.category} · {entry.family}
                  </div>

                  <h2 className="mt-0.5 text-base font-display font-bold text-white truncate">
                    {entry.name}
                  </h2>

                  <div className="text-xs font-mono-tabular text-zinc-400 truncate">
                    {entry.chemicalFormula} · Mohs {entry.mohsHardness}
                  </div>
                </div>
              </div>

              <div className="pt-2.5 border-t border-white/10 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <span className="text-zinc-400">
                    Typ. Sold:{' '}
                  </span>

                  <span className="font-mono-tabular font-semibold text-white">
                    {formatMoney(entry.typicalSoldPriceUsd, currency)}
                  </span>
                </div>

                <span
                  className={`font-semibold text-right shrink-0 ${
                    entry.qualifiesForTakeWhenAuthentic
                      ? 'text-emerald-400'
                      : 'text-zinc-400'
                  }`}
                >
                  {entry.qualifiesForTakeWhenAuthentic
                    ? '3-Criteria Target'
                    : entry.rarityTier}
                </span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl bg-[#101418] border border-white/10 p-8 text-center">
          <Search className="w-8 h-8 text-zinc-500 mx-auto mb-3" />

          <h2 className="text-base font-semibold text-white">
            No minerals found
          </h2>

          <p className="mt-1 text-sm text-zinc-400">
            Try another mineral name, chemical formula, family, or locality.
          </p>

          <button
            type="button"
            onClick={() => {
              setQuery('');
              setSelectedCategory('All');
            }}
            className="mt-4 px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-500 transition"
          >
            Clear filters
          </button>
        </div>
      )}

      {/* Reference Detail Modal */}
      {selectedEntry && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-6"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setSelectedEntry(null);
            }
          }}
        >
          <div
            className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#0D1116] border border-white/15 overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mineral-dialog-title"
          >

            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-white/10 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs text-zinc-400">
                  {selectedEntry.category} · {selectedEntry.family}
                </div>

                <h2
                  id="mineral-dialog-title"
                  className="text-xl font-display font-bold text-white"
                >
                  {selectedEntry.name}
                </h2>

                <p className="text-xs text-zinc-400">
                  {selectedEntry.scientificName}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                aria-label="Close reference detail"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 text-zinc-300 hover:text-white flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-5 overflow-y-auto space-y-4 text-sm">

              {/* Protected or Hazard Warning */}
              {selectedEntry.protectedOrHazardNote && (
                <div className="rounded-xl bg-rose-950/60 border border-rose-500/40 p-3.5 flex items-start gap-2.5 text-rose-100 text-xs">
                  <ShieldAlert
                    className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />

                  <span>
                    {selectedEntry.protectedOrHazardNote}
                  </span>
                </div>
              )}

              {/* Statistics */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">

                <div className="rounded-xl bg-[#131920] border border-white/10 p-3">
                  <div className="text-zinc-400">
                    Rarity Score
                  </div>

                  <div className="mt-1 font-mono-tabular text-base font-bold text-white">
                    {selectedEntry.rarityScore}/100 ({selectedEntry.rarityTier})
                  </div>
                </div>

                <div className="rounded-xl bg-[#131920] border border-white/10 p-3">
                  <div className="text-zinc-400">
                    Typical Sold Value
                  </div>

                  <div className="mt-1 font-mono-tabular text-base font-bold text-white">
                    {formatMoney(selectedEntry.typicalSoldPriceUsd, currency)}
                  </div>
                </div>

                <div className="rounded-xl bg-[#131920] border border-white/10 p-3 col-span-2 sm:col-span-1">
                  <div className="text-zinc-400">
                    Field Findability
                  </div>

                  <div className="mt-1 font-mono-tabular text-base font-bold text-white">
                    {selectedEntry.fieldFindabilityScore}/100
                  </div>
                </div>
              </div>

              {/* Mineral Properties */}
              <div className="rounded-xl bg-[#131920] border border-white/10 divide-y divide-white/10 text-xs">
                {detailRows.map((row) => (
                  <div
                    key={row.label}
                    className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:justify-between gap-1"
                  >
                    <span className="text-zinc-400 shrink-0">
                      {row.label}
                    </span>

                    <span className="text-zinc-100 sm:text-right break-words">
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};