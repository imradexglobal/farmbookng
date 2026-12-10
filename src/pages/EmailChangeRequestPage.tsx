import { userFriendlyError } from '../utils/userFriendlyError';
import { useState } from 'react';
import { MailCheck, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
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

  return <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-900 via-emerald-800 to-slate-900 p-4">
    <section className="w-full max-w-lg space-y-5 rounded-2xl bg-white p-7 shadow-xl">
      <div className="text-center"><div className="inline-flex rounded-xl bg-emerald-100 p-3 text-emerald-700"><MailCheck className="h-8 w-8" /></div><h1 className="mt-3 text-2xl font-bold text-slate-900">Login email change requested</h1></div>
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        An administrator requested that your Farm Book login change from <strong>{user?.email}</strong> to <strong>{request?.requestedEmail}</strong>. Confirm the request with your current password. Firebase will send a verification link to the new address.
      </div>
      <form onSubmit={(event) => void startChange(event)} className="space-y-3">
        <label className="block text-sm font-medium text-slate-700">Current password
          <input autoComplete="current-password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button type="submit" disabled={busy} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"><ShieldCheck className="h-4 w-4" /> {busy ? 'Sending…' : 'Confirm and send verification link'}</button>
      </form>
      <button type="button" disabled={busy} onClick={() => void syncVerifiedEmail()} className="min-h-11 w-full rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">I opened the verification link — check my account</button>
      {message && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex justify-between border-t border-slate-100 pt-3 text-sm"><button type="button" onClick={onDismiss} className="font-medium text-slate-600 hover:text-slate-900">Do this later</button><button type="button" disabled={busy} onClick={() => void logout()} className="font-medium text-slate-600 hover:text-slate-900">Sign out</button></div>
    </section>
  </main>;
}
