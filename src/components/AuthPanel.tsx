import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Mail, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function AuthPanel({ onSuccess }: { onSuccess?: () => void }) {
  const {
    signInWithGoogle,
    registerWithEmail,
    signInWithEmail,
    sendPasswordReset,
    authBusy,
    authError,
    clearAuthError,
  } = useAuth();

  const [mode, setMode] = useState<'signin' | 'register' | 'reset'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const handleModeSwitch = (next: 'signin' | 'register' | 'reset') => {
    setMode(next);
    setInfoMessage(null);
    clearAuthError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setInfoMessage(null);
    try {
      if (mode === 'signin') {
        await signInWithEmail(email, password);
        onSuccess?.();
      } else if (mode === 'register') {
        await registerWithEmail(displayName, email, password);
        onSuccess?.();
      } else {
        await sendPasswordReset(email);
        setInfoMessage('Password reset email sent. Check your inbox for reset instructions.');
      }
    } catch {
      // Handled by AuthContext authError
    }
  };

  const handleGoogle = async () => {
    setInfoMessage(null);
    try {
      await signInWithGoogle();
      onSuccess?.();
    } catch {
      // Handled by AuthContext authError
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 w-full max-w-md">
      <div className="mb-5">
        <h2 className="text-xl font-bold text-slate-900">
          {mode === 'signin'
            ? 'Sign in to NALVORIQ AI'
            : mode === 'register'
            ? 'Create Resident Account'
            : 'Reset Password'}
        </h2>
        <p className="text-sm text-slate-600 mt-1">
          {mode === 'signin'
            ? 'Access live drainage reporting, status tracking, and team operations.'
            : mode === 'register'
            ? 'New accounts start as verified Resident reporters. Administrators assign team roles.'
            : 'Enter your registered email address to receive a Firebase password reset link.'}
        </p>
      </div>

      <button
        type="button"
        disabled={authBusy}
        onClick={handleGoogle}
        className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-50"
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
          />
        </svg>
        Continue with Google
      </button>

      <div className="relative my-5">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-slate-200" />
        </div>
        <div className="relative flex justify-center text-xs">
          <span className="bg-white px-2.5 text-slate-500">or with email and password</span>
        </div>
      </div>

      {authError && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
          <span>{authError}</span>
        </div>
      )}

      {infoMessage && (
        <div
          role="status"
          className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
          <span>{infoMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        {mode === 'register' && (
          <div>
            <label htmlFor="auth-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Full Name
            </label>
            <input
              id="auth-name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Amina Tariq"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        )}

        <div>
          <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700 mb-1">
            Email Address
          </label>
          <input
            id="auth-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="resident@example.com"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        {mode !== 'reset' && (
          <div>
            <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700 mb-1">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        )}

        <button
          type="submit"
          disabled={authBusy}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-50"
        >
          {mode === 'signin' && <Mail className="w-4 h-4" />}
          {mode === 'register' && <UserPlus className="w-4 h-4" />}
          {mode === 'reset' && <KeyRound className="w-4 h-4" />}
          <span>
            {authBusy
              ? 'Please wait...'
              : mode === 'signin'
              ? 'Sign In'
              : mode === 'register'
              ? 'Create Account'
              : 'Send Reset Email'}
          </span>
        </button>
      </form>

      <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        {mode !== 'signin' ? (
          <button
            type="button"
            onClick={() => handleModeSwitch('signin')}
            className="font-semibold text-teal-700 hover:underline"
          >
            Back to Sign In
          </button>
        ) : (
          <button
            type="button"
            onClick={() => handleModeSwitch('register')}
            className="font-semibold text-teal-700 hover:underline"
          >
            Create new account
          </button>
        )}

        {mode !== 'reset' && (
          <button
            type="button"
            onClick={() => handleModeSwitch('reset')}
            className="text-slate-600 hover:text-slate-900 hover:underline"
          >
            Forgot password?
          </button>
        )}
      </div>
    </div>
  );
}
