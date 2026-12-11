import { useEffect, useMemo, useState } from 'react';
import { Download, Save, Trash2 } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useAuth } from '../../contexts/AuthContext';
import { useDialog } from '../../contexts/DialogContext';
import { useFarmData } from '../../contexts/FarmDataContext';
import { getAllExpenses, getAllFeedStockAdjustments, getAllStockMovements } from '../../services/firestoreService';
import { formatDisplayDate } from '../../utils/farmCalculations';
import { calculateReport, defaultTemplate, SECTION_OPTIONS } from './calculations';
import type { ReportSectionKey, ReportTemplate } from './types';

const todayIso = () => new Date().toISOString().slice(0, 10);
const templatesKey = (tenantId: string, uid: string) => `farmbook.comprehensiveReport.templates.v1:${tenantId}:${uid}`;
const money = (value: string | number, currency: string) =>
  typeof value === 'number' ? `${currency} ${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : value;

export function ComprehensiveReportBuilder() {
  const { user, profile, hasPerm, hasUnitAccess } = useAuth();
  const activeTenantId = profile?.tenantId ?? '';
  const { prompt } = useDialog();
  const { batches, recentRecords, recentOrders, recentPayments, products, targets, farmConfig } = useFarmData();
  const availableSections = SECTION_OPTIONS.filter((s) => !s.permission || s.permission.every((permission) => hasPerm(permission as never)));
  const [template, setTemplate] = useState<ReportTemplate>(() => defaultTemplate(todayIso(), availableSections.map((s) => s.key)));
  const [savedTemplates, setSavedTemplates] = useState<ReportTemplate[]>(() => {
    if (!activeTenantId || !user?.uid) return [];
    try {
      return JSON.parse(localStorage.getItem(templatesKey(activeTenantId, user.uid)) || '[]') as ReportTemplate[];
    } catch {
      return [];
    }
  });
  const [expenses, setExpenses] = useState<Awaited<ReturnType<typeof getAllExpenses>>>([]);
  const [adjustments, setAdjustments] = useState<Awaited<ReturnType<typeof getAllFeedStockAdjustments>>>([]);
  const [movements, setMovements] = useState<Awaited<ReturnType<typeof getAllStockMovements>>>([]);
  useEffect(() => {
    setExpenses([]);
    setAdjustments([]);
    setMovements([]);
    if (!activeTenantId || !user?.uid) {
      setSavedTemplates([]);
      return;
    }
    try {
      setSavedTemplates(JSON.parse(localStorage.getItem(templatesKey(activeTenantId, user.uid)) || '[]') as ReportTemplate[]);
    } catch {
      setSavedTemplates([]);
    }
  }, [activeTenantId, user?.uid]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [loadWarning, setLoadWarning] = useState('');
  const units = useMemo(() => Array.from(new Set(batches.filter((b) => hasUnitAccess(b.unitId || b.buildingName)).map((b) => b.buildingName || b.unitId || 'Unassigned'))).sort(), [batches, hasUnitAccess]);
  const visibleBatches = useMemo(() => batches.filter((b) => hasUnitAccess(b.unitId || b.buildingName)), [batches, hasUnitAccess]);
  const includedSections = template.sections.filter((key) => availableSections.some((s) => s.key === key));
  const report = useMemo(
    () =>
      calculateReport(
        {
          batches,
          records: recentRecords,
          orders: hasPerm('can_read_sales') || hasPerm('can_read_purchases') ? recentOrders : [],
          payments: hasPerm('can_read_payments') ? recentPayments : [],
          products,
          targets,
          expenses,
          feedAdjustments: adjustments,
          movements,
        },
        { ...template, sections: includedSections },
        hasUnitAccess,
        farmConfig?.info.farmName || 'Farm Book',
        targets.length > 0,
        {
          sales: hasPerm('can_read_sales'),
          finance: hasPerm('can_read_payments') && hasPerm('can_read_sales') && hasPerm('can_read_purchases'),
          expenses: hasPerm('can_read_finance'),
        }
      ),
    [batches, recentRecords, recentOrders, recentPayments, products, targets, expenses, adjustments, movements, template, includedSections.join(','), hasUnitAccess, farmConfig, hasPerm]
  );

  function update(patch: Partial<ReportTemplate>) {
    setTemplate((current) => ({ ...current, ...patch }));
  }
  function toggleSection(key: ReportSectionKey) {
    update({ sections: template.sections.includes(key) ? template.sections.filter((s) => s !== key) : [...template.sections, key] });
  }
  async function prepareReport() {
    setLoading(true);
    setLoadWarning('');
    setMessage('');
    try {
      const requests: Array<Promise<unknown>> = [];
      const wantsFeed = includedSections.includes('feed');
      const wantsInventory = includedSections.includes('inventory');
      const wantsExpenses = includedSections.includes('expenses') && hasPerm('can_read_finance');
      const indices: Array<'adjustments' | 'movements' | 'expenses'> = [];
      if (wantsFeed) {
        indices.push('adjustments');
        requests.push(getAllFeedStockAdjustments());
      }
      if (wantsInventory) {
        indices.push('movements');
        requests.push(getAllStockMovements());
      }
      if (wantsExpenses) {
        indices.push('expenses');
        requests.push(getAllExpenses());
      }
      const results = await Promise.allSettled(requests);
      let warning = '';
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          warning += `${indices[index]} could not be loaded. `;
          return;
        }
        if (indices[index] === 'adjustments') setAdjustments(result.value as Awaited<ReturnType<typeof getAllFeedStockAdjustments>>);
        if (indices[index] === 'movements') setMovements(result.value as Awaited<ReturnType<typeof getAllStockMovements>>);
        if (indices[index] === 'expenses') setExpenses(result.value as Awaited<ReturnType<typeof getAllExpenses>>);
      });
      setLoadWarning(warning.trim());
      setMessage(warning ? 'Preview prepared with unavailable optional data marked below.' : 'Report data refreshed from the local cache and sync service.');
    } finally {
      setLoading(false);
    }
  }
  function persistTemplates(next: ReportTemplate[]) {
    setSavedTemplates(next);
    if (user && activeTenantId) localStorage.setItem(templatesKey(activeTenantId, user.uid), JSON.stringify(next));
  }
  async function saveTemplate() {
    const name = await prompt({
      title: 'Save Report Template',
      message: 'Enter a name to save these sections and filters on this device.',
      defaultValue: template.name || 'My report template',
      placeholder: 'Template name',
      confirmLabel: 'Save template',
    });
    if (!name?.trim()) return;
    const next = [...savedTemplates.filter((item) => item.name !== name.trim()), { ...template, name: name.trim(), id: crypto.randomUUID() }];
    persistTemplates(next);
    setMessage('Template saved on this device.');
  }
  function exportPdf() {
    if (!hasPerm('can_export_reports')) {
      setMessage('Your account does not have report export permission.');
      return;
    }
    const doc = new jsPDF({ format: 'a4', unit: 'mm' });
    const width = doc.internal.pageSize.getWidth();
    doc.setFontSize(18);
    doc.setTextColor(15, 75, 52);
    doc.text(report.title, 14, 18);
    doc.setFontSize(10);
    doc.setTextColor(80);
    doc.text(report.farmName, 14, 25);
    doc.text(`${formatDisplayDate(report.fromDate, farmConfig?.settings.dateFormat)} to ${formatDisplayDate(report.toDate, farmConfig?.settings.dateFormat)}`, 14, 31);
    doc.text(`Prepared ${formatDisplayDate(todayIso(), farmConfig?.settings.dateFormat)} · ${report.batchNames.length} batch(es) · ${report.recordCount} approved record(s)`, 14, 37);
    let y = 45;
    if (includedSections.includes('production') && report.eggVsTarget.target > 0) {
      doc.setFontSize(10);
      doc.setTextColor(50);
      doc.text('Eggs collected vs configured target (gross)', 14, y);
      const chartWidth = width - 28;
      const baseline = y + 17;
      const scale = 11 / Math.max(report.eggVsTarget.actual, report.eggVsTarget.target, 1);
      doc.setFillColor(5, 150, 105);
      doc.rect(14, baseline - Math.max(1, report.eggVsTarget.actual * scale), chartWidth * 0.42, Math.max(1, report.eggVsTarget.actual * scale), 'F');
      doc.setFillColor(148, 163, 184);
      doc.rect(14 + chartWidth * 0.52, baseline - Math.max(1, report.eggVsTarget.target * scale), chartWidth * 0.42, Math.max(1, report.eggVsTarget.target * scale), 'F');
      doc.setFontSize(8);
      doc.setTextColor(80);
      doc.text(`Actual: ${report.eggVsTarget.actual.toLocaleString()} eggs`, 14, baseline + 4);
      doc.text(`Target: ${report.eggVsTarget.target.toLocaleString()} eggs`, 14 + chartWidth * 0.52, baseline + 4);
      y = baseline + 12;
    }
    report.sections.forEach((section) => {
      if (y > 250) {
        doc.addPage();
        y = 18;
      }
      doc.setFontSize(12);
      doc.setTextColor(15, 75, 52);
      doc.text(section.title, 14, y);
      autoTable(doc, {
        startY: y + 3,
        margin: { left: 14, right: 14 },
        head: [['Measure', 'Value', 'Notes']],
        body: section.rows.map((row) => [row.label, money(row.value, farmConfig?.settings.currencySymbol || '₦'), row.detail || '']),
        styles: { fontSize: 8, cellPadding: 2.5 },
        headStyles: { fillColor: [22, 101, 52] },
        columnStyles: { 0: { cellWidth: 55 }, 1: { cellWidth: 42 }, 2: { cellWidth: 'auto' } },
      });
      y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 25;
      y += 12;
    });
    if (report.comments.trim()) {
      if (y > 265) {
        doc.addPage();
        y = 18;
      }
      doc.setFontSize(10);
      doc.text('Comments', 14, y);
      doc.setFontSize(9);
      doc.text(doc.splitTextToSize(report.comments, width - 28), 14, y + 6);
    }
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page);
      doc.setFontSize(8);
      doc.setTextColor(120);
      doc.text(`Farm performance report · Page ${page} of ${pages}`, width - 14, 289, { align: 'right' });
    }
    doc.save(`farm-performance-${report.fromDate}-to-${report.toDate}.pdf`);
  }

  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">Comprehensive Farm Performance Report</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Choose a date range and sections, review the figures, then download a multi-page PDF.
        </p>
      </header>

      <section className="erp-card grid gap-4 p-4 md:grid-cols-2 xl:grid-cols-4">
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Report title
          <input value={template.title} onChange={(e) => update({ title: e.target.value })} className="erp-input mt-1" />
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          From date
          <input type="date" value={template.fromDate} max={template.toDate} onChange={(e) => update({ fromDate: e.target.value })} className="erp-input mt-1" />
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          To date
          <input type="date" value={template.toDate} min={template.fromDate} onChange={(e) => update({ toDate: e.target.value })} className="erp-input mt-1" />
        </label>
        <label className="flex cursor-pointer items-center gap-2 self-end rounded-lg border border-[var(--erp-border)] px-3 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200">
          <input type="checkbox" checked={template.comparePrevious} onChange={(e) => update({ comparePrevious: e.target.checked })} className="h-4 w-4 accent-emerald-600" />
          Compare with previous period
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Saved template
          <select
            value=""
            onChange={(e) => {
              const item = savedTemplates.find((x) => x.id === e.target.value);
              if (item) setTemplate({ ...item, id: crypto.randomUUID() });
            }}
            className="erp-select mt-1"
          >
            <option value="">Choose a saved template</option>
            {savedTemplates.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="rounded-xl border border-[var(--erp-border)] p-3 md:col-span-2">
          <legend className="px-1 text-xs font-semibold text-slate-700 dark:text-slate-200">Batches</legend>
          <div className="max-h-32 space-y-1 overflow-y-auto">
            {visibleBatches.map((b) => (
              <label key={b.batchId} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={template.batchIds.includes(b.batchId)}
                  onChange={(e) => update({ batchIds: e.target.checked ? [...template.batchIds, b.batchId] : template.batchIds.filter((id) => id !== b.batchId) })}
                  className="h-4 w-4 accent-emerald-600"
                />
                <span className="font-mono text-xs">{b.batchId}</span>
                <span className="text-xs text-slate-500 dark:text-slate-400">({b.buildingName || 'Unassigned'})</span>
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Leave none selected to include all batches you can access.</p>
        </fieldset>
        <fieldset className="rounded-xl border border-[var(--erp-border)] p-3 md:col-span-2">
          <legend className="px-1 text-xs font-semibold text-slate-700 dark:text-slate-200">Pens / units</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {units.map((unit) => (
              <label key={unit} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={template.unitNames.includes(unit)}
                  onChange={(e) => update({ unitNames: e.target.checked ? [...template.unitNames, unit] : template.unitNames.filter((x) => x !== unit) })}
                  className="h-4 w-4 accent-emerald-600"
                />
                {unit}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Leave none selected to include all accessible pens.</p>
        </fieldset>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 md:col-span-2 xl:col-span-4">
          Comments
          <textarea
            value={template.comments}
            onChange={(e) => update({ comments: e.target.value })}
            rows={2}
            className="erp-textarea mt-1"
            placeholder="Optional report comments"
          />
        </label>
      </section>

      <section className="erp-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-slate-900 dark:text-slate-100">Report sections</h3>
          <div className="flex gap-3">
            <button type="button" onClick={() => update({ sections: availableSections.map((s) => s.key) })} className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
              Select all
            </button>
            <button type="button" onClick={() => update({ sections: [] })} className="text-xs font-semibold text-slate-500 hover:underline dark:text-slate-400">
              Deselect all
            </button>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {availableSections.map((section) => (
            <label
              key={section.key}
              className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--erp-border)] p-2.5 text-sm text-slate-700 transition hover:bg-[var(--erp-surface-hover)] dark:text-slate-200"
            >
              <input type="checkbox" checked={template.sections.includes(section.key)} onChange={() => toggleSection(section.key)} className="h-4 w-4 accent-emerald-600" />
              {section.title}
            </label>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void prepareReport()} disabled={loading} className="erp-btn-primary">
          {loading ? 'Refreshing report…' : 'Refresh report data'}
        </button>
        <button type="button" onClick={() => void saveTemplate()} className="erp-btn-secondary">
          <Save className="h-4 w-4" /> Save template
        </button>
        <button
          type="button"
          onClick={exportPdf}
          disabled={!includedSections.length}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
        >
          <Download className="h-4 w-4" /> Download PDF
        </button>
      </div>

      {message && <p role="status" className="erp-banner-success">{message}</p>}
      {loadWarning && <p role="alert" className="erp-banner-warning">Some optional data could not be loaded: {loadWarning}</p>}

      <article className="erp-card-muted space-y-4 p-4 sm:p-6">
        <header className="border-b border-[var(--erp-border)] pb-4">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">{report.farmName}</p>
          <h3 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">{report.title || 'Farm Performance Report'}</h3>
          <p className="mt-1 text-sm tabular-nums text-slate-600 dark:text-slate-400">
            {formatDisplayDate(report.fromDate, farmConfig?.settings.dateFormat)} – {formatDisplayDate(report.toDate, farmConfig?.settings.dateFormat)} · {report.batchNames.length} batches · {report.recordCount} approved records
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{report.sourceNote}</p>
        </header>

        {report.sections.length === 0 && (
          <p className="erp-card border-dashed p-5 text-center text-sm text-slate-500 dark:text-slate-400">
            Select one or more sections to build the report.
          </p>
        )}

        {includedSections.includes('production') && report.eggVsTarget.target > 0 && (
          <section className="erp-card p-4">
            <h4 className="font-semibold text-slate-800 dark:text-slate-100">Eggs collected vs configured target</h4>
            <div className="mt-3 space-y-2 text-sm">
              <div className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2">
                <span className="text-slate-600 dark:text-slate-400">Actual</span>
                <div className="h-4 overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
                  <div className="h-full rounded bg-emerald-600" style={{ width: `${Math.min(100, (report.eggVsTarget.actual / Math.max(report.eggVsTarget.actual, report.eggVsTarget.target)) * 100)}%` }} />
                </div>
                <strong className="tabular-nums text-slate-900 dark:text-slate-100">{report.eggVsTarget.actual.toLocaleString()}</strong>
              </div>
              <div className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2">
                <span className="text-slate-600 dark:text-slate-400">Target</span>
                <div className="h-4 overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
                  <div className="h-full rounded bg-slate-400 dark:bg-slate-600" style={{ width: `${Math.min(100, (report.eggVsTarget.target / Math.max(report.eggVsTarget.actual, report.eggVsTarget.target)) * 100)}%` }} />
                </div>
                <strong className="tabular-nums text-slate-900 dark:text-slate-100">{report.eggVsTarget.target.toLocaleString()}</strong>
              </div>
            </div>
          </section>
        )}

        {report.sections.map((section) => (
          <section key={section.key} className="erp-card overflow-hidden">
            <h4 className="border-b border-[var(--erp-border)] bg-emerald-50/80 px-4 py-3 text-sm font-bold text-emerald-950 dark:bg-emerald-500/10 dark:text-emerald-300">
              {section.title}
            </h4>
            <div className="divide-y divide-[var(--erp-border)]">
              {section.rows.map((row, index) => (
                <div key={`${row.label}-${index}`} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[minmax(12rem,1fr)_minmax(9rem,auto)]">
                  <span className="font-medium text-slate-700 dark:text-slate-300">{row.label}</span>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-right">
                    {money(row.value, farmConfig?.settings.currencySymbol || '₦')}
                  </span>
                  {row.detail && <span className="text-xs text-slate-500 dark:text-slate-400 sm:col-span-2">{row.detail}</span>}
                </div>
              ))}
            </div>
          </section>
        ))}

        {report.comments && (
          <section className="erp-card p-4">
            <h4 className="font-semibold text-slate-900 dark:text-slate-100">Comments</h4>
            <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">{report.comments}</p>
          </section>
        )}
      </article>

      {savedTemplates.length > 0 && (
        <section className="erp-card p-4">
          <h3 className="font-semibold text-slate-900 dark:text-slate-100">Saved templates on this device</h3>
          <ul className="mt-2 divide-y divide-[var(--erp-border)]">
            {savedTemplates.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span className="text-slate-800 dark:text-slate-200">
                  {item.name} <span className="text-slate-500 dark:text-slate-400">· {item.sections.length} sections</span>
                </span>
                <button
                  type="button"
                  aria-label={`Delete ${item.name}`}
                  onClick={() => persistTemplates(savedTemplates.filter((x) => x.id !== item.id))}
                  className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-500/15 dark:hover:text-red-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
