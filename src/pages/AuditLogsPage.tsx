import { useEffect, useMemo, useState } from 'react';
import { History, Search } from 'lucide-react';
import { useFarmData } from '../contexts/FarmDataContext';
import { getAuditLogs, type AuditLogEntry } from '../services/firestoreService';
import { formatDisplayDate } from '../utils/farmCalculations';
import { PageHeader } from '../components/ui/PageHeader';
import { StatusBadge } from '../components/ui/StatusBadge';
import { EmptyState } from '../components/ui/EmptyState';

function actionTone(action: string) {
  const lower = action.toLowerCase();
  if (lower.includes('delete') || lower.includes('void') || lower.includes('remove') || lower.includes('reject')) return 'danger' as const;
  if (lower.includes('create') || lower.includes('add') || lower.includes('approve')) return 'success' as const;
  if (lower.includes('update') || lower.includes('edit')) return 'info' as const;
  return 'neutral' as const;
}

export function AuditLogsPage() {
  const { farmConfig } = useFarmData();
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    getAuditLogs(200).then(setLogs);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.userEmail.toLowerCase().includes(q) ||
        l.userRole.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.entity.toLowerCase().includes(q) ||
        String(l.entityId).toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q)
    );
  }, [logs, search]);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="hidden sm:block">
        <PageHeader
          eyebrow="Security & Governance"
          title="Audit Trail"
          description="Immutable log of record creations, updates, approvals, and deletions across the farm"
          actions={
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search user, action, entity..."
                className="erp-input pl-9"
              />
            </div>
          }
        />
      </div>

      {/* Mobile Sticky Search Bar */}
      <div className="sticky top-13 z-20 -mx-3 flex items-center gap-2 border-b border-[var(--erp-border)] bg-[var(--erp-surface)]/95 px-3 py-2 backdrop-blur-sm sm:hidden">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search user, action, entity..."
            aria-label="Search audit trail"
            className="erp-input !h-8 !pl-8 text-xs"
          />
        </div>
        <span className="shrink-0 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {filtered.length}
        </span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={History}
          title={logs.length === 0 ? 'No audit entries yet' : 'No matching audit entries'}
          description={logs.length === 0 ? 'Activity logs will appear automatically as team members create and update records.' : 'Try adjusting your search keywords.'}
        />
      ) : (
        <>
          {/* Mobile Audit Cards */}
          <div className="erp-card divide-y divide-[var(--erp-border)] md:hidden">
            {filtered.map((l) => (
              <div key={l.id} className="space-y-1.5 px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <StatusBadge tone={actionTone(l.action)}>{l.action}</StatusBadge>
                    <span className="truncate font-mono text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      {l.entity} <span className="text-slate-400">({l.entityId})</span>
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                    {formatDisplayDate(l.timestamp, dateFormat)}{' '}
                    {new Date(l.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <p className="text-xs leading-snug text-slate-700 dark:text-slate-300">{l.summary}</p>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="truncate font-medium text-slate-800 dark:text-slate-200">{l.userEmail}</span>
                  <StatusBadge tone="neutral">{l.userRole}</StatusBadge>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="erp-table-wrap hidden md:block">
            <table className="erp-table min-w-[780px]">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>User</th>
                  <th>Role</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Summary</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatDisplayDate(l.timestamp, dateFormat)}{' '}
                      {new Date(l.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="font-medium text-slate-900 dark:text-slate-100">{l.userEmail}</td>
                    <td>
                      <StatusBadge tone="neutral">{l.userRole}</StatusBadge>
                    </td>
                    <td>
                      <StatusBadge tone={actionTone(l.action)}>{l.action}</StatusBadge>
                    </td>
                    <td className="font-mono text-xs text-slate-700 dark:text-slate-300">
                      {l.entity} <span className="text-slate-400 dark:text-slate-500">({l.entityId})</span>
                    </td>
                    <td className="text-slate-600 dark:text-slate-300">{l.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
