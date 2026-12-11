import { userFriendlyError } from '../utils/userFriendlyError';
import { useState } from 'react';
import { MailCheck, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ThemeToggle } from '../components/ThemeToggle';
import { startOwnLoginEmailChange } from '../services/staffAuthService';

export function EmailChangeRequestPage({ onDismiss }: { onDismiss: () => void }) {
  const { user, profile, refreshEmailVerification, logout } = useAuth();
  const request = profile?.emailChangeRequest;
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function startChange(event: React.FormEvent) {
    event.preventDefault();
    if (!request?.requestedEmail) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await startOwnLoginEmailChange(request.requestedEmail, password);
      setPassword('');
      setMessage(`Firebase sent a verification link to ${request.requestedEmail}. Open it to finish changing your login email.`);
    } catch (reason) {
      setError(userFriendlyError(reason, 'start the email change'));
    } finally {
      setBusy(false);
    }
  }

  async function syncVerifiedEmail() {
    setBusy(true); setError(''); setMessage('');
    try {
      const verified = await refreshEmailVerification();
      if (verified && user?.email?.toLowerCase() === request?.requestedEmail.toLowerCase()) {
        setMessage('Your new login email is verified. Farm Book is syncing the account.');
        window.setTimeout(onDismiss, 500);
      } else {
        setMessage('The new email is not active on this signed-in account yet. Open the Firebase link, then sign in using the new address.');
      }
    } catch (reason) {
      setError(userFriendlyError(reason, 'refresh your account'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-gradient-to-br from-emerald-950 via-[#091F18] to-slate-950 p-4 dark:from-[#070C12] dark:via-[#0B161C] dark:to-[#091118]">
      <div className="absolute right-4 top-4">
        <ThemeToggle variant="pill" inverse />
      </div>
      <section className="w-full max-w-lg space-y-5 rounded-2xl border border-slate-200 bg-white p-7 shadow-2xl dark:border-slate-800 dark:bg-[#121B25]">
        <div className="text-center">
          <div className="inline-flex rounded-xl bg-emerald-100 p-3 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
            <MailCheck className="h-8 w-8" />
          </div>
          <h1 className="mt-3 text-2xl font-bold text-slate-900 dark:text-slate-100">Login email change requested</h1>
        </div>
        <div className="erp-banner-warning">
          An administrator requested that your Farm Book login change from <strong>{user?.email}</strong> to <strong>{request?.requestedEmail}</strong>. Confirm the request with your current password. Firebase will send a verification link to the new address.
        </div>
        <form onSubmit={(event) => void startChange(event)} className="space-y-3">
          <div>
            <label className="erp-label text-xs font-semibold">Current password</label>
            <input autoComplete="current-password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} className="erp-input" />
          </div>
          <button type="submit" disabled={busy} className="erp-btn-primary min-h-9 w-full sm:min-h-10">
            <ShieldCheck className="h-4 w-4" /> {busy ? 'Sending…' : 'Confirm and send verification link'}
          </button>
        </form>
        <button type="button" disabled={busy} onClick={() => void syncVerifiedEmail()} className="erp-btn-secondary min-h-9 w-full sm:min-h-10">
          I opened the verification link — check my account
        </button>
        {message && <p role="status" className="erp-banner-success">{message}</p>}
        {error && <p role="alert" className="erp-banner-error">{error}</p>}
        <div className="flex justify-between border-t border-[var(--erp-border)] pt-3 text-sm">
          <button type="button" onClick={onDismiss} className="font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200">Do this later</button>
          <button type="button" disabled={busy} onClick={() => void logout()} className="font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200">Sign out</button>
        </div>
      </section>
    </main>
  );
}
