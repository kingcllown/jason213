
import React, { useMemo, useState } from 'react';
import {
  Cloud,
  Download,
  FileText,
  MapPin,
  Search,
  Trash2,
} from 'lucide-react';

import type {
  CompleteMineralReport,
  SavedDiscovery,
} from '../types/mineral.ts';

import { formatMoney } from './MineralReportSheet.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';

interface Props {
  discoveries: SavedDiscovery[];
  currency: 'USD' | 'EUR' | 'TRY' | 'GBP';
  onDelete: (id: string | number) => void;
  onOpenReport: (report: CompleteMineralReport) => void;
}

type SortMode = 'date' | 'value' | 'rarity';

/**
 * CSV hücrelerini güvenli biçimde hazırlar.
 * Çift tırnakları kaçırır ve formül enjeksiyonunu önler.
 */
const escapeCsvText = (value: unknown): string => {
  let text = String(value ?? '');

  // Excel formül enjeksiyonuna karşı koruma.
  if (/^[\s]*[=+\-@]/.test(text)) {
    text = `'${text}`;
  }

  return `"${text.replace(/"/g, '""')}"`;
};

/**
 * Sayısal CSV değerlerini kontrol eder.
 */
const formatCsvNumber = (value: unknown): string => {
  if (value === null || value === undefined || value === '') {
    return '';
  }

  const number = Number(value);

  return Number.isFinite(number) ? String(number) : '';
};

/**
 * Geçerli tarihleri kullanıcı diline göre biçimlendirir.
 */
const formatDiscoveryDate = (value: string | Date): string => {
  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return 'Unknown date';
  }

  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

/**
 * Geçerli koordinatları kontrol eder.
 */
const hasValidCoordinates = (item: SavedDiscovery): boolean => {
  return (
    typeof item.latitude === 'number' &&
    Number.isFinite(item.latitude) &&
    typeof item.longitude === 'number' &&
    Number.isFinite(item.longitude)
  );
};

/**
 * Sayısal değerleri güvenli biçimde karşılaştırmak için kullanılır.
 */
const safeNumber = (value: unknown): number => {
  const number = Number(value);

  return Number.isFinite(number) ? number : 0;
};

export const DiscoveriesView: React.FC<Props> = ({
  discoveries,
  currency,
  onDelete,
  onOpenReport,
}) => {
  const { user, signInWithGoogle } = useAuth();

  const [search, setSearch] = useState('');
  const [familyFilter, setFamilyFilter] = useState('All');
  const [sortBy, setSortBy] = useState<SortMode>('date');

  /**
   * Mevcut koleksiyondaki benzersiz mineral ailelerini oluşturur.
   */
  const families = useMemo(() => {
    const uniqueFamilies = new Set<string>();

    discoveries.forEach((discovery) => {
      const family = String(discovery.mineralFamily ?? '').trim();

      if (family) {
        uniqueFamilies.add(family);
      }
    });

    return [
      'All',
      ...Array.from(uniqueFamilies).sort((a, b) =>
        a.localeCompare(b),
      ),
    ];
  }, [discoveries]);

  /**
   * Arama, kategori filtresi ve sıralama.
   */
  const filtered = useMemo(() => {
    const normalizedQuery = search.trim().toLowerCase();

    return discoveries
      .filter((discovery) => {
        const searchableFields = [
          discovery.mineralName,
          discovery.scientificName,
          discovery.mineralFamily,
        ];

        const matchesSearch =
          !normalizedQuery ||
          searchableFields.some((field) =>
            String(field ?? '')
              .toLowerCase()
              .includes(normalizedQuery),
          );

        const matchesFamily =
          familyFilter === 'All' ||
          discovery.mineralFamily === familyFilter;

        return matchesSearch && matchesFamily;
      })
      .sort((a, b) => {
        if (sortBy === 'value') {
          return (
            safeNumber(b.marketValueUsd) -
            safeNumber(a.marketValueUsd)
          );
        }

        if (sortBy === 'rarity') {
          return (
            safeNumber(b.rarityScore) -
            safeNumber(a.rarityScore)
          );
        }

        const dateA = new Date(a.discoveredAt).getTime();
        const dateB = new Date(b.discoveredAt).getTime();

        const timestampA = Number.isFinite(dateA) ? dateA : 0;
        const timestampB = Number.isFinite(dateB) ? dateB : 0;

        return timestampB - timestampA;
      });
  }, [discoveries, search, familyFilter, sortBy]);

  /**
   * CSV dışa aktarma.
   */
  const exportCsv = () => {
    if (filtered.length === 0) {
      return;
    }

    const headers = [
      'Mineral Name',
      'Scientific Name',
      'Family',
      'Decision',
      'Rarity',
      'Estimated USD',
      'Confidence %',
      'Latitude',
      'Longitude',
      'Discovered At',
    ];

    const rows = filtered.map((discovery) => [
      escapeCsvText(discovery.mineralName),
      escapeCsvText(discovery.scientificName),
      escapeCsvText(discovery.mineralFamily),
      escapeCsvText(discovery.decision),
      escapeCsvText(discovery.rarityLevel),
      formatCsvNumber(discovery.marketValueUsd),
      formatCsvNumber(discovery.confidence),
      formatCsvNumber(discovery.latitude),
      formatCsvNumber(discovery.longitude),
      escapeCsvText(discovery.discoveredAt),
    ]);

    const csvContent = [
      headers.map(escapeCsvText).join(','),
      ...rows.map((row) => row.join(',')),
    ].join('\r\n');

    // Excel uyumluluğu için UTF-8 BOM eklenir.
    const blob = new Blob(
      ['\uFEFF', csvContent],
      { type: 'text/csv;charset=utf-8;' },
    );

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');

    anchor.href = url;
    anchor.download = `rock-hunter-discoveries-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;

    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    // İndirme başlamadan önce URL'nin silinmesini önler.
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  };

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-6 pb-24 lg:pb-10 space-y-6">

      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-white">
            Personal Mineral Collection
          </h1>

          <p className="mt-1 text-sm text-zinc-400">
            Confirmed field specimens with deduplication,
            provisional valuation, and full geological reports.
          </p>
        </div>

        {/* Header Actions */}
        <div className="flex flex-wrap items-center gap-2.5">

          {!user && (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="min-h-[44px] px-4 rounded-xl border border-emerald-500/40 bg-emerald-950/50 text-emerald-200 text-xs font-semibold inline-flex items-center gap-2 hover:bg-emerald-900/50 transition whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <Cloud className="w-4 h-4" aria-hidden="true" />
              <span>Sync with Google</span>
            </button>
          )}

          <button
            type="button"
            onClick={exportCsv}
            disabled={filtered.length === 0}
            className="min-h-[44px] px-4 rounded-xl bg-white/5 border border-white/15 text-zinc-200 text-xs font-semibold inline-flex items-center gap-2 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
        </div>
      </header>

      {/* Search, Sort & Filter Toolbar */}
      <section
        className="grid grid-cols-1 md:grid-cols-12 gap-3"
        aria-label="Collection filters"
      >

        {/* Search */}
        <div className="md:col-span-5 relative">
          <Search
            className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />

          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search mineral, scientific name, or family..."
            aria-label="Search discoveries"
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-[#101418] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/60"
          />
        </div>

        {/* Mineral Family Filter */}
        <div className="md:col-span-4">
          <select
            value={familyFilter}
            onChange={(event) => setFamilyFilter(event.target.value)}
            aria-label="Filter by mineral family"
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#101418] border border-white/10 text-sm text-zinc-200 focus:outline-none focus:border-emerald-500/60"
          >
            {families.map((family) => (
              <option key={family} value={family}>
                Family: {family}
              </option>
            ))}
          </select>
        </div>

        {/* Sorting */}
        <div
          className="md:col-span-3 flex items-center gap-1 p-1 rounded-xl bg-[#101418] border border-white/10"
          role="group"
          aria-label="Sort discoveries"
        >
          {(['date', 'value', 'rarity'] as const).map((mode) => {
            const isSelected = sortBy === mode;

            return (
              <button
                key={mode}
                type="button"
                onClick={() => setSortBy(mode)}
                aria-pressed={isSelected}
                className={`flex-1 min-h-[36px] rounded-lg text-xs font-medium capitalize transition ${
                  isSelected
                    ? 'bg-emerald-600 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {mode}
              </button>
            );
          })}
        </div>
      </section>

      {/* Results Count */}
      <div
        className="text-xs text-zinc-400"
        aria-live="polite"
      >
        Showing {filtered.length} of {discoveries.length} discoveries
      </div>

      {/* Collection Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-[#101418] border border-white/10 p-10 text-center space-y-2">

          <Search
            className="w-8 h-8 text-zinc-500 mx-auto"
            aria-hidden="true"
          />

          <p className="text-base font-display font-semibold text-white">
            {discoveries.length === 0
              ? 'No Saved Discoveries Yet'
              : 'No Specimens Match Your Filter'}
          </p>

          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            {discoveries.length === 0
              ? 'Qualified TAKE discoveries from the Live Scanner are automatically logged here with duplicate prevention.'
              : 'Clear or adjust your search query and mineral family filter.'}
          </p>

          {discoveries.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setFamilyFilter('All');
                setSortBy('date');
              }}
              className="mt-3 px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-500 transition"
            >
              Clear Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">

          {filtered.map((item) => {
            const hasCoordinates = hasValidCoordinates(item);

            return (
              <article
                key={String(item.id)}
                className="rounded-2xl bg-[#101418] border border-white/10 overflow-hidden flex flex-col justify-between hover:border-emerald-500/40 transition"
              >

                <div>
                  {/* Thumbnail */}
                  <div className="relative aspect-[16/9] bg-[#090C10] border-b border-white/10">

                    {item.thumbnailDataUrl ? (
                      <img
                        src={item.thumbnailDataUrl}
                        alt={`${item.mineralName} specimen`}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600 text-xs">
                        No Frame Thumbnail Stored
                      </div>
                    )}
                  </div>

                  {/* Mineral Information */}
                  <div className="p-4 space-y-2.5">

                    <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">

                      <span className="truncate">
                        {item.mineralFamily}
                      </span>

                      <span
                        className={`font-semibold shrink-0 ${
                          item.decision === 'TAKE'
                            ? 'text-emerald-400'
                            : item.decision === 'UNCERTAIN'
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {item.decision === 'TAKE'
                          ? 'TAKE'
                          : item.decision === 'UNCERTAIN'
                            ? 'UNCERTAIN'
                            : 'SKIP'}
                      </span>
                    </div>

                    <div>
                      <h2 className="text-lg font-display font-bold text-white truncate">
                        {item.mineralName}
                      </h2>

                      <p className="text-xs text-zinc-400 truncate">
                        {item.scientificName || item.rarityLevel}
                      </p>
                    </div>

                    {/* Value & Rarity */}
                    <div className="pt-1 flex items-baseline justify-between gap-2 border-t border-white/10">

                      <div className="min-w-0">
                        <div className="text-[11px] text-zinc-400">
                          Est. Value (Provisional)
                        </div>

                        <div className="text-base font-mono-tabular font-bold text-white">
                          {formatMoney(item.marketValueUsd, currency)}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-[11px] text-zinc-400">
                          Rarity · Conf
                        </div>

                        <div className="text-xs font-mono-tabular text-zinc-200">
                          {item.rarityLevel} · {item.confidence}%
                        </div>
                      </div>
                    </div>

                    {/* Date & Location */}
                    <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 font-mono-tabular">

                      <span>
                        {formatDiscoveryDate(item.discoveredAt)}
                      </span>

                      {hasCoordinates ? (
                        <span className="inline-flex items-center gap-1 shrink-0">
                          <MapPin
                            className="w-3 h-3 text-emerald-400"
                            aria-hidden="true"
                          />

                          {item.latitude!.toFixed(3)},{' '}
                          {item.longitude!.toFixed(3)}
                        </span>
                      ) : (
                        <span>No GPS</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Card Actions */}
                <div className="px-4 py-3 bg-[#0B0E12] border-t border-white/10 flex items-center justify-between gap-2">

                  <button
                    type="button"
                    onClick={() => onOpenReport(item.report)}
                    className="flex-1 min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 text-zinc-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <FileText
                      className="w-3.5 h-3.5 text-emerald-400"
                      aria-hidden="true"
                    />

                    <span>Open Report</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onDelete(item.id)}
                    aria-label={`Delete ${item.mineralName}`}
                    title="Delete discovery"
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-rose-950/40 border border-rose-500/20 text-rose-300 hover:bg-rose-900/50 inline-flex items-center justify-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                  >
                    <Trash2
                      className="w-4 h-4"
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
