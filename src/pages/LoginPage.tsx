import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useState } from 'react';
import { Egg, Lock, Mail, User } from 'lucide-react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { useAuth } from '../contexts/AuthContext';
import { ThemeToggle } from '../components/ThemeToggle';
import { auth, isFirebaseConfigured } from '../lib/firebase';

export function LoginPage() {
  const { signIn, signUp } = useAuth();
  const [isSignUp, setIsSignUp] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      if (isSignUp) {
        await signUp(email.trim(), password, displayName.trim());
      } else {
        await signIn(email.trim(), password);
      }
    } catch (err) {
      setError(userFriendlyError(err, isSignUp ? 'create your account' : 'sign in'));
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotPassword() {
    const cleanEmail = email.trim();
    setError('');
    setMessage('');
    if (!cleanEmail.includes('@')) {
      setError('Enter your account email address above to receive a password reset link.');
      return;
    }
    if (!isFirebaseConfigured) {
      setError('Firebase is not configured. Add VITE_FIREBASE_* variables to enable password resets.');
      return;
    }
    setBusy(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setMessage('If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.');
    } catch (err) {
      setError(userFriendlyError(err, 'send a password reset email'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-gradient-to-br from-emerald-950 via-[#091F18] to-slate-950 p-4 dark:from-[#070C12] dark:via-[#0B161C] dark:to-[#091118]">
      <div className="absolute right-4 top-4">
        <ThemeToggle variant="pill" inverse />
      </div>

      <div className="w-full max-w-md space-y-6 rounded-2xl border border-slate-200 bg-white p-7 shadow-2xl dark:border-slate-800 dark:bg-[#121B25] sm:p-8">
        <div className="space-y-2 text-center">
          <div className="inline-flex rounded-xl bg-emerald-100 p-3 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
            <Egg className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Farm Book Ng</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {isSignUp
              ? 'Create your account to register a poultry farm or accept a farm invitation'
              : 'Sign in to manage poultry operations, inventory & sales'}
          </p>
        </div>

        {error && <div className="erp-banner-error">{error}</div>}
        {message && (
          <div role="status" className="erp-banner-success">
            {message}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {isSignUp && (
            <div>
              <label className="erp-label text-xs font-semibold">Your Name</label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Full name"
                  className="erp-input pl-10"
                />
              </div>
            </div>
          )}

          <div>
            <label className="erp-label text-xs font-semibold">
              {isSignUp ? 'Email Address' : 'Username or Email'}
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type={isSignUp ? 'email' : 'text'}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={isSignUp ? 'owner@yourfarm.com' : 'username or email'}
                className="erp-input pl-10"
              />
            </div>
          </div>

          {!isSignUp && (
            <div className="-mt-2 text-right">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleForgotPassword()}
                className="text-xs font-semibold text-emerald-700 hover:underline disabled:opacity-60 dark:text-emerald-400"
              >
                Forgot password?
              </button>
            </div>
          )}

          <div>
            <label className="erp-label text-xs font-semibold">Password</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="password"
                required
                minLength={isSignUp ? 6 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="erp-input pl-10"
              />
            </div>
          </div>

          <button type="submit" disabled={busy} className="erp-btn-primary min-h-9 w-full sm:min-h-10">
            {busy ? (isSignUp ? 'Creating account…' : 'Signing in…') : isSignUp ? 'Register Account' : 'Sign In'}
          </button>
        </form>

        <div className="text-center text-sm text-slate-500 dark:text-slate-400">
          {isSignUp ? 'Already have an account?' : 'Registering a new farm?'}{' '}
          <button
            type="button"
            onClick={() => {
              setIsSignUp(!isSignUp);
              setError('');
              setMessage('');
            }}
            className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
          >
            {isSignUp ? 'Sign In' : 'Create Account'}
          </button>
        </div>
      </div>
    </div>
  );
}
