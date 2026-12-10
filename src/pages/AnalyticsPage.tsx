import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import * as XLSX from 'xlsx';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { computeBatchDailyBalances, formatDisplayDate } from '../utils/farmCalculations';

export function AnalyticsPage() {
  const { hasUnitAccess } = useAuth();
  const { batches: allBatches, recentRecords: records, targets, farmConfig, fullDailyHistoryLoaded: fullHistoryLoaded, loadFullDailyHistory } = useFarmData();
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const batches = useMemo(
    () => allBatches.filter((b) => hasUnitAccess(b.unitId || b.buildingName)),
    [allBatches, hasUnitAccess]
  );
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [fromDate, setFromDate] = useState('2025-01-01');
  const [toDate, setToDate] = useState('2025-08-31');

  useEffect(() => {
    if (!selectedBatchId && batches.length > 0) {
      const active = batches.find((x) => x.active && x.quantityReceived > 0) || batches[0];
      if (active) setSelectedBatchId(active.batchId);
    }
  }, [batches, selectedBatchId]);

  // Weekly HDP% vs Target for selected batch (replaces qryDailyRecordsEgg2)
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

  // Dynamic Feed Usage Crosstab (replaces frm_Print / qryDynamicFeedUsage)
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
    const map = new Map<string, { reason: string; mortality: number; culled: number; lab: number; morning: number; afternoon: number; night: number }>();
    for (const r of records) {
      if (selectedBatchId && r.batchId !== selectedBatchId) continue;
      if (r.mortalityLogs && r.mortalityLogs.length > 0) {
        for (const m of r.mortalityLogs) {
          const cur = map.get(m.reason) ?? { reason: m.reason, mortality: 0, culled: 0, lab: 0, morning: 0, afternoon: 0, night: 0 };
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
        const cur = map.get(key) ?? { reason: key, mortality: 0, culled: 0, lab: 0, morning: 0, afternoon: 0, night: 0 };
        cur.mortality += r.mortality;
        cur.culled += r.culled;
        cur.lab += r.lab;
        map.set(key, cur);
      }
    }
    return Array.from(map.values()).sort((a, b) => (b.mortality + b.culled + b.lab) - (a.mortality + a.culled + a.lab));
  }, [records, selectedBatchId]);

  function exportFeedExcel() {
    const ws = XLSX.utils.json_to_sheet(feedSummary.map((row) => ({ ...row, date: formatDisplayDate(row.date, dateFormat) })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'FeedUsage');
    XLSX.writeFile(wb, `FeedUsage_${fromDate}_to_${toDate}.xlsx`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Analytics & Performance Reports</h1>
          <p className="text-sm text-slate-500">Weekly HDP% vs Breed Target & Feed Consumption Summaries</p>
        </div>
        {!fullHistoryLoaded && (
          <button
            onClick={loadFullDailyHistory}
            className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium rounded-lg"
          >
            Load Full Multi-Year History
          </button>
        )}
      </div>

      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-slate-800">Weekly Hen-Day Production (HDP %) vs Target</h2>
          <select
            value={selectedBatchId}
            onChange={(e) => setSelectedBatchId(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
          >
            {batches.map((b) => (
              <option key={b.batchId} value={b.batchId}>{b.batchId}</option>
            ))}
          </select>
        </div>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={weeklyHdpData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="week" tick={{ fontSize: 11 }} />
              <YAxis unit="%" tick={{ fontSize: 11 }} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="actualHdp" name="Actual HDP %" stroke="#15803d" strokeWidth={2.5} dot={false} />
              <Line type="monotone" dataKey="targetHdp" name="Target HDP %" stroke="#d97706" strokeDasharray="4 4" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-slate-800">Feed Usage Summary by Date</h2>
          <div className="flex flex-wrap gap-2 items-center">
            <FormattedDateInput aria-label="Start date" value={fromDate} onChange={setFromDate} dateFormat={dateFormat} className="px-2.5 py-1.5 border rounded-lg text-xs" />
            <span className="text-xs text-slate-400">to</span>
            <FormattedDateInput aria-label="End date" value={toDate} onChange={setToDate} dateFormat={dateFormat} className="px-2.5 py-1.5 border rounded-lg text-xs" />
            <button onClick={exportFeedExcel} className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-700 text-white rounded-lg text-xs font-medium">
              <Download className="w-3.5 h-3.5" /> Export Excel
            </button>
          </div>
        </div>
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="px-4 py-2">Date</th>
                <th className="px-4 py-2 text-right">Total Bags (25kg)</th>
                <th className="px-4 py-2 text-right">Total Kilograms</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {feedSummary.slice(0, 60).map((r) => (
                <tr key={r.date}>
                  <td className="px-4 py-2">{formatDisplayDate(r.date, dateFormat)}</td>
                  <td className="px-4 py-2 text-right font-medium">{r.totalBags.toFixed(2)}</td>
                  <td className="px-4 py-2 text-right">{r.totalKg.toFixed(2)} kg</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <h2 className="font-semibold text-slate-800">Mortality & Culls Breakdown by Reason & Period ({selectedBatchId})</h2>
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="px-4 py-2">Reason</th>
                <th className="px-4 py-2 text-right">Mortality</th>
                <th className="px-4 py-2 text-right">Culled</th>
                <th className="px-4 py-2 text-right">Lab</th>
                <th className="px-4 py-2 text-right">Morning</th>
                <th className="px-4 py-2 text-right">Afternoon</th>
                <th className="px-4 py-2 text-right">Night</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mortalityByReason.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-4 text-center text-slate-400">No mortality or cull records for this batch.</td></tr>
              ) : mortalityByReason.map((m) => (
                <tr key={m.reason}>
                  <td className="px-4 py-2 font-medium">{m.reason}</td>
                  <td className="px-4 py-2 text-right text-red-700 font-semibold">{m.mortality}</td>
                  <td className="px-4 py-2 text-right text-amber-700">{m.culled}</td>
                  <td className="px-4 py-2 text-right text-purple-700">{m.lab}</td>
                  <td className="px-4 py-2 text-right">{m.morning}</td>
                  <td className="px-4 py-2 text-right">{m.afternoon}</td>
                  <td className="px-4 py-2 text-right">{m.night}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
