import { AlertTriangle, CheckCircle2, CloudOff, LoaderCircle, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { flushOutbox, getPendingOutboxCount, getPendingOutboxError, subscribeToOutboxStatus } from '../services/outboxService';

interface SyncStatusIndicatorProps {
  compact?: boolean;
  dark?: boolean;
}

export function SyncStatusIndicator({ compact = false, dark = false }: SyncStatusIndicatorProps) {
  const { isOnline } = useAuth();
  const [pendingCount, setPendingCount] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const [count, latestError] = await Promise.all([getPendingOutboxCount(), getPendingOutboxError()]);
      if (active) {
        setPendingCount(count);
        setSyncError(latestError);
        setChecking(false);
      }
    };
    void refresh();
    const unsubscribe = subscribeToOutboxStatus(() => { void refresh(); });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const failed = isOnline && pendingCount > 0 && Boolean(syncError);
  const syncing = isOnline && pendingCount > 0 && !failed;
  const label = !isOnline
    ? pendingCount > 0 ? `Offline · ${pendingCount} pending` : 'Offline'
    : failed
      ? `Sync error · ${pendingCount} pending`
    : syncing
      ? `Syncing · ${pendingCount} pending`
      : 'Synced';
  const title = !isOnline
    ? pendingCount > 0
      ? `${pendingCount} change${pendingCount === 1 ? '' : 's'} saved locally and waiting for a connection.${syncError ? ` Last upload error: ${syncError}` : ''}`
      : 'You are offline. Changes will be saved locally.'
    : failed
      ? `The latest outbox upload failed. It will retry automatically. Error: ${syncError}`
    : syncing
      ? `${pendingCount} change${pendingCount === 1 ? '' : 's'} waiting to sync.`
      : 'All local changes are synced.';

  const Icon = !isOnline
    ? pendingCount > 0 ? CloudOff : WifiOff
    : checking
      ? LoaderCircle
      : failed
        ? AlertTriangle
      : syncing
        ? LoaderCircle
        : CheckCircle2;

  const colorClass = dark
    ? !isOnline || failed ? 'bg-amber-600 text-white' : syncing ? 'bg-sky-700 text-sky-100' : 'bg-emerald-800 text-emerald-200'
    : !isOnline || failed ? 'border-amber-200 bg-amber-50 text-amber-800' : syncing ? 'border-sky-200 bg-sky-50 text-sky-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800';

  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        role="status"
        aria-live="polite"
        title={title}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-medium whitespace-nowrap ${colorClass} ${dark ? 'border-transparent' : ''}`}
      >
        <Icon className={`h-3.5 w-3.5 ${syncing || checking ? 'animate-spin' : ''}`} aria-hidden="true" />
        {!compact && <span>{label}</span>}
        {compact && pendingCount > 0 && <span>{pendingCount}</span>}
      </span>
      {failed && <button type="button" disabled={retrying} onClick={() => { setRetrying(true); void flushOutbox().finally(() => setRetrying(false)); }} className="rounded-md border border-amber-300 px-2 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50" title={syncError ?? 'Retry pending uploads'}>{retrying ? 'Retrying…' : 'Retry'}</button>}
    </span>
  );
}

export function NetworkStatusIcon() {
  const { isOnline } = useAuth();
  return isOnline ? <Wifi className="h-3.5 w-3.5" aria-hidden="true" /> : <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />;
}
