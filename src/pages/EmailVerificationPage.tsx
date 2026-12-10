import { userFriendlyError } from '../utils/userFriendlyError';
import { useState } from 'react';
import { CheckCircle2, MailCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function EmailVerificationPage() {
  const { user, sendVerificationEmail, refreshEmailVerification, logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function resend() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await sendVerificationEmail();
      setMessage(`Verification email sent to ${user?.email || 'your email address'}. Check your inbox and spam folder.`);
    } catch (reason) {
      setError(userFriendlyError(reason, 'send the verification email'));
    } finally {
      setBusy(false);
    }
  }

  async function checkVerification() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const verified = await refreshEmailVerification();
      setMessage(verified ? 'Email verified. Opening Farm Book…' : 'Email is not verified yet. Open the link in your email, then check again.');
    } catch (reason) {
      setError(userFriendlyError(reason, 'check verification status'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-900 via-emerald-800 to-slate-900 p-4">
      <section className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-xl">
        <div className="mx-auto inline-flex rounded-xl bg-emerald-100 p-3 text-emerald-700"><MailCheck className="h-8 w-8" /></div>
        <h1 className="mt-4 text-2xl font-bold text-slate-900">Verify your email</h1>
        <p className="mt-2 text-sm text-slate-600">
          Verify <strong>{user?.email}</strong> to access Farm Book. Open the verification link from your email, then come back and check again.
        </p>
        {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-left text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-left text-sm text-emerald-800">{message}</p>}
        <div className="mt-6 grid gap-2">
          <button type="button" disabled={busy} onClick={() => void checkVerification()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
            <CheckCircle2 className="h-4 w-4" /> I verified my email
          </button>
          <button type="button" disabled={busy} onClick={() => void resend()} className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            {busy ? 'Please wait…' : 'Resend verification email'}
          </button>
          <button type="button" disabled={busy} onClick={() => void logout()} className="mt-2 text-sm font-medium text-slate-500 hover:text-slate-800">Sign out</button>
        </div>
      </section>
    </main>
  );
}
