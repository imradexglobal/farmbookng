import React, { useMemo, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, ClipboardList, ShieldCheck } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { EmptyState } from '../components/ui/EmptyState';
import { StatusBadge } from '../components/ui/StatusBadge';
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

  const rows = useMemo(
    () =>
      recentRecords
        .filter((record) => {
          const batch = batches.find((candidate) => candidate.batchId === record.batchId);
          return Boolean(batch && hasUnitAccess(record.unitId || record.unitName || batch.unitId || batch.buildingName));
        })
        .filter((record) => {
          if (batchId && record.batchId !== batchId) return false;
          if (filterDate && record.recordDate !== filterDate) return false;
          const status = record.approvalStatus ?? 'approved';
          return filterStatus === 'all' || filterStatus === status;
        })
        .sort((a, b) => b.recordDate.localeCompare(a.recordDate)),
    [recentRecords, batches, hasUnitAccess, batchId, filterDate, filterStatus]
  );

  function resumeEditing(record: (typeof rows)[number]) {
    if (!canEdit) return;
    navigate(`/production?batchId=${encodeURIComponent(record.batchId)}&date=${encodeURIComponent(record.recordDate)}`);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => navigate(`/production${batchId ? `?batchId=${encodeURIComponent(batchId)}` : ''}`)}
            className="mb-2.5 inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Daily Production &amp; Egg Collections
          </button>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
            Production History
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {selectedBatch
              ? `${extractPenFromBatchId(selectedBatch.batchId)} · ${selectedBatch.batchId}`
              : 'Choose a batch or date to review daily production records.'}
          </p>
        </div>
        {!fullHistoryLoaded && (
          <button type="button" onClick={loadFullHistory} className="erp-btn-secondary">
            Load Full History
          </button>
        )}
      </div>

      <section className="erp-card overflow-hidden">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--erp-border)] p-4">
          <label className="grid gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
            Batch
            <select
              value={batchId}
              onChange={(event) => {
                setBatchId(event.target.value);
                setFilterDate('');
                setFilterStatus('all');
              }}
              className="erp-select min-w-56"
            >
              <option value="">All accessible batches</option>
              {allowedBatches.map((batch) => (
                <option key={batch.batchId} value={batch.batchId}>
                  {extractPenFromBatchId(batch.batchId)} · {batch.batchId}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <select
              aria-label="Filter by approval status"
              value={filterStatus}
              onChange={(event) => setFilterStatus(event.target.value as 'all' | 'pending' | 'approved')}
              className="erp-select w-auto"
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
            </select>
            <label className="grid gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
              Exact date
              <FormattedDateInput
                aria-label="Filter history by exact date"
                value={filterDate}
                onChange={setFilterDate}
                dateFormat={dateFormat}
                className="erp-input w-40"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setFilterDate('');
                setFilterStatus('all');
              }}
              className="erp-btn-secondary"
            >
              Reset filters
            </button>
          </div>
        </div>

        <p className="border-b border-[var(--erp-border)] bg-[var(--erp-surface-2)] px-4 py-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
          {rows.length} matching records · newest first. {canEdit ? 'Select a row to resume editing.' : ''}
        </p>

        {rows.length === 0 ? (
          <div className="p-6">
            <EmptyState icon={ClipboardList} title="No records match these filters" description="Adjust the batch, status, or date filters above." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="erp-table">
              <thead>
                <tr>
                  <th className="w-8"></th>
                  <th>Date</th>
                  <th>Batch ID</th>
                  <th className="text-center">Picks</th>
                  <th className="text-right">Saleable</th>
                  <th className="text-right">Cracked</th>
                  <th className="text-right">Damaged</th>
                  <th className="text-right">Mort</th>
                  <th className="text-right">Feed (kg)</th>
                  <th>Status</th>
                  {canApprove && <th>Approve</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((record) => {
                  const collections = record.eggCollections ?? [];
                  const mortalityLogs = record.mortalityLogs ?? [];
                  const hasDetails = collections.length > 0 || mortalityLogs.length > 0;
                  const expanded = Boolean(expandedRows[record.id]);
                  const status = record.approvalStatus ?? 'approved';
                  const feedKg = (record.feedUsage ?? []).reduce((sum, item) => sum + item.kilogramsUsed, 0);
                  return (
                    <React.Fragment key={record.id}>
                      <tr onClick={() => resumeEditing(record)} className={canEdit ? 'cursor-pointer' : ''}>
                        <td onClick={(event) => event.stopPropagation()}>
                          {hasDetails && (
                            <button
                              type="button"
                              aria-label={expanded ? 'Collapse details' : 'Expand details'}
                              onClick={() => setExpandedRows((prev) => ({ ...prev, [record.id]: !expanded }))}
                              className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                            >
                              {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </button>
                          )}
                        </td>
                        <td className="whitespace-nowrap font-medium tabular-nums text-slate-900 dark:text-slate-100">
                          {formatDisplayDate(record.recordDate, dateFormat)}
                        </td>
                        <td className="font-mono text-xs font-medium text-slate-700 dark:text-slate-300">{record.batchId}</td>
                        <td className="text-center tabular-nums">{collections.length || (record.eggProduction ? 1 : 0)}</td>
                        <td className="text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {record.eggProduction ? `${record.eggProduction.cratesProduced}c / ${record.eggProduction.piecesProduced}p` : '—'}
                        </td>
                        <td className="text-right tabular-nums text-amber-700 dark:text-amber-400">
                          {record.eggProduction?.crackedProduced ?? '—'}
                        </td>
                        <td className="text-right tabular-nums text-red-600 dark:text-red-400">
                          {record.eggProduction?.damagedProduced ?? '—'}
                        </td>
                        <td className="text-right tabular-nums">{record.mortality}</td>
                        <td className="text-right tabular-nums">{feedKg}</td>
                        <td>
                          <StatusBadge tone={status === 'pending' ? 'warning' : 'success'}>
                            {status === 'pending' ? 'Pending' : 'Approved'}
                          </StatusBadge>
                        </td>
                        {canApprove && (
                          <td onClick={(event) => event.stopPropagation()}>
                            {status === 'pending' && profile && (
                              <button
                                type="button"
                                disabled={Boolean(approvingId)}
                                onClick={async () => {
                                  setApprovingId(record.id);
                                  try {
                                    await approveDailyRecord(record.id, profile.email, profile.role);
                                    await refreshSummariesAndRecent();
                                  } finally {
                                    setApprovingId('');
                                  }
                                }}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline dark:text-sky-400"
                              >
                                <ShieldCheck className="h-3.5 w-3.5" />
                                {approvingId === record.id ? 'Approving…' : 'Approve'}
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                      {expanded && hasDetails && (
                        <tr className="bg-[var(--erp-surface-2)]">
                          <td colSpan={canApprove ? 11 : 10} className="space-y-3 px-6 py-4">
                            {collections.length > 0 && (
                              <div>
                                <div className="mb-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                                  Individual Egg Collections
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                  {collections.map((collection) => (
                                    <div
                                      key={collection.collectionId}
                                      className="erp-card flex justify-between p-2.5 text-xs"
                                    >
                                      <div>
                                        <span className="font-semibold text-slate-800 dark:text-slate-100">{collection.label}</span>{' '}
                                        <span className="tabular-nums text-slate-400">{collection.collectionTime}</span>
                                      </div>
                                      <div className="text-right tabular-nums">
                                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                          {collection.cratesProduced}c/{collection.piecesProduced}p
                                        </span>{' '}
                                        <span className="ml-1 text-amber-700 dark:text-amber-400">Crk:{collection.crackedProduced}</span>{' '}
                                        <span className="ml-1 text-red-600 dark:text-red-400">Dmg:{collection.damagedProduced}</span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                            {mortalityLogs.length > 0 && (
                              <div>
                                <div className="mb-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                                  Mortality, Culls, Lab &amp; Sold Breakdown
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                  {mortalityLogs.map((entry) => (
                                    <div
                                      key={entry.entryId}
                                      className="rounded-xl border border-red-200 bg-red-50/60 p-2.5 text-xs dark:border-red-500/30 dark:bg-red-500/10"
                                    >
                                      <span className="font-semibold capitalize text-red-700 dark:text-red-300">
                                        {entry.eventType} ({entry.count})
                                      </span>
                                      <span className="ml-1.5 text-slate-500 dark:text-slate-400">· {entry.period}</span>
                                      <p className="mt-0.5 text-slate-700 dark:text-slate-300">
                                        {entry.reason}
                                        {entry.note ? ` — ${entry.note}` : ''}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
