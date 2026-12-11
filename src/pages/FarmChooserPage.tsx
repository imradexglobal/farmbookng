import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Building2, CheckCircle2, Egg, LogOut, Mail, Plus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ThemeToggle } from '../components/ThemeToggle';
import { userFriendlyError } from '../utils/userFriendlyError';
import type { FarmInvite } from '../types/farm';

export function FarmChooserPage({ allowBack = false }: { allowBack?: boolean }) {
  const navigate = useNavigate();
  const {
    user,
    activeTenantId,
    memberships,
    pendingInvites,
    selectFarm,
    acceptInvite,
    logout,
  } = useAuth();
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const activeMemberships = memberships.filter(
    (m) => m.active !== false && m.inviteStatus !== 'revoked' && m.farmStatus !== 'suspended'
  );

  function handleSelect(tenantId: string) {
    setError('');
    try {
      selectFarm(tenantId);
      navigate('/', { replace: true });
    } catch (reason) {
      setError(userFriendlyError(reason, 'open that farm workspace'));
    }
  }

  async function handleAccept(invite: FarmInvite) {
    setError('');
    setAcceptingId(`${invite.tenantId}:${invite.id}`);
    try {
      await acceptInvite(invite);
      navigate('/', { replace: true });
    } catch (reason) {
      setError(userFriendlyError(reason, 'accept this farm invitation'));
    } finally {
      setAcceptingId(null);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-gradient-to-br from-emerald-950 via-[#091F18] to-slate-950 p-4 dark:from-[#070C12] dark:via-[#0B161C] dark:to-[#091118]">
      <div className="absolute right-4 top-4">
        <ThemeToggle variant="pill" inverse />
      </div>

      <div className="w-full max-w-xl space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#121B25] sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
              <Egg className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
                Choose Farm Workspace
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
                Signed in as <strong className="text-slate-700 dark:text-slate-200">{user?.email}</strong>
              </p>
            </div>
          </div>
          {allowBack && activeTenantId && (
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="erp-btn-secondary !h-8 shrink-0 !px-3 text-xs"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>
          )}
        </div>

        {error && <div className="erp-banner-error">{error}</div>}

        <div className="space-y-2.5">
          {activeMemberships.map((m) => {
            const isCurrent = activeTenantId === m.tenantId;
            return (
              <button
                key={m.tenantId}
                type="button"
                onClick={() => handleSelect(m.tenantId)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl border p-4 text-left transition ${
                  isCurrent
                    ? 'border-emerald-600 bg-emerald-50/80 ring-1 ring-emerald-500/30 dark:border-emerald-500/60 dark:bg-emerald-500/15'
                    : 'border-slate-200 bg-slate-50/70 hover:border-emerald-500/60 hover:bg-emerald-50/40 dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-emerald-500/50'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                      {m.farmName || m.tenantId}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {m.farmCode ? <span className="font-mono">{m.farmCode} · </span> : null}
                      Role: <span className="font-semibold capitalize">{m.role}</span>
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white dark:bg-emerald-600">
                  {isCurrent ? 'Active' : 'Open'}
                </span>
              </button>
            );
          })}
        </div>

        {pendingInvites.length > 0 && (
          <section className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-500/30 dark:bg-amber-500/10">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-amber-700 dark:text-amber-300" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-amber-900 dark:text-amber-200">
                Pending Invitations ({pendingInvites.length})
              </h2>
            </div>
            {pendingInvites.map((invite) => {
              const key = `${invite.tenantId}:${invite.id}`;
              return (
                <div
                  key={key}
                  className="flex flex-col justify-between gap-2 rounded-lg border border-amber-200/80 bg-white p-3 dark:border-slate-700 dark:bg-slate-900 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                      {invite.farmName || invite.tenantId}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Role: <span className="font-semibold capitalize">{invite.role}</span> · Invited by {invite.invitedByEmail}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(acceptingId)}
                    onClick={() => void handleAccept(invite)}
                    className="erp-btn-primary !h-8 shrink-0 !px-3 text-xs"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {acceptingId === key ? 'Joining…' : 'Accept & Open'}
                  </button>
                </div>
              );
            })}
          </section>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <button
            type="button"
            onClick={() => navigate('/farms/new')}
            className="erp-btn-secondary !h-9 text-xs"
          >
            <Plus className="h-4 w-4" /> Register Another Farm
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
