import { useEffect, useState } from 'react';
import { useFarmData } from '../contexts/FarmDataContext';
import { getAuditLogs, type AuditLogEntry } from '../services/firestoreService';
import { formatDisplayDate } from '../utils/farmCalculations';

export function AuditLogsPage() {
  const { farmConfig } = useFarmData();
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);

  useEffect(() => {
    getAuditLogs(200).then(setLogs);
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Audit Trail</h1>
        <p className="text-sm text-slate-500">Immutable log of record creations, updates, and deletions</p>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b">
            <tr>
              <th className="px-4 py-2.5">Timestamp</th>
              <th className="px-4 py-2.5">User</th>
              <th className="px-4 py-2.5">Role</th>
              <th className="px-4 py-2.5">Action</th>
              <th className="px-4 py-2.5">Entity</th>
              <th className="px-4 py-2.5">Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-400">No audit entries yet.</td></tr>
            ) : logs.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50">
                <td className="px-4 py-2 whitespace-nowrap text-xs text-slate-500">{formatDisplayDate(l.timestamp, dateFormat)} {new Date(l.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                <td className="px-4 py-2">{l.userEmail}</td>
                <td className="px-4 py-2 uppercase text-xs">{l.userRole}</td>
                <td className="px-4 py-2 font-medium">{l.action}</td>
                <td className="px-4 py-2">{l.entity} ({l.entityId})</td>
                <td className="px-4 py-2 text-slate-600">{l.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
