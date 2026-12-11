import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Copy, FileText, Lock, Share2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { PageHeader } from '../components/ui/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { getAllFeedStockAdjustments, getDailyRecordsByDate } from '../services/firestoreService';
import type { DailyRecord, FeedStockAdjustment } from '../types/farm';
import {
  calculateAgeWeeks,
  getMortalityTargetSinceArrival,
  computeBatchMetrics,
  computeEggTargetMetrics,
  extractPenFromBatchId,
  extractPenFromProductName,
  formatCrates,
  formatDisplayDate,
  getBatchClosingBalance,
} from '../utils/farmCalculations';
import { reconcileFeedLots } from '../utils/feedStockReconciliation';
import { userFriendlyError } from '../utils/userFriendlyError';
import { ComprehensiveReportBuilder } from '../features/comprehensive-report/ComprehensiveReportBuilder';

function shiftIsoDate(isoDate: string, days: number): string {
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : new Date().toISOString().slice(0, 10);
  const date = new Date(`${baseDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatEggCrateValue(totalEggs: number): string {
  const absolute = Math.abs(Math.round(totalEggs));
  const crates = Math.floor(absolute / 30);
  const pieces = absolute % 30;
  const sign = totalEggs < 0 ? '-' : '';
  if (crates === 0) return `${sign}${pieces}Pcs`;
  if (pieces === 0) return `${sign}${crates}`;
  return `${sign}${crates}Cr ${pieces}Pcs`;
}

export function DailyReportPage() {
  const { hasUnitAccess } = useAuth();
  const { batches, targets, farmConfig, recentRecords, recentOrders } = useFarmData();
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const [reportDate, setReportDate] = useState(() => recentRecords[0]?.recordDate || '2025-08-31');
  const [dayRecords, setDayRecords] = useState<DailyRecord[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const [selectedReport, setSelectedReport] = useState<'egg' | 'mortality' | 'feed' | 'comprehensive'>('egg');
  const [overviewTab, setOverviewTab] = useState<'summary' | 'stock'>('summary');
  const [isLoadingDate, setIsLoadingDate] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [feedAdjustments, setFeedAdjustments] = useState<FeedStockAdjustment[]>([]);
  const [feedAdjustmentsLoaded, setFeedAdjustmentsLoaded] = useState(false);
  const [feedAdjustmentsError, setFeedAdjustmentsError] = useState('');

  useEffect(() => {
    const cached = recentRecords.filter((r) => r.recordDate === reportDate);
    if (cached.length > 0) {
      setDayRecords(cached);
      setIsLoadingDate(false);
      setLoadError('');
    } else {
      let cancelled = false;
      setIsLoadingDate(true);
      setLoadError('');
      getDailyRecordsByDate(reportDate)
        .then((records) => {
          if (!cancelled) setDayRecords(records);
        })
        .catch((error) => {
          if (!cancelled) {
            setDayRecords([]);
            setLoadError(userFriendlyError(error, 'load production records for this date'));
          }
        })
        .finally(() => {
          if (!cancelled) setIsLoadingDate(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [reportDate, recentRecords]);

  useEffect(() => {
    let cancelled = false;
    getAllFeedStockAdjustments()
      .then((adjustments) => {
        if (!cancelled) setFeedAdjustments(adjustments);
      })
      .catch((error) => {
        if (!cancelled) setFeedAdjustmentsError(userFriendlyError(error, 'load feed stock adjustments'));
      })
      .finally(() => {
        if (!cancelled) setFeedAdjustmentsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const allAuthorizedPens = useMemo(() => {
    const fromStruct = (farmConfig?.structure ?? [])
      .filter((u) => u.active && ['pen', 'brooder', 'house'].includes(u.unitType))
      .map((u) => u.name);
    const base = fromStruct.length > 0 ? fromStruct : ['Pen 1', 'Pen 2', 'Pen 3', 'Pen 4'];
    return base.filter((p) => hasUnitAccess(p));
  }, [farmConfig, hasUnitAccess]);

  const pensWithDataOnDate = useMemo(
    () =>
      allAuthorizedPens.filter((pen) =>
        dayRecords.some((r) => (r.unitName || extractPenFromBatchId(r.batchId)) === pen)
      ),
    [allAuthorizedPens, dayRecords]
  );

  const hasPendingRecords = useMemo(
    () =>
      dayRecords.some((r) => {
        const pen = r.unitName || extractPenFromBatchId(r.batchId);
        return hasUnitAccess(r.unitId || pen) && (r.approvalStatus ?? 'approved') === 'pending';
      }),
    [dayRecords, hasUnitAccess]
  );

  const { penRows, storeRows, feedStoreRows, eggWhatsapp, mortalityWhatsapp, feedWhatsapp } = useMemo(() => {
    const dObj = new Date(`${reportDate}T00:00:00`);
    const weekday = dObj.toLocaleDateString('en-US', { weekday: 'long' });
    const dateHeading = `${weekday}, ${formatDisplayDate(reportDate, dateFormat)}`;
    const productionByPen = new Map<string, number>();
    recentRecords
      .filter((record) => record.recordDate <= reportDate)
      .forEach((record) => {
        if (!record.eggProduction) return;
        const pen = record.unitName || extractPenFromBatchId(record.batchId);
        const eggs = record.eggProduction.cratesProduced * 30 + record.eggProduction.piecesProduced;
        productionByPen.set(pen, (productionByPen.get(pen) ?? 0) + eggs);
      });
    const soldByPen = new Map<string, number>();
    recentOrders
      .filter((order) => order.recordDate <= reportDate && ['Sale', 'Return'].includes(order.orderType) && !['Cancelled', 'Draft'].includes(order.status ?? 'Posted'))
      .forEach((order) => {
        const sign = order.orderType === 'Return' ? -1 : 1;
        order.items.forEach((item) => {
          if (!item.productName.startsWith('Pen ')) return;
          const pen = extractPenFromProductName(item.productName);
          soldByPen.set(pen, (soldByPen.get(pen) ?? 0) + sign * Math.round(item.quantity * 30));
        });
      });
    const asOfBatchBalance = (batchId: string, quantityReceived: number) => {
      const batch = batches.find((item) => item.batchId === batchId);
      return batch ? getBatchClosingBalance(batch, recentRecords, reportDate) : quantityReceived;
    };
    const asOfBatchLosses = (batchId: string) => {
      const batch = batches.find((item) => item.batchId === batchId);
      if (!batch) return 0;
      const recordsThroughDate = recentRecords.filter((record) => record.batchId === batchId && record.recordDate <= reportDate);
      return computeBatchMetrics(batch, recordsThroughDate).losses;
    };

    const pRows = pensWithDataOnDate.map((pen) => {
      const rec = dayRecords.find((r) => (r.unitName || extractPenFromBatchId(r.batchId)) === pen)!;
      const batch = batches.find((b) => b.batchId === rec.batchId);
      const age = batch ? calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, reportDate) : null;
      const bal = batch ? asOfBatchBalance(batch.batchId, batch.quantityReceived) : 0;
      const crates = rec.eggProduction?.cratesProduced ?? 0;
      const pieces = rec.eggProduction?.piecesProduced ?? 0;
      const cracked = rec.eggProduction?.crackedProduced ?? 0;
      const damaged = rec.eggProduction?.damagedProduced ?? 0;
      const metrics = age !== null ? computeEggTargetMetrics(bal, crates, pieces, age, targets, cracked, damaged) : null;
      const feedBags = (rec.feedUsage || []).reduce((s, f) => s + f.bagUsed, 0);
      const feedKg = (rec.feedUsage || []).reduce((s, f) => s + f.kilogramsUsed, 0);

      const targetRow = age !== null ? targets.find((t) => t.week === age) : undefined;
      const cumLosses = batch ? asOfBatchLosses(batch.batchId) : rec.mortality + rec.culled + rec.lab - rec.reconciliation;
      const cumMortalityPct = batch && batch.quantityReceived > 0 ? (cumLosses / batch.quantityReceived) * 100 : 0;
      const arrivalAgeWeeks = batch ? calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, batch.receivedDate) : age ?? 0;
      const mortalityTargetAvailable = batch !== undefined && targets.some((target) => target.week === arrivalAgeWeeks) && targets.some((target) => target.week === age);
      const targetMortalityPct = (batch ? getMortalityTargetSinceArrival(targets, arrivalAgeWeeks, age ?? arrivalAgeWeeks) : 0) * 100;

      const reasonCounts = new Map<string, number>();
      for (const m of rec.mortalityLogs || []) {
        if (m.count > 0) {
          const rName = m.reason || 'Unknown';
          reasonCounts.set(rName, (reasonCounts.get(rName) ?? 0) + m.count);
        }
      }
      const reasonsText =
        reasonCounts.size > 0
          ? Array.from(reasonCounts.entries())
              .map(([r, c]) => `${r} (${c})`)
              .join(', ')
          : rec.mortality + rec.culled + rec.lab > 0
            ? 'Unknown'
            : 'None';

      const actualIntakeG = bal > 0 ? (feedKg * 1000) / bal : 0;
      const targetIntakeMin = targetRow?.feedIntakeMin ?? 0;
      const targetIntakeMax = targetRow?.feedIntakeMax ?? 0;
      const targetIntakeMid = (targetIntakeMin + targetIntakeMax) / 2;
      const grossEggs = metrics?.grossEggs ?? crates * 30 + pieces + cracked + damaged;
      const actualFcrGPerEgg = grossEggs > 0 ? (feedKg * 1000) / grossEggs : 0;
      const expectedFcrGPerEgg =
        targetRow && targetRow.fccrEgg > 0
          ? targetRow.fccrEgg
          : targetRow && targetRow.hdp > 0 && targetIntakeMid > 0
            ? targetIntakeMid / targetRow.hdp
            : 0;

      return {
        pen,
        age,
        liveBirds: bal,
        eggs: crates * 30 + pieces,
        targetCrates: metrics?.targetCrates ?? 0,
        mortality: rec.mortality ?? 0,
        culled: rec.culled ?? 0,
        lab: rec.lab ?? 0,
        sold: rec.sold ?? 0,
        cumMortalityPct,
        targetMortalityPct,
        mortalityTargetAvailable,
        reasonsText,
        feedBags,
        feedKg,
        feedGPerBirdDay: bal > 0 ? (feedBags * 25_000) / bal : 0,
        actualIntakeG,
        targetIntakeMin,
        targetIntakeMax,
        actualFcrGPerEgg,
        expectedFcrGPerEgg,
      };
    });

    const sRows = allAuthorizedPens
      .map((pen) => ({
        pen,
        hasRecord: pensWithDataOnDate.includes(pen),
        balanceEggs: (productionByPen.get(pen) ?? 0) - (soldByPen.get(pen) ?? 0),
      }))
      .filter((s) => s.hasRecord || s.balanceEggs !== 0);

    const eggRows = pRows.filter((row) => row.age !== null && row.age > 17);
    const eggPens = new Set(eggRows.map((row) => row.pen));
    const eggStoreRows = sRows.filter((row) => eggPens.has(row.pen));
    const totalProdEggs = eggRows.reduce((s, x) => s + x.eggs, 0);
    const totalTarget = eggRows.reduce((s, x) => s + x.targetCrates, 0);
    const totalBalEggs = eggStoreRows.reduce((s, x) => s + x.balanceEggs, 0);

    const eggLines: string[] = [`*🥚 EGG PRODUCTION*`, `*${dateHeading}*`, ''];
    if (eggRows.length === 0) eggLines.push('_No production records for birds older than 17 weeks._');
    for (const r of eggRows) {
      const ageLabel = r.age !== null ? `${r.age} weeks` : 'Age unavailable';
      eggLines.push(`*${r.pen} — ${ageLabel}*`);
      eggLines.push(`        Prod.: ${formatEggCrateValue(r.eggs)} · Tgt.: ${r.targetCrates} Crt`);
    }
    eggLines.push('', `*Total: ${formatEggCrateValue(totalProdEggs)}* _(Tgt.: ${totalTarget} Crt)_`);
    eggLines.push('', `*📦 EGG CLOSING STOCK — AS OF ${formatDisplayDate(reportDate, dateFormat)}*`, '*Store balance*');
    if (eggStoreRows.length === 0) eggLines.push('_No egg store data for pens with birds older than 17 weeks._');
    for (const s of eggStoreRows) {
      eggLines.push(`${s.pen} — ${formatEggCrateValue(s.balanceEggs)}`);
    }
    eggLines.push(`*Store balance: ${formatEggCrateValue(totalBalEggs)}*`);

    const mortLines: string[] = [`*${dateHeading}*`, `📉 *DAILY MORTALITY & LOSSES*`, ''];
    let totMort = 0; let totCull = 0; let totLab = 0; let totSold = 0;
    for (const r of pRows) {
      totMort += r.mortality;
      totCull += r.culled;
      totLab += r.lab;
      totSold += r.sold;
      const ageLabel = r.age !== null ? ` (${r.age}wks)` : '';
      const mortBadge = r.mortalityTargetAvailable ? (r.cumMortalityPct <= r.targetMortalityPct ? '✅' : '⚠️') : '';
      mortLines.push(`*${r.pen}${ageLabel}*`);
      mortLines.push(`• Today: Mort ${r.mortality} | Cull ${r.culled} | Lab ${r.lab} | Sold ${r.sold}`);
      mortLines.push(`• Reasons: ${r.reasonsText}`);
      mortLines.push(
        `• Cum. Mortality: ${r.cumMortalityPct.toFixed(2)}%${r.mortalityTargetAvailable ? ` (Target: ${r.targetMortalityPct.toFixed(1)}%) ${mortBadge}` : ''}`
      );
      mortLines.push('');
    }
    mortLines.push(`_*TOTAL TODAY: Mort ${totMort} | Cull ${totCull} | Lab ${totLab} | Sold ${totSold}*_`);

    const feedLines: string[] = [`*🌾 FEED USAGE & STOCK REPORT*`, `*${dateHeading}*`];
    let totBags = 0; let totKg = 0;
    for (const r of pRows) {
      totBags += r.feedBags;
      totKg += r.feedKg;
    }
    const recordsThroughDate = recentRecords.filter((record) => record.recordDate <= reportDate);
    const ordersThroughDate = recentOrders.filter((order) => order.recordDate <= reportDate);
    const historicalLots = reconcileFeedLots(ordersThroughDate, recordsThroughDate, undefined);
    const historicalLotsById = new Map(historicalLots.map((lot) => [lot.id, lot]));
    for (const adjustment of feedAdjustments) {
      if (adjustment.adjustmentDate <= reportDate && !historicalLotsById.has(adjustment.productUniqueId)) {
        historicalLotsById.set(adjustment.productUniqueId, {
          id: adjustment.productUniqueId,
          productName: adjustment.productName,
          purchased: 0,
          used: 0,
          adjustments: 0,
          balance: 0,
          unitCost: adjustment.unitCost,
          stockValue: 0,
        });
      }
    }
    const feedBalanceByProduct = new Map<string, { name: string; balance: number }>();
    [...historicalLotsById.values()].forEach((lot) => {
      const netAdjustments = feedAdjustments
        .filter((adjustment) => adjustment.productUniqueId === lot.id && adjustment.adjustmentDate <= reportDate)
        .reduce((sum, adjustment) => sum + (adjustment.direction === 'in' ? adjustment.quantity : -adjustment.quantity), 0);
      const key = lot.productName.trim().toLowerCase();
      const product = feedBalanceByProduct.get(key) ?? { name: lot.productName, balance: 0 };
      product.balance += lot.balance + netAdjustments;
      feedBalanceByProduct.set(key, product);
    });
    const currentFeedProducts = [...feedBalanceByProduct.values()]
      .filter((feed) => Math.abs(feed.balance) > 0.000001)
      .sort((a, b) => a.name.localeCompare(b.name));
    feedLines.push('', `*FEED STORE BALANCE — END OF DAY (${formatDisplayDate(reportDate, dateFormat)})*`);
    if (currentFeedProducts.length === 0) feedLines.push('No feed stock balance recorded by this date.');
    else currentFeedProducts.forEach((feed) => feedLines.push(`• ${feed.name}: *${feed.balance.toFixed(2)} bags*`));
    feedLines.push(`*Total store balance: ${currentFeedProducts.reduce((sum, feed) => sum + feed.balance, 0).toFixed(2)} bags*`);

    feedLines.push('', '*DAILY FEED USE*');
    for (const r of pRows) {
      const intakeTargetStr =
        r.targetIntakeMax > 0 ? ` _(Target: ${r.targetIntakeMin.toFixed(0)}–${r.targetIntakeMax.toFixed(0)} g/b/d)_` : '';
      const fcrTargetStr = r.expectedFcrGPerEgg > 0 ? ` _(Expected: ${r.expectedFcrGPerEgg.toFixed(0)} g/egg)_` : '';
      const fcrBadge =
        r.expectedFcrGPerEgg > 0 && r.actualFcrGPerEgg > 0
          ? r.actualFcrGPerEgg <= r.expectedFcrGPerEgg ? ' ✅' : ' ⚠️'
          : '';
      const usedKg = r.feedKg > 0 ? r.feedKg : r.feedBags * 25;
      const usedDisplay =
        usedKg <= 25
          ? `${usedKg.toLocaleString(undefined, { maximumFractionDigits: 1 })} kg`
          : `${(r.feedBags > 0 ? r.feedBags : usedKg / 25).toLocaleString(undefined, { maximumFractionDigits: 2 })} bags`;
      feedLines.push(`*${r.pen} — ${r.liveBirds.toLocaleString()} birds*`);
      feedLines.push(`• Used: *${usedDisplay}* · Intake: *${r.actualIntakeG.toFixed(1)} g/b/d*${intakeTargetStr}`);
      feedLines.push(`• FCR: *${r.actualFcrGPerEgg > 0 ? `${r.actualFcrGPerEgg.toLocaleString(undefined, { maximumFractionDigits: 0 })} g/egg` : 'N/A'}*${fcrTargetStr}${fcrBadge}`);
    }
    const totalFeedGrams = pRows.reduce((sum, row) => sum + (row.feedKg > 0 ? row.feedKg * 1000 : row.feedBags * 25_000), 0);
    const totalBirdsForIntake = pRows.reduce((sum, row) => sum + row.liveBirds, 0);
    const weightedIntake = totalBirdsForIntake > 0 ? totalFeedGrams / totalBirdsForIntake : 0;
    feedLines.push('', `_*TOTAL DAILY USE: ${totBags.toFixed(2)} bags (${totKg.toFixed(1)} kg)*_`);
    feedLines.push(`*Weighted intake: ${weightedIntake.toFixed(1)} g/b/d*`);

    return {
      penRows: pRows,
      storeRows: sRows,
      feedStoreRows: currentFeedProducts,
      eggWhatsapp: eggLines.join('\n'),
      mortalityWhatsapp: mortLines.join('\n'),
      feedWhatsapp: feedLines.join('\n'),
    };
  }, [reportDate, dateFormat, pensWithDataOnDate, allAuthorizedPens, dayRecords, batches, recentRecords, recentOrders, targets, feedAdjustments]);

  async function copySummary(key: string, text: string) {
    if (hasPendingRecords) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setCopyMessage('Report copied. You can paste it into WhatsApp.');
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
        setCopyMessage('');
      }, 2500);
    } catch {
      setCopyMessage('Could not copy automatically. Select the report text and copy it.');
    }
  }

  const reports = [
    { key: 'egg', title: 'Egg Production & Store Balance', text: eggWhatsapp },
    { key: 'mortality', title: 'Mortality, Culls & Lab Report', text: mortalityWhatsapp },
    { key: 'feed', title: 'Feed Usage & Stock', text: feedWhatsapp },
  ] as const;
  const activeReport = reports.find((report) => report.key === selectedReport) ?? reports[0];

  const mobileReports = [
    { key: 'egg', shortLabel: 'Eggs', title: 'Egg Production & Store Balance' },
    { key: 'mortality', shortLabel: 'Losses', title: 'Mortality, Culls & Lab Report' },
    { key: 'feed', shortLabel: 'Feed', title: 'Feed Usage & Stock' },
  ] as const;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="hidden sm:block">
        <PageHeader
          eyebrow="Farm Operations"
          title="Daily WhatsApp Reports"
          description="Daily production, mortality, stock balances, and multi-page performance PDF exports."
        />
      </div>

      {/* Frozen Mobile Report Switcher */}
      <div className="sticky top-13 z-20 -mx-3 border-b border-[var(--erp-border)] bg-[var(--erp-bg)]/95 px-3 py-2 backdrop-blur md:hidden">
        <div className="grid grid-cols-4 gap-1 rounded-xl border border-[var(--erp-border)] bg-[var(--erp-surface)] p-1" role="tablist" aria-label="WhatsApp report type">
          {mobileReports.map((report) => (
            <button
              key={report.key}
              type="button"
              role="tab"
              aria-selected={selectedReport === report.key}
              onClick={() => setSelectedReport(report.key)}
              className={`h-8 rounded-lg px-1.5 text-xs font-semibold transition ${
                selectedReport === report.key
                  ? 'bg-emerald-700 text-white shadow-xs dark:bg-emerald-600'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {report.shortLabel}
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={selectedReport === 'comprehensive'}
            onClick={() => setSelectedReport('comprehensive')}
            className={`h-8 rounded-lg px-1.5 text-xs font-semibold transition ${
              selectedReport === 'comprehensive'
                ? 'bg-emerald-700 text-white shadow-xs dark:bg-emerald-600'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Full PDF
          </button>
        </div>
      </div>

      {/* Mobile Compact Date Stepper */}
      {selectedReport !== 'comprehensive' && (
        <div className="erp-card p-2.5 md:hidden">
          <div className="flex items-stretch gap-1.5">
            <button
              type="button"
              aria-label="Previous day"
              onClick={() => setReportDate((date) => shiftIsoDate(date, -1))}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 active:bg-slate-100 dark:border-slate-700 dark:bg-[#131C26] dark:text-slate-200"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0 flex-1">
              <FormattedDateInput
                aria-label="Report date"
                value={reportDate}
                onChange={setReportDate}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    setReportDate((date) => shiftIsoDate(date, event.key === 'ArrowUp' ? 1 : -1));
                  }
                }}
                dateFormat={dateFormat}
                className="erp-input h-9 w-full text-center text-xs font-bold tabular-nums"
              />
            </div>
            <button
              type="button"
              aria-label="Next day"
              onClick={() => setReportDate((date) => shiftIsoDate(date, 1))}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 active:bg-slate-100 dark:border-slate-700 dark:bg-[#131C26] dark:text-slate-200"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Desktop Controls */}
      <div className="hidden space-y-2 md:block">
        {selectedReport !== 'comprehensive' && (
          <div className="erp-card flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
            <span className="min-w-0 text-sm font-medium text-slate-600 dark:text-slate-400">
              Report date{' '}
              <strong className="ml-1 tabular-nums text-slate-900 dark:text-slate-100">
                {formatDisplayDate(reportDate, dateFormat)}
              </strong>
            </span>
            <div className="flex min-w-0 shrink-0 items-stretch gap-1.5">
              <button
                type="button"
                aria-label="Previous day"
                title="Previous day"
                onClick={() => setReportDate((date) => shiftIsoDate(date, -1))}
                className="erp-btn-secondary px-2 py-1.5"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <FormattedDateInput
                aria-label="Report date"
                value={reportDate}
                onChange={setReportDate}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    setReportDate((date) => shiftIsoDate(date, event.key === 'ArrowUp' ? 1 : -1));
                  }
                }}
                dateFormat={dateFormat}
                className="erp-input w-44"
              />
              <button
                type="button"
                aria-label="Next day"
                title="Next day"
                onClick={() => setReportDate((date) => shiftIsoDate(date, 1))}
                className="erp-btn-secondary px-2 py-1.5"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        <div className="erp-card flex items-center gap-1.5 overflow-x-auto p-1.5" role="tablist" aria-label="WhatsApp report type">
          {reports.map((report) => (
            <button
              key={report.key}
              type="button"
              role="tab"
              aria-selected={selectedReport === report.key}
              onClick={() => setSelectedReport(report.key)}
              className={`min-h-9 shrink-0 rounded-lg px-3 py-2 text-sm font-semibold transition ${
                selectedReport === report.key
                  ? 'bg-emerald-700 text-white shadow-xs dark:bg-emerald-600'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {report.title}
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={selectedReport === 'comprehensive'}
            onClick={() => setSelectedReport('comprehensive')}
            className={`min-h-9 shrink-0 rounded-lg px-3 py-2 text-sm font-semibold transition ${
              selectedReport === 'comprehensive'
                ? 'bg-emerald-700 text-white shadow-xs dark:bg-emerald-600'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Comprehensive Farm Report
          </button>
        </div>
      </div>

      {selectedReport !== 'comprehensive' && hasPendingRecords && (
        <div className="erp-banner-warning flex items-center gap-3 text-xs sm:text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0 sm:h-5 sm:w-5" />
          <div>
            <strong>Pending Approval Detected:</strong> Records for <strong>{formatDisplayDate(reportDate, dateFormat)}</strong> are still <em>Pending</em>. Copy &amp; WhatsApp Send are locked until approved.
          </div>
        </div>
      )}

      {copyMessage && (
        <div role="status" aria-live="polite" className="erp-banner-success">
          {copyMessage}
        </div>
      )}
      {loadError && (
        <div role="alert" className="erp-banner-error">
          Could not load records for {formatDisplayDate(reportDate, dateFormat)}. {loadError}
        </div>
      )}

      {selectedReport === 'comprehensive' ? (
        <ComprehensiveReportBuilder />
      ) : (
        <div className="flex flex-col gap-4 sm:gap-5">
          {/* WhatsApp Preview: First on mobile, second on desktop */}
          <div className="erp-card order-1 p-3.5 sm:p-5 md:order-2" role="tabpanel" aria-label={activeReport.title}>
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 sm:text-base">{activeReport.title}</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Preview of the message ready to copy or share on WhatsApp.
                </p>
              </div>
              {hasPendingRecords ? (
                <span className="hidden items-center gap-1.5 self-start rounded-lg border border-[var(--erp-border)] bg-[var(--erp-surface-2)] px-3 py-2 text-xs font-medium text-slate-500 dark:text-slate-400 md:inline-flex">
                  <Lock className="h-3.5 w-3.5" /> Locked while records are pending
                </span>
              ) : (
                <div className="hidden gap-2 md:flex">
                  <button
                    type="button"
                    onClick={() => copySummary(activeReport.key, activeReport.text)}
                    className="erp-btn-primary"
                  >
                    {copiedKey === activeReport.key ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {copiedKey === activeReport.key ? 'Copied' : 'Copy report'}
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(activeReport.text)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-green-600 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-green-700"
                  >
                    <Share2 className="h-4 w-4" /> Share to WhatsApp
                  </a>
                </div>
              )}
            </div>

            {isLoadingDate || (selectedReport === 'feed' && !feedAdjustmentsLoaded) ? (
              <div className="erp-card-muted p-6 text-center text-sm text-slate-500 dark:text-slate-400" role="status">
                Loading report for {formatDisplayDate(reportDate, dateFormat)}…
              </div>
            ) : selectedReport === 'feed' && feedAdjustmentsError ? (
              <div role="alert" className="erp-banner-warning">
                Feed stock adjustments could not be loaded, so this date’s closing balance may be incomplete. {feedAdjustmentsError}
              </div>
            ) : !loadError && penRows.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No production records for this date"
                description="Choose another date to preview its WhatsApp report."
              />
            ) : (
              <textarea
                aria-label={`${activeReport.title} message preview`}
                readOnly
                value={activeReport.text}
                rows={Math.min(24, Math.max(10, activeReport.text.split('\n').length))}
                className="erp-textarea font-mono text-xs leading-relaxed sm:text-sm"
              />
            )}
          </div>

          {/* Overview Summary & Stock: Second on mobile, first on desktop */}
          <section className="erp-card order-2 overflow-hidden md:order-1">
            <div className="flex border-b border-[var(--erp-border)] px-3 pt-1.5 sm:px-4 sm:pt-2" role="tablist" aria-label="Daily overview">
              {(['summary', 'stock'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={overviewTab === key}
                  onClick={() => setOverviewTab(key)}
                  className={`border-b-2 px-3.5 py-2 text-xs font-semibold capitalize transition sm:px-4 sm:py-2.5 sm:text-sm ${
                    overviewTab === key
                      ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {key === 'summary' ? 'Pen Summary' : 'Closing Stock'}
                </button>
              ))}
            </div>

            <div className="p-3.5 sm:p-5">
              {overviewTab === 'summary' && (
                <div>
                  <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 sm:mb-3 sm:text-sm sm:normal-case sm:tracking-normal sm:text-slate-800 sm:dark:text-slate-100">
                    Active Pens ({formatDisplayDate(reportDate, dateFormat)})
                  </h2>

                  {/* Mobile Pen Summary Cards */}
                  <div className="space-y-2 md:hidden">
                    {penRows.map((r) => (
                      <div key={r.pen} className="erp-card-muted p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{r.pen}</span>
                          <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                            {r.age !== null ? `${r.age} wks` : '—'} · {r.liveBirds.toLocaleString()} birds
                          </span>
                        </div>
                        <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <span className="block text-[10px] text-slate-400">Eggs (Tgt {r.targetCrates})</span>
                            <strong className="font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                              {formatCrates(r.eggs)}
                            </strong>
                          </div>
                          <div>
                            <span className="block text-[10px] text-slate-400">Mort</span>
                            <strong className={`font-bold tabular-nums ${r.mortality > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-300'}`}>
                              {r.mortality}
                            </strong>
                          </div>
                          <div>
                            <span className="block text-[10px] text-slate-400">Feed</span>
                            <strong className="font-bold text-slate-800 tabular-nums dark:text-slate-200">
                              {r.feedBags.toFixed(1)} bg
                            </strong>
                          </div>
                        </div>
                      </div>
                    ))}
                    {penRows.length === 0 && (
                      <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                        No pen records logged for this date.
                      </p>
                    )}
                  </div>

                  {/* Desktop Pen Summary Table */}
                  <div className="erp-table-wrap hidden md:block">
                    <table className="erp-table min-w-[34rem]">
                      <thead>
                        <tr>
                          <th>Pen</th>
                          <th className="text-right">Age</th>
                          <th className="text-right">Eggs</th>
                          <th className="text-right">Target</th>
                          <th className="text-right">Mort</th>
                          <th className="text-right">Feed (bg)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {penRows.map((r) => (
                          <tr key={r.pen}>
                            <td className="font-semibold text-slate-900 dark:text-slate-100">{r.pen}</td>
                            <td className="text-right tabular-nums">{r.age !== null ? `${r.age} wks` : '-'}</td>
                            <td className="text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                              {formatCrates(r.eggs)}
                            </td>
                            <td className="text-right tabular-nums">{r.targetCrates}</td>
                            <td className="text-right tabular-nums text-red-600 dark:text-red-400">{r.mortality}</td>
                            <td className="text-right tabular-nums">{r.feedBags.toFixed(1)}</td>
                          </tr>
                        ))}
                        {penRows.length === 0 && (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                              No pen records logged for this date.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {overviewTab === 'stock' && (
                <div>
                  <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 sm:mb-3 sm:text-sm sm:normal-case sm:tracking-normal sm:text-slate-800 sm:dark:text-slate-100">
                    Closing Stock Balances
                  </h2>
                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Egg Closing Stock
                      </h3>
                      <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">
                        As of {formatDisplayDate(reportDate, dateFormat)}
                      </p>
                      <div className="space-y-1.5 md:hidden">
                        {storeRows.map((s) => (
                          <div key={s.pen} className="erp-card-muted flex items-center justify-between px-3 py-2 text-xs">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">{s.pen}</span>
                            <span className="font-bold tabular-nums text-amber-700 dark:text-amber-400">{formatCrates(s.balanceEggs)}</span>
                          </div>
                        ))}
                        {storeRows.length === 0 && (
                          <p className="py-3 text-center text-xs text-slate-500 dark:text-slate-400">No egg stock recorded.</p>
                        )}
                      </div>
                      <div className="erp-table-wrap hidden md:block">
                        <table className="erp-table">
                          <thead>
                            <tr>
                              <th>Pen</th>
                              <th className="text-right">Balance</th>
                            </tr>
                          </thead>
                          <tbody>
                            {storeRows.map((s) => (
                              <tr key={s.pen}>
                                <td className="font-medium text-slate-900 dark:text-slate-100">{s.pen}</td>
                                <td className="text-right font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                                  {formatCrates(s.balanceEggs)}
                                </td>
                              </tr>
                            ))}
                            {storeRows.length === 0 && (
                              <tr>
                                <td colSpan={2} className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                                  No egg stock recorded.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Feed Store Balance
                      </h3>
                      <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">
                        End-of-day {formatDisplayDate(reportDate, dateFormat)}
                      </p>
                      <div className="space-y-1.5 md:hidden">
                        {feedStoreRows.map((feed) => (
                          <div key={feed.name} className="erp-card-muted flex items-center justify-between gap-2 px-3 py-2 text-xs">
                            <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{feed.name}</span>
                            <span
                              className={`shrink-0 font-bold tabular-nums ${
                                feed.balance < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {feed.balance.toFixed(2)} bg
                            </span>
                          </div>
                        ))}
                        {feedStoreRows.length > 0 && (
                          <div className="flex items-center justify-between rounded-lg border border-[var(--erp-border)] bg-[var(--erp-surface-2)] px-3 py-2 text-xs font-bold">
                            <span>Total Feed</span>
                            <span className="tabular-nums">
                              {feedStoreRows.reduce((sum, feed) => sum + feed.balance, 0).toFixed(2)} bg
                            </span>
                          </div>
                        )}
                        {feedStoreRows.length === 0 && (
                          <p className="py-3 text-center text-xs text-slate-500 dark:text-slate-400">No feed stock recorded.</p>
                        )}
                      </div>
                      <div className="erp-table-wrap hidden md:block">
                        <table className="erp-table">
                          <thead>
                            <tr>
                              <th>Feed</th>
                              <th className="text-right">Balance (bags)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {feedStoreRows.map((feed) => (
                              <tr key={feed.name}>
                                <td className="font-medium text-slate-900 dark:text-slate-100">{feed.name}</td>
                                <td
                                  className={`text-right font-semibold tabular-nums ${
                                    feed.balance < 0
                                      ? 'text-red-600 dark:text-red-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }`}
                                >
                                  {feed.balance.toFixed(2)}
                                </td>
                              </tr>
                            ))}
                            {feedStoreRows.length === 0 && (
                              <tr>
                                <td colSpan={2} className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                                  No feed stock recorded.
                                </td>
                              </tr>
                            )}
                          </tbody>
                          {feedStoreRows.length > 0 && (
                            <tfoot className="border-t border-[var(--erp-border)] bg-[var(--erp-surface-2)] font-semibold">
                              <tr>
                                <td className="px-3.5 py-2.5">Total</td>
                                <td className="px-3.5 py-2.5 text-right tabular-nums">
                                  {feedStoreRows.reduce((sum, feed) => sum + feed.balance, 0).toFixed(2)}
                                </td>
                              </tr>
                            </tfoot>
                          )}
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Frozen Mobile Bottom Action Bar */}
          <div className="sticky bottom-[calc(3.25rem+1px+env(safe-area-inset-bottom))] z-20 -mx-3 order-3 border-t border-[var(--erp-border)] bg-[var(--erp-surface)]/95 px-3 py-2 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] backdrop-blur dark:shadow-[0_-4px_16px_rgba(0,0,0,0.35)] md:hidden">
            {hasPendingRecords ? (
              <div className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--erp-border)] bg-[var(--erp-surface-2)] px-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Lock className="h-3.5 w-3.5" /> Locked while records are pending
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => copySummary(activeReport.key, activeReport.text)}
                  className="erp-btn-primary h-9 text-xs shadow-sm"
                >
                  {copiedKey === activeReport.key ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey === activeReport.key ? 'Copied' : 'Copy Report'}
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(activeReport.text)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-green-600 px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-green-700"
                >
                  <Share2 className="h-3.5 w-3.5" /> Share WhatsApp
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
