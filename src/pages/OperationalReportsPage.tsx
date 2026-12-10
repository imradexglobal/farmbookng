import { useEffect, useMemo, useState } from 'react';
import { Download, Printer, RefreshCw } from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { getAllFeedStockAdjustments } from '../services/firestoreService';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { buildEggStockReport, buildFeedUtilisationReport, formatFeedBags, formatFeedKg, piecesToCrates, type EggReportRow, type FeedReportRow } from '../utils/operationalReports';
import { formatDisplayDate } from '../utils/farmCalculations';
import type { FeedStockAdjustment } from '../types/farm';

const today = new Date().toISOString().slice(0, 10);
const monthStart = `${today.slice(0, 8)}01`;

type ReportTab = 'feed' | 'eggs';

function downloadWorkbook(sheet: string, rows: Record<string, unknown>[], filename: string) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), sheet);
  XLSX.writeFile(workbook, filename);
}

export function OperationalReportsPage() {
  const { hasPerm } = useAuth();
  const { batches, recentRecords, recentOrders, farmConfig, fullHistoryLoaded, loadFullHistory } = useFarmData();
  const [tab, setTab] = useState<ReportTab>('feed');
  const [fromDate, setFromDate] = useState(monthStart);
  const [toDate, setToDate] = useState(today);
  const [period, setPeriod] = useState<'custom' | 'daily' | 'weekly' | 'monthly'>('monthly');
  const [adjustments, setAdjustments] = useState<FeedStockAdjustment[]>([]);
  const [loadingAdjustments, setLoadingAdjustments] = useState(true);
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const canExport = hasPerm('can_export_reports');

  useEffect(() => {
    let active = true;
    setLoadingAdjustments(true);
    getAllFeedStockAdjustments().then((value) => { if (active) setAdjustments(value); }).catch(() => { if (active) setAdjustments([]); }).finally(() => { if (active) setLoadingAdjustments(false); });
    return () => { active = false; };
  }, [recentRecords.length, recentOrders.length]);

  const feed = useMemo(() => buildFeedUtilisationReport(recentOrders, recentRecords, batches, adjustments, fromDate, toDate), [recentOrders, recentRecords, batches, adjustments, fromDate, toDate]);
  const eggs = useMemo(() => buildEggStockReport(recentOrders, recentRecords, batches, fromDate, toDate), [recentOrders, recentRecords, batches, fromDate, toDate]);

  function applyPeriod(next: typeof period) {
    setPeriod(next);
    if (next === 'daily') { setFromDate(today); setToDate(today); }
    if (next === 'weekly') { const date = new Date(`${today}T00:00:00Z`); date.setUTCDate(date.getUTCDate() - 6); setFromDate(date.toISOString().slice(0, 10)); setToDate(today); }
    if (next === 'monthly') { setFromDate(monthStart); setToDate(today); }
  }

  function exportExcel() {
    if (!canExport) return;
    if (tab === 'feed') {
      const rows = feed.rows.filter((row) => row.pen === 'Farm total').map((row) => ({ Date: row.date, 'Feed type': row.feedName, Opening: formatFeedBags(row.openingBags), Received: formatFeedBags(row.receivedBags), 'Total used': formatFeedKg(row.consumedKg), 'Closing balance': formatFeedBags(row.closingBags) }));
      downloadWorkbook('Farm outcome', rows, `Feed_Utilisation_${fromDate}_to_${toDate}.xlsx`);
    } else {
      downloadWorkbook('Egg Stock Ledger', eggs.rows.map((row) => ({ Date: row.date, Pen: row.pen, Opening: piecesToCrates(row.openingPieces), 'Qty in': piecesToCrates(row.receivedPieces), 'Qty out': piecesToCrates(row.dispatchedPieces), 'Damaged/rejected (excluded)': piecesToCrates(row.damagedPieces), Closing: piecesToCrates(row.closingPieces) })), `Egg_Stock_Movement_${fromDate}_to_${toDate}.xlsx`);
    }
  }

  function exportPdf() {
    if (!canExport) return;
    const pdf = new jsPDF({ orientation: 'landscape' });
    const title = tab === 'feed' ? 'Feed Purchase Utilisation & Consumption Report' : 'Egg Stock Movement Report';
    pdf.setFontSize(16); pdf.text(farmConfig?.info.farmName || 'Farm Book Ng', 14, 14);
    pdf.setFontSize(12); pdf.text(title, 14, 22);
    pdf.setFontSize(9); pdf.text(`Period: ${fromDate} to ${toDate} | Generated: ${new Date().toISOString().slice(0, 10)}`, 14, 29);
    if (tab === 'feed') {
      autoTable(pdf, { startY: 35, head: [['Date', 'Feed type', 'Opening', 'Received', 'Total used', 'Closing balance']], body: feed.rows.filter((row) => row.pen === 'Farm total').map((row) => [row.date, row.feedName, formatFeedBags(row.openingBags), formatFeedBags(row.receivedBags), formatFeedKg(row.consumedKg), formatFeedBags(row.closingBags)]) });
      const feedTableEnd = (pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 45;
      pdf.setFontSize(9); pdf.text(feed.summary.traceabilityNote, 14, feedTableEnd + 8);
      pdf.save(`Feed_Utilisation_${fromDate}_to_${toDate}.pdf`);
    } else {
      autoTable(pdf, { startY: 35, head: [['Date', 'Pen', 'Opening', 'Qty in', 'Qty out', 'Damaged/rejected (excluded)', 'Closing']], body: eggs.rows.map((row) => [row.date, row.pen, piecesToCrates(row.openingPieces), piecesToCrates(row.receivedPieces), piecesToCrates(row.dispatchedPieces), piecesToCrates(row.damagedPieces), piecesToCrates(row.closingPieces)]) });
      pdf.save(`Egg_Stock_Movement_${fromDate}_to_${toDate}.pdf`);
    }
  }

  const printReport = () => window.print();
  const eggRows = eggs.rows;

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-bold text-slate-900">Operational Stock Reports</h1><p className="text-sm text-slate-500">Auditable feed utilisation and egg inward/outward ledger reports using existing farm transactions.</p></div>
        <div className="flex flex-wrap gap-2"><button type="button" onClick={printReport} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"><Printer className="h-4 w-4" />Print</button><button type="button" disabled={!canExport} onClick={exportPdf} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"><Download className="h-4 w-4" />PDF</button><button type="button" disabled={!canExport} onClick={exportExcel} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"><Download className="h-4 w-4" />Excel</button></div>
      </div>

      <section className="no-print flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex rounded-lg bg-slate-100 p-1"><button type="button" onClick={() => setTab('feed')} className={`rounded-md px-3 py-2 text-sm font-semibold ${tab === 'feed' ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-600'}`}>Feed utilisation</button><button type="button" onClick={() => setTab('eggs')} className={`rounded-md px-3 py-2 text-sm font-semibold ${tab === 'eggs' ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-600'}`}>Egg stock movement</button></div>
        <label className="grid gap-1 text-xs font-medium text-slate-600">Period<select value={period} onChange={(e) => applyPeriod(e.target.value as typeof period)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="custom">Custom range</option></select></label>
        <label className="grid gap-1 text-xs font-medium text-slate-600">From<FormattedDateInput value={fromDate} onChange={(value) => { setFromDate(value); setPeriod('custom'); }} dateFormat={dateFormat} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label>
        <label className="grid gap-1 text-xs font-medium text-slate-600">To<FormattedDateInput value={toDate} onChange={(value) => { setToDate(value); setPeriod('custom'); }} dateFormat={dateFormat} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" /></label>
        {!fullHistoryLoaded && <button type="button" onClick={() => void loadFullHistory()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium"><RefreshCw className="h-4 w-4" />Load full history</button>}
      </section>

      <section className="print-report rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 border-b border-slate-200 pb-4"><h2 className="text-xl font-bold text-slate-900">{farmConfig?.info.farmName || 'Farm Book Ng'}</h2><p className="text-sm font-semibold text-emerald-800">{tab === 'feed' ? 'Feed Purchase Utilisation & Consumption' : 'Egg Stock Movement (Inward & Outward)'}</p><p className="text-xs text-slate-500">{formatDisplayDate(fromDate, dateFormat)} to {formatDisplayDate(toDate, dateFormat)} · Generated {formatDisplayDate(today, dateFormat)}</p></div>
        {tab === 'feed' ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-5"><Metric label="Received" value={formatFeedBags(feed.summary.receivedBags)} /><Metric label="Consumed" value={formatFeedKg(feed.summary.consumedKg)} /><Metric label="Closing stock" value={formatFeedBags(feed.summary.closingBags)} /><Metric label="Bird-days" value={feed.summary.birdDays.toFixed(0)} /><Metric label="Intake" value={`${feed.summary.intakeGramsPerBirdDay.toFixed(2)} g/bird/day`} /></div> : <div className="grid grid-cols-2 gap-3 sm:grid-cols-5"><Metric label="Opening" value={piecesToCrates(eggs.summary.openingPieces)} /><Metric label="Received" value={piecesToCrates(eggs.summary.receivedPieces)} /><Metric label="Dispatched" value={piecesToCrates(eggs.summary.dispatchedPieces)} /><Metric label="Damaged/rejected" value={piecesToCrates(eggs.summary.damagedPieces)} /><Metric label="Closing" value={piecesToCrates(eggs.summary.closingPieces)} /></div>}
        {loadingAdjustments && tab === 'feed' && <p className="mt-3 text-xs text-slate-500">Loading feed adjustments…</p>}
        {tab === 'feed' ? <FeedOutcomeTables farmRows={feed.rows.filter((row) => row.pen === 'Farm total')} dateFormat={dateFormat} /> : <div className="mt-5 overflow-x-auto"><table className="w-full text-left text-xs"><thead className="border-b border-slate-200 bg-slate-50 text-slate-600"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Pen</th><th className="px-3 py-2 text-right">Opening</th><th className="px-3 py-2 text-right">Qty in</th><th className="px-3 py-2 text-right">Qty out</th><th className="px-3 py-2 text-right">Damaged/rejected</th><th className="px-3 py-2 text-right">Closing</th></tr></thead><tbody className="divide-y divide-slate-100">{eggRows.length === 0 ? <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-500">No valid transactions found for this period.</td></tr> : eggRows.map((row) => <EggTableRow key={`${row.date}-${row.pen}`} row={row} dateFormat={dateFormat} />)}</tbody></table></div>}
        {tab === 'feed' && <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">{feed.summary.traceabilityNote}</p>}
        {tab === 'eggs' && <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">Only saleable eggs enter the stock ledger. Cracked and damaged eggs are exempted from quantity in, quantity out, opening, and closing balances; they remain visible only as a separate audit count. Egg sales use the existing Pen product convention and 30 eggs per crate.</p>}
      </section>
    </div>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) { return <div className="rounded-lg bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-sm font-bold text-slate-900">{value}</p>{sub && <p className="text-[10px] text-slate-500">{sub}</p>}</div>; }
function FeedOutcomeTables({ farmRows, dateFormat }: { farmRows: FeedReportRow[]; dateFormat: Parameters<typeof formatDisplayDate>[1] }) {
  return <div className="mt-5"><h3 className="mb-2 text-sm font-bold text-slate-800">Farm feed outcome</h3><p className="mb-2 text-xs text-slate-500">Opening stock, feed received, total feed used, and closing balance by date and feed type.</p><div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="border-b border-slate-200 bg-slate-50 text-slate-600"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Feed type</th><th className="px-3 py-2 text-right">Opening</th><th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">Total used</th><th className="px-3 py-2 text-right">Closing balance</th></tr></thead><tbody className="divide-y divide-slate-100">{farmRows.length === 0 ? <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-500">No feed transactions found for this period.</td></tr> : farmRows.map((row) => <tr key={`${row.date}-${row.feedId}`} className="bg-emerald-50/50 font-semibold"><td className="px-3 py-2">{formatDisplayDate(row.date, dateFormat)}</td><td className="px-3 py-2">{row.feedName}</td><td className="px-3 py-2 text-right">{formatFeedBags(row.openingBags)}</td><td className="px-3 py-2 text-right">{formatFeedBags(row.receivedBags)}</td><td className="px-3 py-2 text-right">{formatFeedKg(row.consumedKg)}</td><td className="px-3 py-2 text-right">{formatFeedBags(row.closingBags)}</td></tr>)}</tbody></table></div></div>;
}
function EggTableRow({ row, dateFormat }: { row: EggReportRow; dateFormat: Parameters<typeof formatDisplayDate>[1] }) { return <tr><td className="px-3 py-2">{formatDisplayDate(row.date, dateFormat)}</td><td className="px-3 py-2">{row.pen}</td><td className="px-3 py-2 text-right">{piecesToCrates(row.openingPieces)}</td><td className="px-3 py-2 text-right">{piecesToCrates(row.receivedPieces)}</td><td className="px-3 py-2 text-right">{piecesToCrates(row.dispatchedPieces)}</td><td className="px-3 py-2 text-right">{piecesToCrates(row.damagedPieces)}</td><td className="px-3 py-2 text-right font-semibold">{piecesToCrates(row.closingPieces)}</td></tr>; }
