import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import * as XLSX from 'xlsx';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { useTheme } from '../contexts/ThemeContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { PageHeader } from '../components/ui/PageHeader';
import { computeBatchDailyBalances, formatDisplayDate } from '../utils/farmCalculations';

export function AnalyticsPage() {
  const { hasUnitAccess } = useAuth();
  const { chartTheme } = useTheme();
  const {
    batches: allBatches,
    recentRecords: records,
    targets,
    farmConfig,
    fullDailyHistoryLoaded: fullHistoryLoaded,
    loadFullDailyHistory,
  } = useFarmData();
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const batches = useMemo(
    () => allBatches.filter((b) => hasUnitAccess(b.unitId || b.buildingName)),
    [allBatches, hasUnitAccess]
  );
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [fromDate, setFromDate] = useState('2025-01-01');
  const [toDate, setToDate] = useState('2025-08-31');
  const [mobileTab, setMobileTab] = useState<'hdp' | 'feed' | 'losses'>('hdp');

  useEffect(() => {
    if (!selectedBatchId && batches.length > 0) {
      const active = batches.find((x) => x.active && x.quantityReceived > 0) || batches[0];
      if (active) setSelectedBatchId(active.batchId);
    }
  }, [batches, selectedBatchId]);

  // Weekly HDP% vs Target for selected batch
  const weeklyHdpData = useMemo(() => {
    const batch = batches.find((b) => b.batchId === selectedBatchId);
    if (!batch) return [];
    const daily = computeBatchDailyBalances(batch, records);
    const byWeek = new Map<number, { eggs: number; birds: number; days: number }>();
    for (const d of daily) {
      if (d.ageWeeks <= 0) continue;
      const cur = byWeek.get(d.ageWeeks) ?? { eggs: 0, birds: 0, days: 0 };
      const saleable = (d.eggProduction?.cratesProduced ?? 0) * 30 + (d.eggProduction?.piecesProduced ?? 0);
      const rejected = (d.eggProduction?.crackedProduced ?? 0) + (d.eggProduction?.damagedProduced ?? 0);
      cur.eggs += saleable + rejected;
      cur.birds += d.openingBalance;
      cur.days += 1;
      byWeek.set(d.ageWeeks, cur);
    }
    return Array.from(byWeek.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([week, v]) => {
        const tgt = targets.find((t) => t.week === week)?.hdp ?? 0;
        const actual = v.birds > 0 ? (v.eggs / v.birds) * 100 : 0;
        return {
          week: `Wk ${week}`,
          actualHdp: Math.round(actual * 10) / 10,
          targetHdp: Math.round(tgt * 1000) / 10,
        };
      });
  }, [batches, records, targets, selectedBatchId]);

  // Dynamic Feed Usage Crosstab
  const feedSummary = useMemo(() => {
    const map = new Map<string, { date: string; totalBags: number; totalKg: number }>();
    for (const r of records) {
      if (r.recordDate < fromDate || r.recordDate > toDate) continue;
      const bags = (r.feedUsage || []).reduce((s, f) => s + f.bagUsed, 0);
      const kg = (r.feedUsage || []).reduce((s, f) => s + f.kilogramsUsed, 0);
      if (bags === 0 && kg === 0) continue;
      const cur = map.get(r.recordDate) ?? { date: r.recordDate, totalBags: 0, totalKg: 0 };
      cur.totalBags += bags;
      cur.totalKg += kg;
      map.set(r.recordDate, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [records, fromDate, toDate]);

  const mortalityByReason = useMemo(() => {
    const map = new Map<
      string,
      { reason: string; mortality: number; culled: number; lab: number; morning: number; afternoon: number; night: number }
    >();
    for (const r of records) {
      if (selectedBatchId && r.batchId !== selectedBatchId) continue;
      if (r.mortalityLogs && r.mortalityLogs.length > 0) {
        for (const m of r.mortalityLogs) {
          const cur = map.get(m.reason) ?? {
            reason: m.reason,
            mortality: 0,
            culled: 0,
            lab: 0,
            morning: 0,
            afternoon: 0,
            night: 0,
          };
          if (m.eventType === 'culled') cur.culled += m.count;
          else if (m.eventType === 'lab') cur.lab += m.count;
          else cur.mortality += m.count;
          const p = (m.period || '').toLowerCase();
          if (p.includes('morning')) cur.morning += m.count;
          else if (p.includes('afternoon')) cur.afternoon += m.count;
          else if (p.includes('night')) cur.night += m.count;
          map.set(m.reason, cur);
        }
      } else if (r.mortality > 0 || r.culled > 0 || r.lab > 0) {
        const key = 'Unknown (Historical)';
        const cur = map.get(key) ?? {
          reason: key,
          mortality: 0,
          culled: 0,
          lab: 0,
          morning: 0,
          afternoon: 0,
          night: 0,
        };
        cur.mortality += r.mortality;
        cur.culled += r.culled;
        cur.lab += r.lab;
        map.set(key, cur);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.mortality + b.culled + b.lab - (a.mortality + a.culled + a.lab));
  }, [records, selectedBatchId]);

  function exportFeedExcel() {
    const ws = XLSX.utils.json_to_sheet(
      feedSummary.map((row) => ({ ...row, date: formatDisplayDate(row.date, dateFormat) }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'FeedUsage');
    XLSX.writeFile(wb, `FeedUsage_${fromDate}_to_${toDate}.xlsx`);
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="hidden sm:block">
        <PageHeader
          eyebrow="Production Intelligence"
          title="Analytics & Performance Reports"
          description="Weekly HDP% vs breed target, daily feed consumption summaries, and mortality analysis."
          actions={
            !fullHistoryLoaded ? (
              <button type="button" onClick={loadFullDailyHistory} className="erp-btn-primary">
                Load Full Multi-Year History
              </button>
            ) : undefined
          }
        />
      </div>

      {/* Mobile Sticky Action & Section Switcher */}
      <div className="sticky top-13 z-20 -mx-3 flex items-center gap-1.5 border-b border-[var(--erp-border)] bg-[var(--erp-surface)]/95 px-3 py-2 backdrop-blur-sm md:hidden">
        <div className="grid flex-1 grid-cols-3 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800/80">
          {(
            [
              ['hdp', 'HDP Trend'],
              ['feed', 'Feed'],
              ['losses', 'Losses'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMobileTab(id)}
              className={`h-8 rounded-md px-2 text-xs font-semibold transition-colors ${
                mobileTab === id
                  ? 'bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {!fullHistoryLoaded && (
          <button
            type="button"
            onClick={loadFullDailyHistory}
            className="erp-btn-secondary !h-8 shrink-0 !px-2.5 text-xs"
          >
            Full History
          </button>
        )}
      </div>

      {/* Mobile Batch Selector for HDP & Losses tabs */}
      {(mobileTab === 'hdp' || mobileTab === 'losses') && (
        <div className="md:hidden">
          <select
            value={selectedBatchId}
            onChange={(e) => setSelectedBatchId(e.target.value)}
            aria-label="Select flock batch"
            className="erp-select !h-9 text-xs font-semibold"
          >
            {batches.map((b) => (
              <option key={b.batchId} value={b.batchId}>
                Batch: {b.batchId}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className={`erp-card space-y-3 p-3.5 sm:space-y-4 sm:p-5 ${mobileTab === 'hdp' ? 'block' : 'hidden md:block'}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Weekly Hen-Day Production (HDP %) vs Target
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Compares recorded egg yield against standard breed curve targets by flock age week.
            </p>
          </div>
          <select
            value={selectedBatchId}
            onChange={(e) => setSelectedBatchId(e.target.value)}
            aria-label="Select flock batch"
            className="erp-select hidden !w-auto md:block"
          >
            {batches.map((b) => (
              <option key={b.batchId} value={b.batchId}>
                {b.batchId}
              </option>
            ))}
          </select>
        </div>

        <div className="h-56 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={weeklyHdpData}>
              <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridStroke} />
              <XAxis
                dataKey="week"
                tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                stroke={chartTheme.axisStroke}
              />
              <YAxis
                unit="%"
                tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                stroke={chartTheme.axisStroke}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: chartTheme.tooltipBg,
                  borderColor: chartTheme.tooltipBorder,
                  color: chartTheme.tooltipText,
                  borderRadius: '0.75rem',
                }}
                labelStyle={{ color: chartTheme.tooltipLabel, fontWeight: 600 }}
              />
              <Legend wrapperStyle={{ fontSize: 12, color: chartTheme.tickFill }} />
              <Line
                type="monotone"
                dataKey="actualHdp"
                name="Actual HDP %"
                stroke={chartTheme.emerald}
                strokeWidth={2.5}
                dot={false}
              />
              <Line
                type="monotone"
                dataKey="targetHdp"
                name="Target HDP %"
                stroke={chartTheme.amber}
                strokeDasharray="4 4"
                strokeWidth={2}
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className={`erp-card space-y-3 p-3.5 sm:space-y-4 sm:p-5 ${mobileTab === 'feed' ? 'block' : 'hidden md:block'}`}>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Feed Usage Summary by Date</h2>
          <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
            <FormattedDateInput
              aria-label="Start date"
              value={fromDate}
              onChange={setFromDate}
              dateFormat={dateFormat}
              className="erp-input !h-8 text-xs sm:!w-auto"
            />
            <FormattedDateInput
              aria-label="End date"
              value={toDate}
              onChange={setToDate}
              dateFormat={dateFormat}
              className="erp-input !h-8 text-xs sm:!w-auto"
            />
            <button
              type="button"
              onClick={exportFeedExcel}
              className="erp-btn-primary col-span-2 !h-8 !px-3 text-xs sm:col-span-1"
            >
              <Download className="h-3.5 w-3.5" />
              Export Excel
            </button>
          </div>
        </div>

        {/* Mobile Feed Usage List */}
        <div className="divide-y divide-[var(--erp-border)] rounded-lg border border-[var(--erp-border)] md:hidden">
          {feedSummary.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No feed usage records in this date range.
            </p>
          ) : (
            feedSummary.slice(0, 60).map((r) => (
              <div key={r.date} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="text-xs font-medium tabular-nums text-slate-700 dark:text-slate-300">
                  {formatDisplayDate(r.date, dateFormat)}
                </span>
                <div className="text-right font-mono tabular-nums">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {r.totalBags.toFixed(2)} bags
                  </span>
                  <span className="ml-2 text-[11px] text-slate-500 dark:text-slate-400">
                    ({r.totalKg.toFixed(1)} kg)
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <div className="erp-table-wrap hidden max-h-80 overflow-y-auto md:block">
          <table className="erp-table">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>Date</th>
                <th className="text-right">Total Bags (25kg)</th>
                <th className="text-right">Total Kilograms</th>
              </tr>
            </thead>
            <tbody>
              {feedSummary.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                    No feed usage records in this date range.
                  </td>
                </tr>
              ) : (
                feedSummary.slice(0, 60).map((r) => (
                  <tr key={r.date}>
                    <td className="tabular-nums text-slate-700 dark:text-slate-300">
                      {formatDisplayDate(r.date, dateFormat)}
                    </td>
                    <td className="text-right font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                      {r.totalBags.toFixed(2)}
                    </td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.totalKg.toFixed(2)} kg
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className={`erp-card space-y-3 p-3.5 sm:space-y-4 sm:p-5 ${mobileTab === 'losses' ? 'block' : 'hidden md:block'}`}>
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Mortality &amp; Culls Breakdown ({selectedBatchId || 'All Batches'})
        </h2>

        {/* Mobile Mortality Cards */}
        <div className="divide-y divide-[var(--erp-border)] rounded-lg border border-[var(--erp-border)] md:hidden">
          {mortalityByReason.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No mortality or cull records for this batch.
            </p>
          ) : (
            mortalityByReason.map((m) => (
              <div key={m.reason} className="space-y-1.5 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">{m.reason}</span>
                  <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                    <span className="font-semibold text-red-600 dark:text-red-400">Mort {m.mortality}</span>
                    {m.culled > 0 && <span className="text-amber-700 dark:text-amber-400">Cull {m.culled}</span>}
                    {m.lab > 0 && <span className="text-violet-700 dark:text-violet-400">Lab {m.lab}</span>}
                  </div>
                </div>
                <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  Shift split: Morning {m.morning} · Afternoon {m.afternoon} · Night {m.night}
                </p>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <div className="erp-table-wrap hidden max-h-80 overflow-y-auto md:block">
          <table className="erp-table">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>Reason</th>
                <th className="text-right">Mortality</th>
                <th className="text-right">Culled</th>
                <th className="text-right">Lab</th>
                <th className="text-right">Morning</th>
                <th className="text-right">Afternoon</th>
                <th className="text-right">Night</th>
              </tr>
            </thead>
            <tbody>
              {mortalityByReason.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                    No mortality or cull records for this batch.
                  </td>
                </tr>
              ) : (
                mortalityByReason.map((m) => (
                  <tr key={m.reason}>
                    <td className="font-medium text-slate-900 dark:text-slate-100">{m.reason}</td>
                    <td className="text-right font-mono font-semibold tabular-nums text-red-600 dark:text-red-400">
                      {m.mortality}
                    </td>
                    <td className="text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {m.culled}
                    </td>
                    <td className="text-right font-mono tabular-nums text-violet-700 dark:text-violet-400">
                      {m.lab}
                    </td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {m.morning}
                    </td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {m.afternoon}
                    </td>
                    <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{m.night}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
