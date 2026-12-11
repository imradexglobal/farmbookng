import { userFriendlyError } from '../utils/userFriendlyError';
import { useState } from 'react';
import { CheckCircle2, MailCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ThemeToggle } from '../components/ThemeToggle';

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
    <main className="relative flex min-h-screen items-center justify-center bg-gradient-to-br from-emerald-950 via-[#091F18] to-slate-950 p-4 dark:from-[#070C12] dark:via-[#0B161C] dark:to-[#091118]">
      <div className="absolute right-4 top-4">
        <ThemeToggle variant="pill" inverse />
      </div>
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-2xl dark:border-slate-800 dark:bg-[#121B25] sm:p-8">
        <div className="mx-auto inline-flex rounded-xl bg-emerald-100 p-3 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
          <MailCheck className="h-8 w-8" />
        </div>
        <h1 className="mt-4 text-2xl font-bold text-slate-900 dark:text-slate-100">Verify your email</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Verify <strong className="text-slate-900 dark:text-slate-200">{user?.email}</strong> to access Farm Book. Open the verification link from your email, then come back and check again.
        </p>
        {error && <p role="alert" className="erp-banner-error mt-4 text-left">{error}</p>}
        {message && <p role="status" className="erp-banner-success mt-4 text-left">{message}</p>}
        <div className="mt-6 grid gap-2">
          <button type="button" disabled={busy} onClick={() => void checkVerification()} className="erp-btn-primary min-h-9 sm:min-h-10">
            <CheckCircle2 className="h-4 w-4" /> I verified my email
          </button>
          <button type="button" disabled={busy} onClick={() => void resend()} className="erp-btn-secondary min-h-9 sm:min-h-10">
            {busy ? 'Please wait…' : 'Resend verification email'}
          </button>
          <button type="button" disabled={busy} onClick={() => void logout()} className="mt-2 text-sm font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200">
            Sign out
          </button>
        </div>
      </section>
    </main>
  );
}
