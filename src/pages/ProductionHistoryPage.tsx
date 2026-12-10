import React, { useMemo, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, ShieldCheck } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { approveDailyRecord } from '../services/firestoreService';
import { extractPenFromBatchId, formatDisplayDate } from '../utils/farmCalculations';

export function ProductionHistoryPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { profile, hasPerm, hasUnitAccess } = useAuth();
  const { batches, recentRecords, farmConfig, fullHistoryLoaded, loadFullHistory, refreshSummariesAndRecent } = useFarmData();
  const allowedBatches = useMemo(() => batches.filter((batch) => hasUnitAccess(batch.unitId || batch.buildingName)), [batches, hasUnitAccess]);
  const [batchId, setBatchId] = useState(() => searchParams.get('batchId') || '');
  const [filterDate, setFilterDate] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'approved'>('all');
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [approvingId, setApprovingId] = useState('');
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const canApprove = hasPerm('can_approve_production');
  const canEdit = hasPerm('can_edit_production');
  const selectedBatch = allowedBatches.find((batch) => batch.batchId === batchId);
  const rows = useMemo(() => recentRecords.filter((record) => {
    const batch = batches.find((candidate) => candidate.batchId === record.batchId);
    return Boolean(batch && hasUnitAccess(record.unitId || record.unitName || batch.unitId || batch.buildingName));
  }).filter((record) => {
    if (batchId && record.batchId !== batchId) return false;
    if (filterDate && record.recordDate !== filterDate) return false;
    const status = record.approvalStatus ?? 'approved';
    return filterStatus === 'all' || filterStatus === status;
  }).sort((a, b) => b.recordDate.localeCompare(a.recordDate)), [recentRecords, batches, hasUnitAccess, batchId, filterDate, filterStatus]);

  function resumeEditing(record: (typeof rows)[number]) {
    if (!canEdit) return;
    navigate(`/production?batchId=${encodeURIComponent(record.batchId)}&date=${encodeURIComponent(record.recordDate)}`);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button type="button" onClick={() => navigate(`/production${batchId ? `?batchId=${encodeURIComponent(batchId)}` : ''}`)} className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-emerald-800 hover:text-emerald-950">
            <ArrowLeft className="h-4 w-4" /> Back to Daily Production &amp; Egg Collections
          </button>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Production History</h1>
          <p className="text-sm text-slate-500">{selectedBatch ? `${extractPenFromBatchId(selectedBatch.batchId)} · ${selectedBatch.batchId}` : 'Choose a batch to view its production records.'}</p>
        </div>
        {!fullHistoryLoaded && <button type="button" onClick={loadFullHistory} className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium hover:bg-slate-200">Load Full History</button>}
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4">
          <label className="grid gap-1 text-xs font-medium text-slate-600">Batch
            <select value={batchId} onChange={(event) => { setBatchId(event.target.value); setFilterDate(''); setFilterStatus('all'); }} className="min-w-56 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800">
              <option value="">All accessible batches</option>
              {allowedBatches.map((batch) => <option key={batch.batchId} value={batch.batchId}>{extractPenFromBatchId(batch.batchId)} · {batch.batchId}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <select aria-label="Filter by approval status" value={filterStatus} onChange={(event) => setFilterStatus(event.target.value as 'all' | 'pending' | 'approved')} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="all">All statuses</option><option value="pending">Pending</option><option value="approved">Approved</option>
            </select>
            <label className="grid gap-1 text-xs text-slate-500">Exact date
              <FormattedDateInput aria-label="Filter history by exact date" value={filterDate} onChange={setFilterDate} dateFormat={dateFormat} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <button type="button" onClick={() => { setFilterDate(''); setFilterStatus('all'); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50">Reset filters</button>
          </div>
        </div>
        <p className="px-4 py-2 text-xs text-slate-500">{rows.length} matching records · newest first. {canEdit ? 'Select a row to resume editing.' : ''}</p>
        {rows.length === 0 ? <div className="p-8 text-center text-sm text-slate-500">No records match these filters.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600"><tr>
                <th className="w-8 px-3 py-3"></th><th className="px-3 py-3">Date</th><th className="px-3 py-3">Batch ID</th><th className="px-3 py-3 text-center">Picks</th><th className="px-3 py-3 text-right">Saleable</th><th className="px-3 py-3 text-right">Cracked</th><th className="px-3 py-3 text-right">Damaged</th><th className="px-3 py-3 text-right">Mort</th><th className="px-3 py-3 text-right">Feed (kg)</th><th className="px-3 py-3">Status</th>{canApprove && <th className="px-3 py-3">Approve</th>}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">{rows.map((record) => {
                const collections = record.eggCollections ?? [];
                const mortalityLogs = record.mortalityLogs ?? [];
                const hasDetails = collections.length > 0 || mortalityLogs.length > 0;
                const expanded = Boolean(expandedRows[record.id]);
                const status = record.approvalStatus ?? 'approved';
                const feedKg = (record.feedUsage ?? []).reduce((sum, item) => sum + item.kilogramsUsed, 0);
                return <React.Fragment key={record.id}>
                  <tr onClick={() => resumeEditing(record)} className={canEdit ? 'cursor-pointer transition hover:bg-emerald-50/40' : 'hover:bg-slate-50'}>
                    <td className="px-3 py-2.5" onClick={(event) => event.stopPropagation()}>{hasDetails && <button type="button" aria-label={expanded ? 'Collapse details' : 'Expand details'} onClick={() => setExpandedRows((prev) => ({ ...prev, [record.id]: !expanded }))} className="p-1 text-slate-500">{expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium">{formatDisplayDate(record.recordDate, dateFormat)}</td><td className="px-3 py-2.5 font-medium">{record.batchId}</td>
                    <td className="px-3 py-2.5 text-center">{collections.length || (record.eggProduction ? 1 : 0)}</td><td className="px-3 py-2.5 text-right font-semibold text-emerald-700">{record.eggProduction ? `${record.eggProduction.cratesProduced}c / ${record.eggProduction.piecesProduced}p` : '—'}</td>
                    <td className="px-3 py-2.5 text-right text-amber-700">{record.eggProduction?.crackedProduced ?? '—'}</td><td className="px-3 py-2.5 text-right text-red-600">{record.eggProduction?.damagedProduced ?? '—'}</td><td className="px-3 py-2.5 text-right">{record.mortality}</td><td className="px-3 py-2.5 text-right">{feedKg}</td>
                    <td className="px-3 py-2.5"><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${status === 'pending' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>{status === 'pending' ? 'Pending' : 'Approved'}</span></td>
                    {canApprove && <td className="px-3 py-2.5" onClick={(event) => event.stopPropagation()}>{status === 'pending' && profile && <button type="button" disabled={Boolean(approvingId)} onClick={async () => { setApprovingId(record.id); try { await approveDailyRecord(record.id, profile.email, profile.role); await refreshSummariesAndRecent(); } finally { setApprovingId(''); } }} className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"><ShieldCheck className="h-3.5 w-3.5" />{approvingId === record.id ? 'Approving…' : 'Approve'}</button>}</td>}
                  </tr>
                  {expanded && hasDetails && <tr className="bg-slate-50/80"><td colSpan={canApprove ? 11 : 10} className="space-y-3 px-8 py-3">
                    {collections.length > 0 && <div><div className="mb-1.5 text-xs font-semibold text-slate-600">Individual Egg Collections</div><div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{collections.map((collection) => <div key={collection.collectionId} className="flex justify-between rounded-lg border border-slate-200 bg-white p-2.5 text-xs"><div><span className="font-semibold text-slate-800">{collection.label}</span> <span className="text-slate-400">{collection.collectionTime}</span></div><div className="text-right"><span className="font-semibold text-emerald-700">{collection.cratesProduced}c/{collection.piecesProduced}p</span> <span className="ml-1 text-amber-700">Crk:{collection.crackedProduced}</span> <span className="ml-1 text-red-600">Dmg:{collection.damagedProduced}</span></div></div>)}</div></div>}
                    {mortalityLogs.length > 0 && <div><div className="mb-1.5 text-xs font-semibold text-slate-600">Mortality, Culls, Lab &amp; Sold Breakdown</div><div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{mortalityLogs.map((entry) => <div key={entry.entryId} className="rounded-lg border border-red-100 bg-white p-2.5 text-xs"><span className="font-semibold capitalize text-red-700">{entry.eventType} ({entry.count})</span><span className="ml-1.5 text-slate-500">• {entry.period}</span><p className="mt-0.5 text-slate-600">{entry.reason}{entry.note ? ` — ${entry.note}` : ''}</p></div>)}</div></div>}
                  </td></tr>}
                </React.Fragment>;
              })}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
