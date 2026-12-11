import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Building2, CheckCircle2, Egg, LogOut, Mail } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ThemeToggle } from '../components/ThemeToggle';
import { userFriendlyError } from '../utils/userFriendlyError';
import type { FarmInvite } from '../types/farm';

export function FarmOnboardingPage({ allowBack = false }: { allowBack?: boolean }) {
  const navigate = useNavigate();
  const {
    user,
    activeTenantId,
    pendingInvites,
    deactivatedOnly,
    createFarm,
    acceptInvite,
    logout,
  } = useAuth();

  const [farmName, setFarmName] = useState('');
  const [farmCode, setFarmCode] = useState('');
  const [ownerDisplayName, setOwnerDisplayName] = useState(user?.displayName || '');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [currencySymbol, setCurrencySymbol] = useState('₦');
  const [busy, setBusy] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function handleCreateFarm(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await createFarm({
        farmName,
        farmCode,
        ownerDisplayName,
        phone,
        address,
        currencySymbol,
      });
      navigate('/', { replace: true });
    } catch (reason) {
      setError(userFriendlyError(reason, 'register your farm'));
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptInvite(invite: FarmInvite) {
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
      <div className="absolute right-4 top-4 flex items-center gap-2">
        <ThemeToggle variant="pill" inverse />
      </div>

      <div className="w-full max-w-xl space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#121B25] sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
              <Egg className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
                {allowBack && activeTenantId ? 'Register a New Farm' : 'Set Up Your Farm Workspace'}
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

        {deactivatedOnly && pendingInvites.length === 0 && (
          <div className="erp-banner-warning text-xs sm:text-sm">
            Your previous farm access was deactivated or revoked. You can register your own independent farm below, or contact your farm administrator to reactivate your membership.
          </div>
        )}

        {error && <div className="erp-banner-error">{error}</div>}

        {pendingInvites.length > 0 && (
          <section className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-500/30 dark:bg-emerald-500/10">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              <h2 className="text-sm font-bold text-emerald-950 dark:text-emerald-200">
                Pending Farm Invitations ({pendingInvites.length})
              </h2>
            </div>
            <div className="space-y-2.5">
              {pendingInvites.map((invite) => {
                const key = `${invite.tenantId}:${invite.id}`;
                const accepting = acceptingId === key;
                return (
                  <div
                    key={key}
                    className="flex flex-col justify-between gap-3 rounded-lg border border-emerald-200/80 bg-white p-3 dark:border-slate-700 dark:bg-slate-900 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                        {invite.farmName || invite.tenantId}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Role: <span className="font-semibold capitalize text-slate-700 dark:text-slate-300">{invite.role}</span> · Invited by {invite.invitedByEmail}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy || Boolean(acceptingId)}
                      onClick={() => void handleAcceptInvite(invite)}
                      className="erp-btn-primary !h-8 shrink-0 !px-3 text-xs"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {accepting ? 'Joining…' : 'Accept & Open Farm'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <form onSubmit={handleCreateFarm} className="space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
            <Building2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Register Independent Farm
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="erp-label text-xs font-semibold">Farm Name *</label>
              <input
                type="text"
                required
                minLength={2}
                value={farmName}
                onChange={(e) => setFarmName(e.target.value)}
                placeholder="e.g. Greenfield Poultry Farms"
                className="erp-input"
              />
            </div>

            <div>
              <label className="erp-label text-xs font-semibold">Farm Code (Optional)</label>
              <input
                type="text"
                value={farmCode}
                onChange={(e) => setFarmCode(e.target.value.toUpperCase())}
                placeholder="Auto e.g. GPF-01"
                className="erp-input font-mono uppercase"
              />
            </div>

            <div>
              <label className="erp-label text-xs font-semibold">Currency Symbol</label>
              <input
                type="text"
                maxLength={5}
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                placeholder="₦"
                className="erp-input"
              />
            </div>

            <div>
              <label className="erp-label text-xs font-semibold">Owner Display Name</label>
              <input
                type="text"
                value={ownerDisplayName}
                onChange={(e) => setOwnerDisplayName(e.target.value)}
                placeholder="Full name"
                className="erp-input"
              />
            </div>

            <div>
              <label className="erp-label text-xs font-semibold">Phone (Optional)</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. +234 800 000 0000"
                className="erp-input"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="erp-label text-xs font-semibold">Farm Address / Location (Optional)</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="City, State"
                className="erp-input"
              />
            </div>
          </div>

          <button type="submit" disabled={busy || Boolean(acceptingId)} className="erp-btn-primary min-h-10 w-full">
            {busy ? 'Creating farm workspace…' : 'Create Farm & Enter Workspace'}
          </button>
        </form>

        <div className="flex items-center justify-between border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <span>Each farm keeps completely isolated flocks, staff, stock, and ledgers.</span>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex shrink-0 items-center gap-1 font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
