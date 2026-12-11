import { useEffect, useMemo, useState } from 'react';
import { Download, Printer, RefreshCw, SlidersHorizontal } from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { getAllFeedStockAdjustments } from '../services/firestoreService';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { PageHeader } from '../components/ui/PageHeader';
import {
  buildEggStockReport,
  buildFeedUtilisationReport,
  formatFeedBags,
  formatFeedKg,
  piecesToCrates,
  type EggReportRow,
  type FeedReportRow,
} from '../utils/operationalReports';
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
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const canExport = hasPerm('can_export_reports');

  useEffect(() => {
    let active = true;
    setLoadingAdjustments(true);
    getAllFeedStockAdjustments()
      .then((value) => {
        if (active) setAdjustments(value);
      })
      .catch(() => {
        if (active) setAdjustments([]);
      })
      .finally(() => {
        if (active) setLoadingAdjustments(false);
      });
    return () => {
      active = false;
    };
  }, [recentRecords.length, recentOrders.length]);

  const feed = useMemo(
    () => buildFeedUtilisationReport(recentOrders, recentRecords, batches, adjustments, fromDate, toDate),
    [recentOrders, recentRecords, batches, adjustments, fromDate, toDate]
  );
  const eggs = useMemo(
    () => buildEggStockReport(recentOrders, recentRecords, batches, fromDate, toDate),
    [recentOrders, recentRecords, batches, fromDate, toDate]
  );

  function applyPeriod(next: typeof period) {
    setPeriod(next);
    if (next === 'daily') {
      setFromDate(today);
      setToDate(today);
    }
    if (next === 'weekly') {
      const date = new Date(`${today}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() - 6);
      setFromDate(date.toISOString().slice(0, 10));
      setToDate(today);
    }
    if (next === 'monthly') {
      setFromDate(monthStart);
      setToDate(today);
    }
  }

  function exportExcel() {
    if (!canExport) return;
    if (tab === 'feed') {
      const rows = feed.rows
        .filter((row) => row.pen === 'Farm total')
        .map((row) => ({
          Date: row.date,
          'Feed type': row.feedName,
          Opening: formatFeedBags(row.openingBags),
          Received: formatFeedBags(row.receivedBags),
          'Total used': formatFeedKg(row.consumedKg),
          'Closing balance': formatFeedBags(row.closingBags),
        }));
      downloadWorkbook('Farm outcome', rows, `Feed_Utilisation_${fromDate}_to_${toDate}.xlsx`);
    } else {
      downloadWorkbook(
        'Egg Stock Ledger',
        eggs.rows.map((row) => ({
          Date: row.date,
          Pen: row.pen,
          Opening: piecesToCrates(row.openingPieces),
          'Qty in': piecesToCrates(row.receivedPieces),
          'Qty out': piecesToCrates(row.dispatchedPieces),
          'Damaged/rejected (excluded)': piecesToCrates(row.damagedPieces),
          Closing: piecesToCrates(row.closingPieces),
        })),
        `Egg_Stock_Movement_${fromDate}_to_${toDate}.xlsx`
      );
    }
  }

  function exportPdf() {
    if (!canExport) return;
    const pdf = new jsPDF({ orientation: 'landscape' });
    const title = tab === 'feed' ? 'Feed Purchase Utilisation & Consumption Report' : 'Egg Stock Movement Report';
    pdf.setFontSize(16);
    pdf.text(farmConfig?.info.farmName || 'Farm Book Ng', 14, 14);
    pdf.setFontSize(12);
    pdf.text(title, 14, 22);
    pdf.setFontSize(9);
    pdf.text(`Period: ${fromDate} to ${toDate} | Generated: ${new Date().toISOString().slice(0, 10)}`, 14, 29);
    if (tab === 'feed') {
      autoTable(pdf, {
        startY: 35,
        head: [['Date', 'Feed type', 'Opening', 'Received', 'Total used', 'Closing balance']],
        body: feed.rows
          .filter((row) => row.pen === 'Farm total')
          .map((row) => [
            row.date,
            row.feedName,
            formatFeedBags(row.openingBags),
            formatFeedBags(row.receivedBags),
            formatFeedKg(row.consumedKg),
            formatFeedBags(row.closingBags),
          ]),
      });
      const feedTableEnd = (pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 45;
      pdf.setFontSize(9);
      pdf.text(feed.summary.traceabilityNote, 14, feedTableEnd + 8);
      pdf.save(`Feed_Utilisation_${fromDate}_to_${toDate}.pdf`);
    } else {
      autoTable(pdf, {
        startY: 35,
        head: [['Date', 'Pen', 'Opening', 'Qty in', 'Qty out', 'Damaged/rejected (excluded)', 'Closing']],
        body: eggs.rows.map((row) => [
          row.date,
          row.pen,
          piecesToCrates(row.openingPieces),
          piecesToCrates(row.receivedPieces),
          piecesToCrates(row.dispatchedPieces),
          piecesToCrates(row.damagedPieces),
          piecesToCrates(row.closingPieces),
        ]),
      });
      pdf.save(`Egg_Stock_Movement_${fromDate}_to_${toDate}.pdf`);
    }
  }

  const printReport = () => window.print();
  const eggRows = eggs.rows;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="no-print hidden sm:block">
        <PageHeader
          eyebrow="Auditable Stock Ledgers"
          title="Operational Stock Reports"
          description="Auditable feed utilisation and egg inward/outward ledger reports using existing farm transactions."
          actions={
            <>
              <button type="button" onClick={printReport} className="erp-btn-secondary">
                <Printer className="h-4 w-4" />
                Print
              </button>
              <button type="button" disabled={!canExport} onClick={exportPdf} className="erp-btn-primary">
                <Download className="h-4 w-4" />
                PDF
              </button>
              <button type="button" disabled={!canExport} onClick={exportExcel} className="erp-btn-secondary">
                <Download className="h-4 w-4" />
                Excel
              </button>
            </>
          }
        />
      </div>

      {/* Mobile Sticky Tabs & Export Bar */}
      <div className="no-print sticky top-13 z-20 -mx-3 flex items-center gap-1.5 border-b border-[var(--erp-border)] bg-[var(--erp-surface)]/95 px-3 py-2 backdrop-blur-sm md:hidden">
        <div className="grid flex-1 grid-cols-2 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800/80">
          <button
            type="button"
            onClick={() => setTab('feed')}
            className={`h-8 rounded-md px-2 text-xs font-semibold transition-colors ${
              tab === 'feed'
                ? 'bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Feed
          </button>
          <button
            type="button"
            onClick={() => setTab('eggs')}
            className={`h-8 rounded-md px-2 text-xs font-semibold transition-colors ${
              tab === 'eggs'
                ? 'bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Eggs
          </button>
        </div>
        <button
          type="button"
          onClick={() => setMobileFilterOpen((o) => !o)}
          className={`!h-8 shrink-0 !px-2.5 text-xs ${mobileFilterOpen ? 'erp-btn-primary' : 'erp-btn-secondary'}`}
          aria-expanded={mobileFilterOpen}
          aria-label="Toggle date filters"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Dates
        </button>
        <button
          type="button"
          disabled={!canExport}
          onClick={exportPdf}
          className="erp-btn-primary !h-8 shrink-0 !px-2.5 text-xs"
        >
          PDF
        </button>
        <button
          type="button"
          disabled={!canExport}
          onClick={exportExcel}
          className="erp-btn-secondary !h-8 shrink-0 !px-2.5 text-xs"
        >
          XLS
        </button>
      </div>

      <section
        className={`no-print erp-card ${
          mobileFilterOpen ? 'grid' : 'hidden md:flex'
        } grid-cols-2 flex-wrap items-end gap-2.5 p-3.5 sm:gap-3 sm:p-4`}
      >
        <div className="hidden rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-[#0F1721] md:inline-flex">
          <button
            type="button"
            onClick={() => setTab('feed')}
            className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
              tab === 'feed'
                ? 'bg-white text-emerald-700 shadow-xs dark:bg-[#192432] dark:text-emerald-400'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            Feed utilisation
          </button>
          <button
            type="button"
            onClick={() => setTab('eggs')}
            className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
              tab === 'eggs'
                ? 'bg-white text-emerald-700 shadow-xs dark:bg-[#192432] dark:text-emerald-400'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            Egg stock movement
          </button>
        </div>

        <div className={!fullHistoryLoaded ? 'col-span-1' : 'col-span-2 md:col-span-1'}>
          <label className="erp-label">Period</label>
          <select
            value={period}
            onChange={(e) => applyPeriod(e.target.value as typeof period)}
            className="erp-select !h-8 text-xs sm:!h-auto sm:!w-auto sm:text-sm"
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="custom">Custom range</option>
          </select>
        </div>

        <div>
          <label className="erp-label">From</label>
          <FormattedDateInput
            value={fromDate}
            onChange={(value) => {
              setFromDate(value);
              setPeriod('custom');
            }}
            dateFormat={dateFormat}
            className="erp-input !h-8 text-xs sm:!h-auto sm:!w-auto sm:text-sm"
          />
        </div>

        <div>
          <label className="erp-label">To</label>
          <FormattedDateInput
            value={toDate}
            onChange={(value) => {
              setToDate(value);
              setPeriod('custom');
            }}
            dateFormat={dateFormat}
            className="erp-input !h-8 text-xs sm:!h-auto sm:!w-auto sm:text-sm"
          />
        </div>

        {!fullHistoryLoaded && (
          <button
            type="button"
            onClick={() => void loadFullHistory()}
            className="erp-btn-secondary col-span-2 !h-8 text-xs sm:col-span-1 sm:!h-auto sm:text-sm"
          >
            <RefreshCw className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            Load full history
          </button>
        )}
      </section>

      <section className="print-report erp-card p-3.5 sm:p-5">
        <div className="mb-3.5 border-b border-slate-200 pb-3 dark:border-slate-800 sm:mb-4 sm:pb-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 sm:text-xl">
            {farmConfig?.info.farmName || 'Farm Book Ng'}
          </h2>
          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 sm:text-sm">
            {tab === 'feed' ? 'Feed Purchase Utilisation & Consumption' : 'Egg Stock Movement (Inward & Outward)'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-slate-400 sm:text-xs">
            {formatDisplayDate(fromDate, dateFormat)} to {formatDisplayDate(toDate, dateFormat)} · Generated{' '}
            {formatDisplayDate(today, dateFormat)}
          </p>
        </div>

        {tab === 'feed' ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-3">
            <Metric label="Received" value={formatFeedBags(feed.summary.receivedBags)} />
            <Metric label="Consumed" value={formatFeedKg(feed.summary.consumedKg)} />
            <Metric label="Closing stock" value={formatFeedBags(feed.summary.closingBags)} />
            <Metric label="Bird-days" value={feed.summary.birdDays.toFixed(0)} />
            <Metric
              label="Intake"
              value={`${feed.summary.intakeGramsPerBirdDay.toFixed(2)} g/bird/day`}
              className="col-span-2 sm:col-span-1"
            />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-3">
            <Metric label="Opening" value={piecesToCrates(eggs.summary.openingPieces)} />
            <Metric label="Received" value={piecesToCrates(eggs.summary.receivedPieces)} />
            <Metric label="Dispatched" value={piecesToCrates(eggs.summary.dispatchedPieces)} />
            <Metric label="Damaged/rejected" value={piecesToCrates(eggs.summary.damagedPieces)} />
            <Metric
              label="Closing"
              value={piecesToCrates(eggs.summary.closingPieces)}
              className="col-span-2 sm:col-span-1"
            />
          </div>
        )}

        {loadingAdjustments && tab === 'feed' && (
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Loading feed adjustments…</p>
        )}

        {tab === 'feed' ? (
          <FeedOutcomeTables farmRows={feed.rows.filter((row) => row.pen === 'Farm total')} dateFormat={dateFormat} />
        ) : (
          <>
            {/* Mobile Egg Movement Cards */}
            <div className="mt-4 divide-y divide-[var(--erp-border)] rounded-lg border border-[var(--erp-border)] md:hidden print:hidden">
              {eggRows.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No valid transactions found for this period.
                </p>
              ) : (
                eggRows.map((row) => (
                  <div key={`${row.date}-${row.pen}`} className="space-y-1.5 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{row.pen}</p>
                        <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          {formatDisplayDate(row.date, dateFormat)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {piecesToCrates(row.closingPieces)}
                        </p>
                        <p className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Closing
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 rounded bg-slate-50 px-2 py-1 text-[11px] tabular-nums dark:bg-slate-800/60">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Open </span>
                        <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                          {piecesToCrates(row.openingPieces)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">In </span>
                        <span className="font-mono font-medium text-emerald-700 dark:text-emerald-400">
                          {piecesToCrates(row.receivedPieces)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Out </span>
                        <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                          {piecesToCrates(row.dispatchedPieces)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Dmg </span>
                        <span className="font-mono font-medium text-amber-700 dark:text-amber-400">
                          {piecesToCrates(row.damagedPieces)}
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Desktop Egg Movement Table */}
            <div className="erp-table-wrap mt-5 hidden md:block print:block">
              <table className="erp-table text-xs">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Pen</th>
                    <th className="text-right">Opening</th>
                    <th className="text-right">Qty in</th>
                    <th className="text-right">Qty out</th>
                    <th className="text-right">Damaged/rejected</th>
                    <th className="text-right">Closing</th>
                  </tr>
                </thead>
                <tbody>
                  {eggRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-slate-500 dark:text-slate-400">
                        No valid transactions found for this period.
                      </td>
                    </tr>
                  ) : (
                    eggRows.map((row) => (
                      <EggTableRow key={`${row.date}-${row.pen}`} row={row} dateFormat={dateFormat} />
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {tab === 'feed' && (
          <p className="erp-banner-warning mt-4 text-xs leading-5">{feed.summary.traceabilityNote}</p>
        )}
        {tab === 'eggs' && (
          <p className="erp-card-muted mt-4 p-3 text-xs leading-5 text-slate-600 dark:text-slate-300">
            Only saleable eggs enter the stock ledger. Cracked and damaged eggs are exempted from quantity in, quantity out, opening, and closing balances; they remain visible only as a separate audit count. Egg sales use the existing Pen product convention and 30 eggs per crate.
          </p>
        )}
      </section>
    </div>
  );
}

function Metric({
  label,
  value,
  sub,
  className = '',
}: {
  label: string;
  value: string;
  sub?: string;
  className?: string;
}) {
  return (
    <div className={`erp-card-muted p-2.5 sm:p-3 ${className}`}>
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100 sm:text-sm">
        {value}
      </p>
      {sub && <p className="text-[10px] text-slate-500 dark:text-slate-400">{sub}</p>}
    </div>
  );
}

function FeedOutcomeTables({
  farmRows,
  dateFormat,
}: {
  farmRows: FeedReportRow[];
  dateFormat: Parameters<typeof formatDisplayDate>[1];
}) {
  return (
    <div className="mt-4 sm:mt-5">
      <h3 className="mb-1 text-sm font-bold text-slate-900 dark:text-slate-100">Farm feed outcome</h3>
      <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
        Opening stock, feed received, total feed used, and closing balance by date and feed type.
      </p>
      {/* Mobile Feed Ledger Cards */}
      <div className="divide-y divide-[var(--erp-border)] rounded-lg border border-[var(--erp-border)] md:hidden print:hidden">
        {farmRows.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No feed transactions found for this period.
          </p>
        ) : (
          farmRows.map((row) => (
            <div key={`${row.date}-${row.feedId}`} className="space-y-1.5 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">{row.feedName}</p>
                  <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {formatDisplayDate(row.date, dateFormat)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-mono text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatFeedBags(row.closingBags)}
                  </p>
                  <p className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Closing</p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5 rounded bg-slate-50 px-2 py-1 text-[11px] tabular-nums dark:bg-slate-800/60">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Open </span>
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                    {formatFeedBags(row.openingBags)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Recv </span>
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                    {formatFeedBags(row.receivedBags)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-500 dark:text-slate-400">Used </span>
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                    {formatFeedKg(row.consumedKg)}
                  </span>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Desktop Table */}
      <div className="erp-table-wrap hidden md:block print:block">
        <table className="erp-table text-xs">
          <thead>
            <tr>
              <th>Date</th>
              <th>Feed type</th>
              <th className="text-right">Opening</th>
              <th className="text-right">Received</th>
              <th className="text-right">Total used</th>
              <th className="text-right">Closing balance</th>
            </tr>
          </thead>
          <tbody>
            {farmRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-slate-500 dark:text-slate-400">
                  No feed transactions found for this period.
                </td>
              </tr>
            ) : (
              farmRows.map((row) => (
                <tr key={`${row.date}-${row.feedId}`} className="bg-emerald-50/40 font-semibold dark:bg-emerald-500/5">
                  <td className="tabular-nums text-slate-700 dark:text-slate-300">
                    {formatDisplayDate(row.date, dateFormat)}
                  </td>
                  <td className="text-slate-900 dark:text-slate-100">{row.feedName}</td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatFeedBags(row.openingBags)}
                  </td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatFeedBags(row.receivedBags)}
                  </td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatFeedKg(row.consumedKg)}
                  </td>
                  <td className="text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatFeedBags(row.closingBags)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EggTableRow({
  row,
  dateFormat,
}: {
  row: EggReportRow;
  dateFormat: Parameters<typeof formatDisplayDate>[1];
}) {
  return (
    <tr>
      <td className="tabular-nums text-slate-700 dark:text-slate-300">{formatDisplayDate(row.date, dateFormat)}</td>
      <td className="font-medium text-slate-900 dark:text-slate-100">{row.pen}</td>
      <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
        {piecesToCrates(row.openingPieces)}
      </td>
      <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
        {piecesToCrates(row.receivedPieces)}
      </td>
      <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
        {piecesToCrates(row.dispatchedPieces)}
      </td>
      <td className="text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
        {piecesToCrates(row.damagedPieces)}
      </td>
      <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
        {piecesToCrates(row.closingPieces)}
      </td>
    </tr>
  );
}
