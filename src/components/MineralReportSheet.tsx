import React from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Download,
  MapPin,
  ShieldAlert,
  X,
  XOctagon,
} from 'lucide-react';
import type { CompleteMineralReport } from '../types/mineral.ts';

interface Props {
  report: CompleteMineralReport;
  currency: 'USD' | 'EUR' | 'TRY' | 'GBP';
  alreadySaved?: boolean;
  onSave?: () => void;
  onClose: () => void;
}

const CURRENCY_RATES: Record<string, { symbol: string; rate: number }> = {
  USD: { symbol: '$', rate: 1 },
  EUR: { symbol: '€', rate: 0.92 },
  GBP: { symbol: '£', rate: 0.79 },
  TRY: { symbol: '₺', rate: 34.5 },
};

export function formatMoney(usd: number, currency: string): string {
  const cfg = CURRENCY_RATES[currency] || CURRENCY_RATES.USD;
  const val = Math.round(usd * cfg.rate);
  return `${cfg.symbol}${val.toLocaleString()} ${currency}`;
}

export const MineralReportSheet: React.FC<Props> = ({
  report,
  currency,
  alreadySaved = false,
  onSave,
  onClose,
}) => {
  const isTake = report.decision === 'TAKE';
  const isUncertain = report.decision === 'UNCERTAIN';

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.mineralName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-report.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Complete Mineral Analysis Report"
    >
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#0D1116] border border-white/15 shadow-2xl overflow-hidden">
        {/* Drag handle & Header */}
        <div className="px-5 pt-3 pb-4 border-b border-white/10 shrink-0">
          <div className="w-10 h-1 rounded-full bg-zinc-700 mx-auto mb-3 sm:hidden" />
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <span>{report.mineralFamily}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{report.confidence}% confidence</span>
                <span aria-hidden="true">·</span>
                <span>{report.agreementStatus}</span>
              </div>
              <h2 className="mt-1 text-2xl font-display font-bold text-white truncate">
                {report.mineralName}
              </h2>
              {report.scientificName && (
                <p className="text-sm text-zinc-400">{report.scientificName}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close mineral report"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Unified Decision Banner */}
          <div
            className={`mt-4 rounded-xl px-4 py-3 flex items-center gap-3 border ${
              isTake
                ? 'bg-emerald-950/80 border-emerald-500/40 text-emerald-100'
                : isUncertain
                ? 'bg-amber-950/80 border-amber-500/40 text-amber-100'
                : 'bg-rose-950/80 border-rose-500/40 text-rose-100'
            }`}
          >
            {isTake ? (
              <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
            ) : isUncertain ? (
              <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0" />
            ) : (
              <XOctagon className="w-6 h-6 text-rose-400 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-base font-display font-bold tracking-wide">
                {report.decisionHeadline}
              </div>
              <p className="text-xs opacity-90">{report.decisionReason}</p>
            </div>
          </div>
        </div>

        {/* Scrollable Report Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* Protected / Hazardous Warning */}
          {report.criteria.protectedOrHazardousWarning && (
            <div className="rounded-xl bg-rose-950/60 border border-rose-500/40 p-4 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="text-sm text-rose-100">
                <div className="font-semibold">Safety &amp; Collection Restriction Notice</div>
                <p className="text-xs text-rose-200/90 mt-1">
                  {report.criteria.protectedOrHazardousWarning}
                </p>
              </div>
            </div>
          )}

          {/* Top Visual + Market Snapshot */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {report.thumbnailDataUrl && (
              <div className="rounded-xl overflow-hidden border border-white/10 bg-black aspect-[4/3]">
                <img
                  src={report.thumbnailDataUrl}
                  alt={report.mineralName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            )}
            <div
              className={`${
                report.thumbnailDataUrl ? 'sm:col-span-2' : 'sm:col-span-3'
              } rounded-xl bg-[#131920] border border-white/10 p-4 flex flex-col justify-between gap-3`}
            >
              <div>
                <div className="text-xs text-zinc-400">
                  Primary Estimated Market Value{' '}
                  {report.criteria.criterionB_marketValue.isProvisional
                    ? '(Provisional — Camera Estimate)'
                    : ''}
                </div>
                <div className="mt-1 text-2xl font-mono-tabular font-bold text-white">
                  {formatMoney(report.criteria.criterionB_marketValue.estimatedPriceUsd, currency)}
                </div>
                <div className="mt-1 text-xs text-zinc-400 font-mono-tabular">
                  Range:{' '}
                  {formatMoney(report.criteria.criterionB_marketValue.priceRangeLowUsd, currency)}{' '}
                  –{' '}
                  {formatMoney(report.criteria.criterionB_marketValue.priceRangeHighUsd, currency)}
                </div>
              </div>
              <div className="text-xs text-zinc-400 space-y-1 border-t border-white/10 pt-2.5">
                <div>
                  Source: <span className="text-zinc-200">{report.criteria.criterionB_marketValue.marketSource}</span>{' '}
                  · Date: <span className="font-mono-tabular text-zinc-200">{report.criteria.criterionB_marketValue.marketDataDate}</span>
                </div>
                <p className="text-zinc-400">
                  {report.criteria.criterionB_marketValue.askingVsSoldNote}
                </p>
              </div>
            </div>
          </div>

          {/* Three-Criteria Discovery Filter */}
          <div>
            <h3 className="text-sm font-display font-semibold text-white mb-3">
              Three-Criteria Discovery Evaluation
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-xl bg-[#131920] border border-white/10 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-400 font-medium">A. Rarity</span>
                  <span
                    className={`font-semibold ${
                      report.criteria.criterionA_rarity.passes
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {report.criteria.criterionA_rarity.passes ? 'PASS' : 'FAIL'} ·{' '}
                    <span className="font-mono-tabular">{report.criteria.criterionA_rarity.score}/100</span>
                  </span>
                </div>
                <div className="text-sm font-semibold text-white">
                  {report.criteria.criterionA_rarity.rarityClassification}
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {report.criteria.criterionA_rarity.geologicalRarity}
                </p>
                <p className="text-xs text-zinc-500">
                  Collectibility: {report.criteria.criterionA_rarity.collectibility}
                </p>
              </div>

              <div className="rounded-xl bg-[#131920] border border-white/10 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-400 font-medium">B. Market Value</span>
                  <span
                    className={`font-semibold ${
                      report.criteria.criterionB_marketValue.passes
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {report.criteria.criterionB_marketValue.passes ? 'PASS' : 'FAIL'}
                  </span>
                </div>
                <div className="text-sm font-semibold text-white font-mono-tabular">
                  {formatMoney(report.criteria.criterionB_marketValue.estimatedPriceUsd, currency)}
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {report.criteria.criterionB_marketValue.comparableSalesSummary}
                </p>
                <p className="text-xs text-zinc-500">
                  Origin: {report.criteria.criterionB_marketValue.naturalVsSynthetic}
                </p>
              </div>

              <div className="rounded-xl bg-[#131920] border border-white/10 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-400 font-medium">C. Field Findability</span>
                  <span
                    className={`font-semibold ${
                      report.criteria.criterionC_findability.passes
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {report.criteria.criterionC_findability.passes ? 'PASS' : 'FAIL'} ·{' '}
                    <span className="font-mono-tabular">{report.criteria.criterionC_findability.score}/100</span>
                  </span>
                </div>
                <div className="text-sm font-semibold text-white">
                  {report.criteria.criterionC_findability.accessibleSurfaceExposure
                    ? 'Accessible Surface Candidate'
                    : 'Low Surface Accessibility'}
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {report.criteria.criterionC_findability.findabilityAssessment}
                </p>
                <p className="text-xs text-zinc-500">
                  Regional: {report.criteria.criterionC_findability.regionalOccurrenceProbability}
                </p>
              </div>
            </div>
          </div>

          {/* Scientific & Physical Properties (Measured vs Reference Explicitly Labeled) */}
          <div>
            <h3 className="text-sm font-display font-semibold text-white mb-3">
              Mineralogical &amp; Physical Profile
            </h3>
            <div className="rounded-xl bg-[#131920] border border-white/10 divide-y divide-white/10">
              {[
                {
                  label: 'Chemical Formula & Composition',
                  value: `${report.properties.chemicalFormula} — ${report.properties.chemicalComposition}`,
                  tag: report.properties.chemicalSourceTag,
                },
                {
                  label: 'Mohs Hardness',
                  value: report.properties.mohsHardness,
                  tag: report.properties.hardnessSourceTag,
                },
                {
                  label: 'Density',
                  value: `${report.properties.densityGcm3} g/cm³`,
                  tag: report.properties.densitySourceTag,
                },
                {
                  label: 'Crystal System & Habit',
                  value: `${report.properties.crystalSystem} · ${report.properties.crystalHabit}`,
                  tag: 'Visual Estimate',
                },
                {
                  label: 'Streak / Luster / Transparency',
                  value: `Streak: ${report.properties.streakColor} · Luster: ${report.properties.luster} · ${report.properties.transparency}`,
                  tag: 'Visual + Reference',
                },
                {
                  label: 'Magnetic Properties',
                  value:
                    report.properties.magneticMeasuredUt !== null
                      ? `${report.properties.magneticProperties} (Measured: ${report.properties.magneticMeasuredUt.toFixed(1)} µT)`
                      : `${report.properties.magneticProperties} (Not measured on device)`,
                  tag: report.properties.magneticSourceTag,
                },
                {
                  label: 'Electrical Conductivity',
                  value: report.properties.electricalConductivity,
                  tag: 'Reference Database',
                },
                {
                  label: 'Natural vs. Synthetic',
                  value: report.properties.naturalOrSynthetic,
                  tag: 'Visual Estimate',
                },
              ].map((row) => (
                <div
                  key={row.label}
                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"
                >
                  <div className="text-xs text-zinc-400">{row.label}</div>
                  <div className="text-sm text-zinc-100 sm:text-right">
                    <span>{row.value}</span>
                    <span className="ml-2 text-[11px] text-emerald-400/90 font-mono-tabular">
                      [{row.tag}]
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Geological Context */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="rounded-xl bg-[#131920] border border-white/10 p-4 space-y-2">
              <div className="font-semibold text-white text-sm">Geological Formation &amp; Occurrences</div>
              <p className="text-zinc-300 leading-relaxed">
                <strong className="text-zinc-200">Formation:</strong> {report.properties.geologicalFormation}
              </p>
              <p className="text-zinc-300 leading-relaxed">
                <strong className="text-zinc-200">Environments:</strong> {report.properties.typicalEnvironments}
              </p>
              <p className="text-zinc-300 leading-relaxed">
                <strong className="text-zinc-200">Notable Localities:</strong> {report.properties.commonLocations}
              </p>
              <p className="text-zinc-300 leading-relaxed">
                <strong className="text-zinc-200">Industrial &amp; Collector Uses:</strong>{' '}
                {report.properties.industrialApplications}
              </p>
            </div>

            <div className="rounded-xl bg-[#131920] border border-white/10 p-4 space-y-3">
              <div>
                <div className="font-semibold text-white text-sm mb-1.5">Evidence Used</div>
                <ul className="space-y-1 text-zinc-300">
                  {report.evidenceUsed.map((ev, i) => (
                    <li key={i}>• {ev}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-amber-300 text-sm mb-1.5">
                  Scientific Uncertainties
                </div>
                <ul className="space-y-1 text-zinc-400">
                  {report.uncertainties.map((u, i) => (
                    <li key={i}>• {u}</li>
                  ))}
                </ul>
              </div>
              <div className="pt-2 border-t border-white/10 flex items-center gap-2 text-zinc-300 font-mono-tabular">
                <MapPin className="w-4 h-4 text-emerald-400 shrink-0" />
                {report.discoveryCoordinates.latitude !== null &&
                report.discoveryCoordinates.longitude !== null ? (
                  <span>
                    {report.discoveryCoordinates.latitude.toFixed(5)},{' '}
                    {report.discoveryCoordinates.longitude.toFixed(5)}
                    {report.discoveryCoordinates.altitudeMeters !== null
                      ? ` · ${Math.round(report.discoveryCoordinates.altitudeMeters)}m`
                      : ''}
                  </span>
                ) : (
                  <span>Coordinates not recorded (GPS disabled/unavailable)</span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Footer Actions */}
        <div className="px-5 py-3.5 border-t border-white/10 bg-[#0A0D12] flex flex-wrap items-center justify-between gap-3 shrink-0 pb-safe">
          <button
            type="button"
            onClick={handleExportJson}
            className="min-h-[44px] px-4 rounded-xl border border-white/15 bg-white/5 text-zinc-200 text-sm font-medium inline-flex items-center gap-2 hover:bg-white/10 transition"
          >
            <Download className="w-4 h-4" />
            <span>Export Report</span>
          </button>

          {onSave && (
            <button
              type="button"
              onClick={onSave}
              disabled={alreadySaved}
              className={`min-h-[44px] px-5 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition ${
                alreadySaved
                  ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/30 cursor-default'
                  : 'bg-emerald-600 text-white hover:bg-emerald-500 active:scale-[0.98]'
              }`}
            >
              <BookmarkPlus className="w-4 h-4" />
              <span>{alreadySaved ? 'Saved to Collection' : 'Save Discovery'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
